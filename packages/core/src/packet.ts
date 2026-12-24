import { ed25519, x25519 } from "@noble/curves/ed25519";
import { xchacha20poly1305 } from "@noble/ciphers/chacha";
import { hkdf } from "@noble/hashes/hkdf";
import { sha256 } from "@noble/hashes/sha256";
import { randomBytes } from "@noble/hashes/utils";
import { Reader, Writer, concat, equal, utf8 } from "./bytes";
import { PEER_ID_LENGTH, peerIdFor, type Identity, type PublicIdentity } from "./identity";

/**
 * Wire format (version 1), big-endian:
 *
 *   version u8 | type u8 | ttl u8 | id[16] | sender[8] | recipient[8] | timestamp u64 | len u16 | payload | sig[64]
 *
 * The Ed25519 signature covers every byte before it EXCEPT the ttl, so relays can
 * decrement ttl without breaking the signature. recipient is all zeros for broadcasts.
 */
export const VERSION = 1;
export const MAX_TTL = 7;
export const ID_LENGTH = 16;
const SIG_LENGTH = 64;
const HEADER_LENGTH = 3 + ID_LENGTH + PEER_ID_LENGTH * 2 + 8 + 2;
export const BROADCAST = new Uint8Array(PEER_ID_LENGTH);

export enum PacketType {
  /** Who I am: signing key, key-agreement key and nickname. Broadcast. */
  Announce = 1,
  /** Public message to everyone in range of the mesh. Signed, not encrypted. */
  Public = 2,
  /** Private message for one peer. Signed and encrypted. */
  Direct = 3,
  /** Delivery receipt for a Direct packet; payload is the original packet id. Encrypted. */
  Ack = 4,
}

export interface Packet {
  version: number;
  type: PacketType;
  ttl: number;
  id: Uint8Array;
  sender: Uint8Array;
  recipient: Uint8Array;
  timestamp: number;
  payload: Uint8Array;
  signature: Uint8Array;
}

function header(p: Omit<Packet, "signature">, ttl: number): Uint8Array {
  return new Writer()
    .u8(p.version)
    .u8(p.type)
    .u8(ttl)
    .bytes(p.id)
    .bytes(p.sender)
    .bytes(p.recipient)
    .u64(p.timestamp)
    .u16(p.payload.length)
    .done();
}

/** Bytes the signature is computed over: the header with ttl zeroed, plus the payload. */
function signedBytes(p: Omit<Packet, "signature">): Uint8Array {
  return concat(header(p, 0), p.payload);
}

export function encode(p: Packet): Uint8Array {
  return concat(header(p, p.ttl), p.payload, p.signature);
}

export function decode(bytes: Uint8Array): Packet {
  const r = new Reader(bytes);
  const version = r.u8();
  if (version !== VERSION) throw new Error(`unsupported version ${version}`);
  const type = r.u8();
  if (!(type in PacketType)) throw new Error(`unknown packet type ${type}`);
  const ttl = r.u8();
  const id = r.bytes(ID_LENGTH);
  const sender = r.bytes(PEER_ID_LENGTH);
  const recipient = r.bytes(PEER_ID_LENGTH);
  const timestamp = r.u64();
  const len = r.u16();
  const payload = r.bytes(len);
  const signature = r.bytes(SIG_LENGTH);
  if (r.remaining !== 0) throw new Error("trailing bytes");
  return { version, type, ttl: Math.min(ttl, MAX_TTL), id, sender, recipient, timestamp, payload, signature };
}

export function sign(me: Identity, p: Omit<Packet, "signature" | "version" | "sender">): Packet {
  const unsigned = { ...p, version: VERSION, sender: me.peerId };
  return { ...unsigned, signature: ed25519.sign(signedBytes(unsigned), me.signSecret) };
}

export function verify(p: Packet, signPublic: Uint8Array): boolean {
  if (!equal(peerIdFor(signPublic), p.sender)) return false;
  try {
    return ed25519.verify(p.signature, signedBytes(p), signPublic);
  } catch {
    return false;
  }
}

export function isBroadcast(p: Packet): boolean {
  return equal(p.recipient, BROADCAST);
}

export const newPacketId = () => randomBytes(ID_LENGTH);

/* ── Announce payload: signPublic[32] | dhPublic[32] | nickname (utf8) ───────────── */

export function announcePayload(me: Identity): Uint8Array {
  return concat(me.signPublic, me.dhPublic, utf8.encode(me.nickname));
}

export function announcePacket(me: Identity, timestamp: number): Packet {
  return sign(me, {
    type: PacketType.Announce,
    ttl: MAX_TTL,
    id: newPacketId(),
    recipient: BROADCAST,
    timestamp,
    payload: announcePayload(me),
  });
}

export function parseAnnounce(p: Packet): PublicIdentity | null {
  if (p.type !== PacketType.Announce || p.payload.length < 64) return null;
  const signPublic = p.payload.slice(0, 32);
  const dhPublic = p.payload.slice(32, 64);
  if (!verify(p, signPublic)) return null;
  return { signPublic, dhPublic, peerId: peerIdFor(signPublic), nickname: utf8.decode(p.payload.slice(64)).slice(0, 32) };
}

/* ── Direct encryption ─────────────────────────────────────────────────────────────
 * key   = HKDF-SHA256(X25519(mySecret, theirPublic), salt = packet id, info = "ferry/direct/v1")
 * box   = nonce[24] | XChaCha20-Poly1305(key, nonce, plaintext, aad = sender | recipient | id)
 * Both sides derive the same key from their static keys. v1 has no forward secrecy:
 * a later version will add a Noise handshake with ephemeral keys.
 */

function directKey(mySecret: Uint8Array, theirPublic: Uint8Array, id: Uint8Array): Uint8Array {
  const shared = x25519.getSharedSecret(mySecret, theirPublic);
  return hkdf(sha256, shared, id, utf8.encode("ferry/direct/v1"), 32);
}

const PROBE_SECRET = new Uint8Array(32).fill(1);

/** False for the few degenerate X25519 keys that can't agree a secret with anyone. */
export function hasUsableKey(who: PublicIdentity): boolean {
  try {
    x25519.getSharedSecret(PROBE_SECRET, who.dhPublic);
    return true;
  } catch {
    return false;
  }
}

export function seal(me: Identity, them: PublicIdentity, id: Uint8Array, plaintext: Uint8Array): Uint8Array {
  const nonce = randomBytes(24);
  const aad = concat(me.peerId, them.peerId, id);
  const box = xchacha20poly1305(directKey(me.dhSecret, them.dhPublic, id), nonce, aad).encrypt(plaintext);
  return concat(nonce, box);
}

export function open(me: Identity, them: PublicIdentity, p: Packet): Uint8Array | null {
  if (p.payload.length < 24 + 16) return null;
  const nonce = p.payload.slice(0, 24);
  const aad = concat(p.sender, p.recipient, p.id);
  try {
    return xchacha20poly1305(directKey(me.dhSecret, them.dhPublic, p.id), nonce, aad).decrypt(p.payload.slice(24));
  } catch {
    return null;
  }
}
