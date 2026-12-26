import { sha256 } from "@noble/hashes/sha256";
import { equal, toHex, utf8 } from "./bytes";
import { DEFAULT_MTU, MIN_MTU, Reassembler, toFrames } from "./frames";
import { publicOf, type Identity, type PublicIdentity } from "./identity";
import {
  BROADCAST,
  MAX_TTL,
  PacketType,
  announcePacket,
  decode,
  encode,
  hasUsableKey,
  isBroadcast,
  newPacketId,
  open,
  parseAnnounce,
  seal,
  sign,
  verify,
  type Packet,
} from "./packet";

/** A direct connection to one neighbour, e.g. one BLE link. The transport owns the radio. */
export interface Link {
  id: string;
  mtu?: number;
  send(frame: Uint8Array): void;
}

export interface ChatMessage {
  id: string;
  kind: "public" | "direct";
  from: PublicIdentity;
  /** For direct messages: the peer id (hex) of the other side of the conversation. */
  peer?: string;
  text: string;
  timestamp: number;
  mine: boolean;
}

export type MeshEvent =
  | { type: "peer"; peer: PublicIdentity }
  | { type: "message"; message: ChatMessage }
  /** One of our direct messages was handed to at least one nearby phone. */
  | { type: "relayed"; id: string }
  | { type: "delivered"; id: string; peer: string }
  | { type: "links"; count: number };

export interface MeshOptions {
  now?: () => number;
  /** How long relayed direct messages are kept to hand on to new neighbours. */
  storeForwardMs?: number;
  /** Packets older than this are ignored (stale relays, replays). */
  maxAgeMs?: number;
  /** People remembered at once. Contacts and people we've written to are never dropped. */
  maxPeers?: number;
  onEvent?: (e: MeshEvent) => void;
}

const SEEN_LIMIT = 4096;
/** Packets held for others at once. Our own messages are the last to be dropped. */
const STORE_LIMIT = 500;
/** Packets held from senders we can't verify yet: per sender, and how many senders. */
const HELD_PER_SENDER = 16;
const HELD_SENDERS = 64;
/** Longest text, in UTF-8 bytes, that still fits through the smallest BLE link once encrypted. */
export const MAX_TEXT_BYTES = 3900;

interface Stored {
  bytes: Uint8Array;
  ttl: number;
  stored: number;
  /** Links that already carry it. Cleared when a link drops, since its last sends may be lost. */
  forLinks: Set<string>;
  /** Written by us: kept until delivered or too old to accept. */
  mine: boolean;
}

/**
 * One device in the mesh. Feed it frames from the radio with `receive`, give it
 * links as neighbours appear, and it handles announce, relay, dedupe, encryption,
 * store-and-forward and delivery receipts.
 */
export class MeshNode {
  readonly me: Identity;
  private links = new Map<string, Link>();
  private peers = new Map<string, PublicIdentity>();
  /** Each known peer's latest signed announce, re-shared with new neighbours (ttl 1). */
  private announces = new Map<string, Packet>();
  /** People never dropped to make room. */
  private pinned = new Set<string>();
  private seen = new Set<string>();
  /** Our undelivered direct messages: packet id → who may acknowledge it. */
  private awaiting = new Map<string, string>();
  private reassembler: Reassembler;
  private store = new Map<string, Stored>();
  private waitingForKey = new Map<string, { id: Uint8Array; text: string; timestamp: number }[]>();
  /** Packets addressed to us (or public) from senders whose announce hasn't arrived yet. */
  private fromUnknown = new Map<string, Packet[]>();
  private now: () => number;
  private opts: Required<Omit<MeshOptions, "onEvent">> & Pick<MeshOptions, "onEvent">;

  constructor(me: Identity, opts: MeshOptions = {}) {
    this.me = me;
    this.now = opts.now ?? Date.now;
    this.opts = {
      now: this.now,
      storeForwardMs: opts.storeForwardMs ?? 15 * 60_000,
      maxAgeMs: opts.maxAgeMs ?? 24 * 60 * 60_000,
      maxPeers: opts.maxPeers ?? 500,
      onEvent: opts.onEvent,
    };
    this.reassembler = new Reassembler(30_000, this.now);
  }

