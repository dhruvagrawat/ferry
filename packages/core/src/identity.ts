import { ed25519, x25519 } from "@noble/curves/ed25519";
import { sha256 } from "@noble/hashes/sha256";
import { randomBytes } from "@noble/hashes/utils";
import { toHex } from "./bytes";

/** A peer id is the first 8 bytes of sha256(signing public key). */
export const PEER_ID_LENGTH = 8;

export interface Identity {
  /** Ed25519 secret key (32 bytes). Signs every packet this device sends. */
  signSecret: Uint8Array;
  signPublic: Uint8Array;
  /** X25519 secret key (32 bytes). Used to agree keys for direct messages. */
  dhSecret: Uint8Array;
  dhPublic: Uint8Array;
  peerId: Uint8Array;
  nickname: string;
}

export interface PublicIdentity {
  signPublic: Uint8Array;
  dhPublic: Uint8Array;
  peerId: Uint8Array;
  nickname: string;
}

export function peerIdFor(signPublic: Uint8Array): Uint8Array {
  return sha256(signPublic).slice(0, PEER_ID_LENGTH);
}

export function createIdentity(nickname: string, seed?: { sign: Uint8Array; dh: Uint8Array }): Identity {
  const signSecret = seed?.sign ?? randomBytes(32);
  const dhSecret = seed?.dh ?? randomBytes(32);
  const signPublic = ed25519.getPublicKey(signSecret);
  return {
    signSecret,
    signPublic,
    dhSecret,
    dhPublic: x25519.getPublicKey(dhSecret),
    peerId: peerIdFor(signPublic),
    nickname: nickname.slice(0, 32),
  };
}

export function publicOf(id: Identity): PublicIdentity {
  return { signPublic: id.signPublic, dhPublic: id.dhPublic, peerId: id.peerId, nickname: id.nickname };
}

/**
 * Safety number shown to both people so they can compare it in person:
 * 12 digits derived from both signing keys, the same on both phones.
 */
export function safetyNumber(a: Uint8Array, b: Uint8Array): string {
  const [x, y] = toHex(a) < toHex(b) ? [a, b] : [b, a];
  const h = sha256(new Uint8Array([...x, ...y]));
  let digits = "";
  for (let i = 0; digits.length < 12; i++) digits += (h[i]! % 100).toString().padStart(2, "0");
  return digits.slice(0, 12).replace(/(\d{4})(?=\d)/g, "$1 ");
}

export const shortId = (peerId: Uint8Array) => toHex(peerId).slice(0, 8);
