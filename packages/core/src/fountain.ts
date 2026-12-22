import { sha256 } from "@noble/hashes/sha256";
import { Reader, Writer, concat, equal, fromBase64, toBase64, utf8 } from "./bytes";

/**
 * Air-gapped file transfer over a stream of QR codes, using an LT fountain code.
 *
 * The sender shows an endless loop of frames; the receiver scans whichever ones its
 * camera catches. Any ~K + a few frames (K = number of blocks) rebuild the file, so a
 * missed or blurry frame never forces a restart. The first K frames are the plain blocks
 * (systematic), so a clean scan finishes after exactly K frames.
 *
 * Frame:  "FERRY1:" + base64( transfer u32 | total u32 | blockSize u16 | seed u32 | block )
 * Data:   nameLen u8 | name | sha256[32] | file bytes      (split into blocks, zero-padded)
 */
export const QR_PREFIX = "FERRY1:";
export const DEFAULT_BLOCK = 400;

function prng(seed: number) {
  let s = seed >>> 0 || 0x9e3779b9;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 2 ** 32;
  };
}

/** Robust soliton distribution as a cumulative table (index = degree - 1). */
function robustSoliton(k: number, c = 0.1, delta = 0.5): number[] {
  const r = c * Math.log(k / delta) * Math.sqrt(k);
  const pivot = Math.max(1, Math.min(k, Math.floor(k / r)));
  const rho = (d: number) => (d === 1 ? 1 / k : 1 / (d * (d - 1)));
  const tau = (d: number) => (d < pivot ? r / (d * k) : d === pivot ? (r * Math.log(r / delta)) / k : 0);
  const w = Array.from({ length: k }, (_, i) => rho(i + 1) + Math.max(0, tau(i + 1)));
  const total = w.reduce((a, b) => a + b, 0);
  let acc = 0;
  return w.map((x) => (acc += x / total));
}

/** Which source blocks a frame with this seed combines. Sender and receiver compute the same set. */
export function blocksFor(seed: number, k: number, cdf: number[]): number[] {
  if (seed < k) return [seed];
  const rand = prng(seed);
  const u = rand();
  let degree = cdf.findIndex((p) => u <= p) + 1 || 1;
  degree = Math.min(degree, k);
  const picked = new Set<number>();
  while (picked.size < degree) picked.add(Math.floor(rand() * k));
  return [...picked];
}

function xorInto(target: Uint8Array, src: Uint8Array) {
  for (let i = 0; i < target.length; i++) target[i]! ^= src[i]!;
}

export interface OutgoingFile {
  name: string;
  data: Uint8Array;
}

export class FountainEncoder {
  readonly transfer: number;
  readonly k: number;
  private blocks: Uint8Array[];
  private cdf: number[];
  private total: number;
  private next = 0;

  constructor(file: OutgoingFile, private blockSize = DEFAULT_BLOCK, transfer = (Math.random() * 2 ** 32) >>> 0) {
    const name = utf8.encode(file.name).slice(0, 200);
    const payload = concat(new Uint8Array([name.length]), name, sha256(file.data), file.data);
    this.total = payload.length;
    this.k = Math.max(1, Math.ceil(payload.length / blockSize));
    this.blocks = Array.from({ length: this.k }, (_, i) => {
      const b = new Uint8Array(blockSize);
      b.set(payload.slice(i * blockSize, (i + 1) * blockSize));
      return b;
    });
    this.cdf = robustSoliton(this.k);
    this.transfer = transfer;
  }

  frame(seed: number): string {
    const block = new Uint8Array(this.blockSize);
    for (const i of blocksFor(seed, this.k, this.cdf)) xorInto(block, this.blocks[i]!);
    const head = new Writer().u32(this.transfer).u32(this.total).u16(this.blockSize).u32(seed).done();
    return QR_PREFIX + toBase64(concat(head, block));
  }

