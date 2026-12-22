import { equal, toHex, utf8 } from "./bytes";
import { DEFAULT_MTU, Reassembler, toFrames } from "./frames";
import { publicOf, type Identity, type PublicIdentity } from "./identity";
import {
  BROADCAST,
  MAX_TTL,
  PacketType,
  announcePayload,
  decode,
  encode,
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
  | { type: "delivered"; id: string; peer: string }
  | { type: "links"; count: number };

export interface MeshOptions {
  now?: () => number;
  /** How long relayed direct messages are kept to hand on to new neighbours. */
  storeForwardMs?: number;
  /** Packets older than this are ignored (stale relays, replays). */
  maxAgeMs?: number;
  onEvent?: (e: MeshEvent) => void;
}

const SEEN_LIMIT = 4096;

interface Stored {
  bytes: Uint8Array;
  ttl: number;
  stored: number;
  forLinks: Set<string>;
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
  private seen = new Set<string>();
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
    for (const a of this.announces.values()) {
      if (n++ >= 64) break;
      this.sendTo(link, { ...a, ttl: 1 });
    }
    this.flushStoreTo(link);
  }

  removeLink(id: string): void {
    if (this.links.delete(id)) this.emit({ type: "links", count: this.links.size });
  }

  /** Re-broadcast who we are (call every minute or so while the app is open). */
  announce(): void {
    this.broadcast(this.announcePacket());
  }

  /* ── Sending ────────────────────────────────────────────────────────────── */

  sendPublic(text: string): ChatMessage {
    const id = newPacketId();
    const timestamp = this.now();
    const p = sign(this.me, {
      type: PacketType.Public,
      ttl: MAX_TTL,
      id,
      recipient: BROADCAST,
      timestamp,
      payload: utf8.encode(text),
    });
    this.markSeen(p.id);
    this.broadcast(p);
    return { id: toHex(id), kind: "public", from: publicOf(this.me), text, timestamp, mine: true };
  }

  /** Encrypts for `peerIdHex`. If we don't know their key yet, queues until they announce. */
  sendDirect(peerIdHex: string, text: string): ChatMessage {
    const id = newPacketId();
    const timestamp = this.now();
    const them = this.peers.get(peerIdHex);
    if (them) this.dispatchDirect(them, id, utf8.encode(text), PacketType.Direct, timestamp);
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
    this.remember(p, null);
    this.broadcast(p);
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
    this.markSeen(p.id);

    // Verify before acting on or relaying anything we can check.
    if (p.type === PacketType.Announce) {
      const peer = parseAnnounce(p);
      if (!peer) return;
      this.learn(peer);
      const prev = this.announces.get(toHex(peer.peerId));
      if (!prev || prev.timestamp <= p.timestamp) this.announces.set(toHex(peer.peerId), p);
    } else {
      const sender = this.peers.get(toHex(p.sender));
      if (sender && !verify(p, sender.signPublic)) return;
      if (sender) this.deliver(sender, p);
      else if (isBroadcast(p) || equal(p.recipient, this.me.peerId)) {
        // Can't verify yet: hold it until the sender's announce arrives (bounded).
        const k = toHex(p.sender);
        const q = this.fromUnknown.get(k) ?? [];
        if (q.length < 32) q.push(p);
        this.fromUnknown.set(k, q);
        if (this.fromUnknown.size > 256) this.fromUnknown.delete(this.fromUnknown.keys().next().value!);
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
      this.store.delete(original);
      this.emit({ type: "delivered", id: original, peer: peerHex });
    }
  }

  private learn(peer: PublicIdentity): void {
    const key = toHex(peer.peerId);
    const known = this.peers.get(key);
    if (known && !equal(known.signPublic, peer.signPublic)) return; // never swap keys under a known id
    this.peers.set(key, peer);
    this.emit({ type: "peer", peer });
    const held = this.fromUnknown.get(key);
    if (held) {
      this.fromUnknown.delete(key);
      for (const p of held) if (verify(p, peer.signPublic)) this.deliver(peer, p);
    }
    const queued = this.waitingForKey.get(key);
    if (queued) {
      this.waitingForKey.delete(key);
      for (const q of queued) this.dispatchDirect(peer, q.id, utf8.encode(q.text), PacketType.Direct, q.timestamp);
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
    if (p.type !== PacketType.Direct) return;
    const forLinks = new Set(this.links.keys());
    if (fromLink) forLinks.add(fromLink);
    this.store.set(toHex(p.id), { bytes: encode(p), ttl: p.ttl, stored: this.now(), forLinks });
  }

  private flushStoreTo(link: Link) {
    const t = this.now();
    for (const [k, s] of this.store) {
      if (t - s.stored > this.opts.storeForwardMs) {
        this.store.delete(k);
        continue;
      }
      if (s.forLinks.has(link.id)) continue;
      s.forLinks.add(link.id);
      for (const f of toFrames(s.bytes, link.mtu ?? DEFAULT_MTU)) link.send(f);
    }
  }

  /* ── Plumbing ───────────────────────────────────────────────────────────── */

  private announcePacket(): Packet {
    return sign(this.me, {
      type: PacketType.Announce,
      ttl: MAX_TTL,
      id: newPacketId(),
      recipient: BROADCAST,
      timestamp: this.now(),
      payload: announcePayload(this.me),
    });
  }

  private broadcast(p: Packet) {
    for (const link of this.links.values()) this.sendTo(link, p);
  }

  private sendTo(link: Link, p: Packet) {
    for (const f of toFrames(encode(p), link.mtu ?? DEFAULT_MTU)) link.send(f);
  }

  private markSeen(id: Uint8Array) {
    this.seen.add(toHex(id));
    if (this.seen.size > SEEN_LIMIT) {
      const first = this.seen.values().next().value;
      if (first !== undefined) this.seen.delete(first);
    }
  }

  private emit(e: MeshEvent) {
    this.opts.onEvent?.(e);
  }
}