  get peerId(): string {
    return toHex(this.me.peerId);
  }

  knownPeers(): PublicIdentity[] {
    return [...this.peers.values()];
  }

  peer(peerIdHex: string): PublicIdentity | undefined {
    return this.peers.get(peerIdHex);
  }

  /** Adds someone whose keys came from a trusted place, such as their QR code. */
  addContact(who: PublicIdentity): void {
    this.pinned.add(toHex(who.peerId));
    if (!this.peers.has(toHex(who.peerId))) this.learn(who);
  }

  removeContact(peerIdHex: string): void {
    this.pinned.delete(peerIdHex);
  }

  linkCount(): number {
    return this.links.size;
  }

  /* ── Links ──────────────────────────────────────────────────────────────── */

  addLink(link: Link): void {
    this.links.set(link.id, link);
    this.emit({ type: "links", count: this.links.size });
    this.sendTo(link, this.announcePacket());
    // Peer exchange: hand over the announces we know, so the newcomer can verify
    // and decrypt messages from peers it has never been in range of.
    let n = 0;
    for (const a of [...this.announces.values()].reverse()) {
      if (n++ >= 64) break; // most recently heard first
      this.sendTo(link, { ...a, ttl: 1 });
    }
    this.flushStoreTo(link);
  }

  removeLink(id: string): void {
    if (!this.links.delete(id)) return;
    this.reassembler.drop(id);
    for (const s of this.store.values()) s.forLinks.delete(id);
    this.emit({ type: "links", count: this.links.size });
  }

  /** Re-broadcast who we are (call every minute or so while the app is open). */
  announce(): void {
    this.broadcast(this.announcePacket());
  }

  /* ── Sending ────────────────────────────────────────────────────────────── */

  sendPublic(text: string): ChatMessage {
    const payload = encodeText(text);
    const id = newPacketId();
    const timestamp = this.now();
    const p = sign(this.me, {
      type: PacketType.Public,
      ttl: MAX_TTL,
      id,
      recipient: BROADCAST,
      timestamp,
      payload,
    });
    this.markSeen(p.id);
    this.broadcast(p);
    return { id: toHex(id), kind: "public", from: publicOf(this.me), text, timestamp, mine: true };
  }

  /** Encrypts for `peerIdHex`. If we don't know their key yet, queues until they announce. */
  sendDirect(peerIdHex: string, text: string): ChatMessage {
    const plaintext = encodeText(text);
    this.pinned.add(peerIdHex);
    const id = newPacketId();
    const timestamp = this.now();
    const them = this.peers.get(peerIdHex);
    if (them) this.dispatchDirect(them, id, plaintext, PacketType.Direct, timestamp);
    else {
      const q = this.waitingForKey.get(peerIdHex) ?? [];
      q.push({ id, text, timestamp });
      this.waitingForKey.set(peerIdHex, q);
    }
    return { id: toHex(id), kind: "direct", from: publicOf(this.me), peer: peerIdHex, text, timestamp, mine: true };
  }

  private dispatchDirect(them: PublicIdentity, id: Uint8Array, plaintext: Uint8Array, type: PacketType, timestamp: number) {
    const p = sign(this.me, {
      type,
      ttl: MAX_TTL,
      id,
      recipient: them.peerId,
      timestamp,
      payload: seal(this.me, them, id, plaintext),
    });
    this.markSeen(p.id);
    const key = toHex(id);
    if (type === PacketType.Direct) this.awaiting.set(key, toHex(them.peerId));
    this.remember(p, null);
    this.broadcast(p);
    if (type === PacketType.Direct && this.links.size > 0) this.emit({ type: "relayed", id: key });
  }

  /* ── Receiving ──────────────────────────────────────────────────────────── */