  /** Next frame in the endless stream. */
  nextFrame(): string {
    return this.frame(this.next++);
  }
}

export interface ReceivedFile {
  name: string;
  data: Uint8Array;
}

export interface DecodeProgress {
  received: number;
  solved: number;
  total: number;
  done: boolean;
  file?: ReceivedFile;
  error?: string;
}

interface Equation {
  blocks: Set<number>;
  data: Uint8Array;
}

export class FountainDecoder {
  private transfer: number | null = null;
  private total = 0;
  private blockSize = 0;
  private k = 0;
  private cdf: number[] = [];
  private solved: (Uint8Array | undefined)[] = [];
  private solvedCount = 0;
  private equations: Equation[] = [];
  private seeds = new Set<number>();
  private result: DecodeProgress | null = null;

  /** Feed one scanned QR string. Returns progress; `done` with `file` once complete and verified. */
  push(text: string): DecodeProgress {
    if (this.result?.done) return this.result;
    if (!text.startsWith(QR_PREFIX)) return this.progress();
    let r: Reader;
    let bytes: Uint8Array;
    try {
      bytes = fromBase64(text.slice(QR_PREFIX.length));
      r = new Reader(bytes);
    } catch {
      return this.progress();
    }
    const transfer = r.u32();
    const total = r.u32();
    const blockSize = r.u16();
    const seed = r.u32();
    const data = r.bytes(r.remaining);
    if (data.length !== blockSize || blockSize === 0) return this.progress();

    if (this.transfer === null) {
      this.transfer = transfer;
      this.total = total;
      this.blockSize = blockSize;
      this.k = Math.max(1, Math.ceil(total / blockSize));
      this.cdf = robustSoliton(this.k);
      this.solved = new Array(this.k).fill(undefined);
    } else if (transfer !== this.transfer) {
      return this.progress(); // frame from a different transfer
    }
    if (this.seeds.has(seed)) return this.progress();
    this.seeds.add(seed);

    this.add({ blocks: new Set(blocksFor(seed, this.k, this.cdf)), data: Uint8Array.from(data) });
    if (this.solvedCount === this.k) this.result = this.finish();
    return this.result ?? this.progress();
  }

  private add(eq: Equation) {
    for (const i of [...eq.blocks]) {
      const known = this.solved[i];
      if (known) {
        xorInto(eq.data, known);
        eq.blocks.delete(i);
      }
    }
    if (eq.blocks.size === 0) return;
    if (eq.blocks.size > 1) {
      this.equations.push(eq);
      return;
    }
    // Degree 1: solve it, then peel it out of every pending equation.
    const queue: Equation[] = [eq];
    while (queue.length) {
      const e = queue.pop()!;
      const [i] = [...e.blocks];
      if (i === undefined || this.solved[i]) continue;
      this.solved[i] = e.data;
      this.solvedCount++;
      const rest: Equation[] = [];
      for (const p of this.equations) {
        if (p.blocks.has(i)) {
          xorInto(p.data, e.data);
          p.blocks.delete(i);
        }
        if (p.blocks.size === 1) queue.push(p);
        else if (p.blocks.size > 1) rest.push(p);
      }
      this.equations = rest;
    }
  }

  private finish(): DecodeProgress {
    const payload = concat(...(this.solved as Uint8Array[])).slice(0, this.total);
    const nameLen = payload[0] ?? 0;
    const name = utf8.decode(payload.slice(1, 1 + nameLen));
    const hash = payload.slice(1 + nameLen, 33 + nameLen);
    const data = payload.slice(33 + nameLen);
    const ok = equal(sha256(data), hash);
    return {
      received: this.seeds.size,
      solved: this.k,
      total: this.k,
      done: true,
      file: ok ? { name, data } : undefined,
      error: ok ? undefined : "checksum mismatch",
    };
  }

  private progress(): DecodeProgress {
    return { received: this.seeds.size, solved: this.solvedCount, total: this.k, done: false };
  }
}
