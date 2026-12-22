import { Reader, Writer, concat } from "./bytes";

/**
 * BLE writes are small (often 20–512 bytes), so packets travel as frames:
 *
 *   magic u8 (0xF1) | message u32 | index u8 | count u8 | chunk
 */
const MAGIC = 0xf1;
const FRAME_HEADER = 7;
export const DEFAULT_MTU = 180;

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
  private pending = new Map<string, Partial>();
  constructor(private timeoutMs = 30_000, private now: () => number = Date.now) {}

  push(linkId: string, frame: Uint8Array): Uint8Array | null {
    this.sweep();
    const r = new Reader(frame);
    if (r.u8() !== MAGIC) return null;
    const msg = r.u32();
    const index = r.u8();
    const count = r.u8();
    if (count === 0 || index >= count) return null;
    const chunk = r.bytes(r.remaining);
    const key = `${linkId}:${msg}`;
    let p = this.pending.get(key);
    if (!p || p.parts.length !== count) {
      p = { parts: new Array(count).fill(undefined), got: 0, started: this.now() };
      this.pending.set(key, p);
    }
    if (!p.parts[index]) {
      p.parts[index] = chunk;
      p.got++;
    }
    if (p.got < count) return null;
    this.pending.delete(key);
    return concat(...(p.parts as Uint8Array[]));
  }

  private sweep() {
    const t = this.now();
    for (const [k, p] of this.pending) if (t - p.started > this.timeoutMs) this.pending.delete(k);
  }
}