  receive(linkId: string, frame: Uint8Array): void {
    const bytes = this.reassembler.push(linkId, frame);
    if (!bytes) return;
    let p: Packet;
    try {
      p = decode(bytes);
    } catch {
      return;
    }
    this.handle(linkId, p);
  }

  private handle(fromLink: string, p: Packet): void {
    const key = toHex(p.id);
    if (this.seen.has(key)) return;
    if (Math.abs(this.now() - p.timestamp) > this.opts.maxAgeMs) return;
    if (equal(p.sender, this.me.peerId)) return;

    // Verify before acting on or relaying anything we can check. Only a verified packet
    // may claim its id: otherwise a damaged or forged copy could block the real one.
    if (p.type === PacketType.Announce) {
      const peer = parseAnnounce(p);
      if (!peer) return;
      this.markSeen(p.id);
      const who = toHex(peer.peerId);
      const prev = this.announces.get(who);
      if (!prev || prev.timestamp <= p.timestamp) {
        if (!this.learn(peer)) return;
        this.announces.delete(who); // re-insert, so the map runs from longest unheard to latest
        this.announces.set(who, p);
        this.forgetStrangers();
      }
    } else {
      const sender = this.peers.get(toHex(p.sender));
      if (sender && !verify(p, sender.signPublic)) return;
      if (sender) {
        this.markSeen(p.id);
        this.deliver(sender, p);
      } else {
        // Dedupe unverified packets by their exact content, not the id they claim.
        const copy = toHex(sha256(encode({ ...p, ttl: 0 })).slice(0, 16));
        if (this.seen.has(copy)) return;
        this.markSeenKey(copy);
      }
      if (!sender && (isBroadcast(p) || equal(p.recipient, this.me.peerId))) {
        // Can't verify yet: hold it until the sender's announce arrives (bounded).
        const k = toHex(p.sender);
        const q = this.fromUnknown.get(k) ?? [];
        if (q.length < HELD_PER_SENDER) q.push(p);
        this.fromUnknown.set(k, q);
        if (this.fromUnknown.size > HELD_SENDERS) this.fromUnknown.delete(this.fromUnknown.keys().next().value!);
      }
      // Unknown senders' packets are still relayed so the mesh works before every
      // node has heard every announce. Receivers always verify before showing anything.
    }

    this.relay(fromLink, p);
  }

  private deliver(sender: PublicIdentity, p: Packet): void {
    const peerHex = toHex(sender.peerId);
    if (p.type === PacketType.Public && isBroadcast(p)) {
      this.emit({
        type: "message",
        message: { id: toHex(p.id), kind: "public", from: sender, text: utf8.decode(p.payload), timestamp: p.timestamp, mine: false },
      });
      return;
    }
    if (!equal(p.recipient, this.me.peerId)) return;
    const plain = open(this.me, sender, p);
    if (!plain) return;
    if (p.type === PacketType.Direct) {
      this.emit({
        type: "message",
        message: { id: toHex(p.id), kind: "direct", from: sender, peer: peerHex, text: utf8.decode(plain), timestamp: p.timestamp, mine: false },
      });
      this.dispatchDirect(sender, newPacketId(), p.id, PacketType.Ack, this.now());
    } else if (p.type === PacketType.Ack) {
      const original = toHex(plain);
      // Relays see packet ids too, so only the person we wrote to can confirm delivery.
      if (this.awaiting.get(original) !== peerHex) return;
      this.awaiting.delete(original);
      this.store.delete(original);
      this.emit({ type: "delivered", id: original, peer: peerHex });
    }
  }

  /** Returns false if the identity can't be accepted. */
  private learn(peer: PublicIdentity): boolean {
    const key = toHex(peer.peerId);
    const known = this.peers.get(key);
    if (known && !equal(known.signPublic, peer.signPublic)) return false; // never swap keys under a known id
    if (!(known && equal(known.dhPublic, peer.dhPublic)) && !hasUsableKey(peer)) return false;
    this.peers.set(key, peer);
    this.emit({ type: "peer", peer });
    const held = this.fromUnknown.get(key);
    if (held) {
      this.fromUnknown.delete(key);
      for (const p of held) {
        if (this.seen.has(toHex(p.id)) || !verify(p, peer.signPublic)) continue;
        this.markSeen(p.id);
        this.deliver(peer, p);
      }
    }
    const queued = this.waitingForKey.get(key);
    if (queued) {
      this.waitingForKey.delete(key);
      for (const q of queued) this.dispatchDirect(peer, q.id, utf8.encode(q.text), PacketType.Direct, q.timestamp);
    }
    return true;
  }

