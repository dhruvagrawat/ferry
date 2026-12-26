import { Reader, Writer, concat } from "./bytes";

/**
 * BLE writes are small (often 20–512 bytes), so packets travel as frames:
 *
 *   magic u8 (0xF1) | message u32 | index u8 | count u8 | chunk
 */
const MAGIC = 0xf1;
const FRAME_HEADER = 7;
export const DEFAULT_MTU = 180;
/** Smallest MTU any BLE link has. */
export const MIN_MTU = 23;
/** Half-received packets kept per link; the oldest is dropped beyond this. */
const MAX_PARTIALS = 32;

let counter = (Math.random() * 2 ** 32) >>> 0;

export function toFrames(packet: Uint8Array, mtu = DEFAULT_MTU): Uint8Array[] {
  const size = mtu - FRAME_HEADER;
  if (size < 16) throw new Error("mtu too small");
  const count = Math.max(1, Math.ceil(packet.length / size));
  if (count > 255) throw new Error("packet too large");
  counter = (counter + 1) >>> 0;
  const frames: Uint8Array[] = [];
  for (let i = 0; i < count; i++) {
    const chunk = packet.slice(i * size, (i + 1) * size);
    frames.push(concat(new Writer().u8(MAGIC).u32(counter).u8(i).u8(count).done(), chunk));
  }
  return frames;
}

interface Partial {
  parts: (Uint8Array | undefined)[];
  got: number;
  started: number;
}

/** Collects frames per link until a packet is complete. Drops partial packets after `timeoutMs`. */
export class Reassembler {
  private links = new Map<string, Map<number, Partial>>();
  constructor(private timeoutMs = 30_000, private now: () => number = Date.now) {}

  push(linkId: string, frame: Uint8Array): Uint8Array | null {
    this.sweep();
    if (frame.length < FRAME_HEADER) return null;
    const r = new Reader(frame);
    if (r.u8() !== MAGIC) return null;
    const msg = r.u32();
    const index = r.u8();
    const count = r.u8();
    if (count === 0 || index >= count) return null;
    const chunk = r.bytes(r.remaining);
    let pending = this.links.get(linkId);
    if (!pending) this.links.set(linkId, (pending = new Map()));
    let p = pending.get(msg);
    if (!p || p.parts.length !== count) {
      p = { parts: new Array(count).fill(undefined), got: 0, started: this.now() };
      pending.set(msg, p);
      if (pending.size > MAX_PARTIALS) pending.delete(pending.keys().next().value!);
    }
    if (!p.parts[index]) {
      p.parts[index] = chunk;
      p.got++;
    }
    if (p.got < count) return null;
    pending.delete(msg);
    return concat(...(p.parts as Uint8Array[]));
  }

  /** Half-received packets across all links. */
  get size(): number {
    let n = 0;
    for (const p of this.links.values()) n += p.size;
    return n;
  }

  /** Forget everything half-received on a link that has gone. */
  drop(linkId: string) {
    this.links.delete(linkId);
  }

  private sweep() {
    const t = this.now();
    for (const [link, pending] of this.links) {
      for (const [k, p] of pending) if (t - p.started > this.timeoutMs) pending.delete(k);
      if (pending.size === 0) this.links.delete(link);
    }
  }
}