  private forgetStrangers() {
    for (const who of this.announces.keys()) {
      if (this.peers.size <= this.opts.maxPeers) return;
      if (this.pinned.has(who)) continue;
      this.peers.delete(who);
      this.announces.delete(who);
    }
  }

  private relay(fromLink: string, p: Packet): void {
    if (p.ttl <= 1) return;
    const next = { ...p, ttl: p.ttl - 1 };
    if (!isBroadcast(p) && !equal(p.recipient, this.me.peerId)) this.remember(next, fromLink);
    for (const link of this.links.values()) if (link.id !== fromLink) this.sendTo(link, next);
  }

  /* ── Store and forward ──────────────────────────────────────────────────── */

  private remember(p: Packet, fromLink: string | null) {
    if (p.type !== PacketType.Direct && p.type !== PacketType.Ack) return;
    const forLinks = new Set(this.links.keys());
    if (fromLink) forLinks.add(fromLink);
    const mine = fromLink === null && p.type === PacketType.Direct;
    this.store.set(toHex(p.id), { bytes: encode(p), ttl: p.ttl, stored: this.now(), forLinks, mine });
    if (this.store.size <= STORE_LIMIT) return;
    this.dropExpired();
    if (this.store.size <= STORE_LIMIT) return;
    let victim = this.store.keys().next().value!;
    for (const [k, s] of this.store)
      if (!s.mine) {
        victim = k;
        break;
      }
    this.store.delete(victim);
  }

  private dropExpired() {
    const t = this.now();
    for (const [k, s] of this.store)
      if (t - s.stored > (s.mine ? this.opts.maxAgeMs : this.opts.storeForwardMs)) {
        this.store.delete(k);
        this.awaiting.delete(k);
      }
  }

  private flushStoreTo(link: Link) {
    this.dropExpired();
    for (const [k, s] of this.store) {
      if (s.forLinks.has(link.id)) continue;
      s.forLinks.add(link.id);
      if (this.sendBytes(link, s.bytes) && s.mine) this.emit({ type: "relayed", id: k });
    }
  }

  /* ── Plumbing ───────────────────────────────────────────────────────────── */

  private announcePacket(): Packet {
    return announcePacket(this.me, this.now());
  }

  private broadcast(p: Packet) {
    for (const link of this.links.values()) this.sendTo(link, p);
  }

  private sendTo(link: Link, p: Packet) {
    this.sendBytes(link, encode(p));
  }

  /** False if a relayed packet is too big for this particular link. */
  private sendBytes(link: Link, bytes: Uint8Array): boolean {
    let frames: Uint8Array[];
    try {
      frames = toFrames(bytes, Math.max(MIN_MTU, link.mtu ?? DEFAULT_MTU));
    } catch {
      return false;
    }
    for (const f of frames) link.send(f);
    return true;
  }

  private markSeen(id: Uint8Array) {
    this.markSeenKey(toHex(id));
  }

  private markSeenKey(key: string) {
    this.seen.add(key);
    if (this.seen.size > SEEN_LIMIT) {
      const first = this.seen.values().next().value;
      if (first !== undefined) this.seen.delete(first);
    }
  }

  private emit(e: MeshEvent) {
    this.opts.onEvent?.(e);
  }
}

function encodeText(text: string): Uint8Array {
  const bytes = utf8.encode(text);
  if (bytes.length > MAX_TEXT_BYTES) throw new RangeError(`message is longer than ${MAX_TEXT_BYTES} bytes`);
  return bytes;
}
