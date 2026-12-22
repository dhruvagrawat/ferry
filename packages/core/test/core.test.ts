import { describe, expect, it } from "vitest";
import {
  FountainDecoder,
  FountainEncoder,
  MeshNode,
  PacketType,
  Reassembler,
  BROADCAST,
  MAX_TTL,
  createIdentity,
  decode,
  encode,
  newPacketId,
  open,
  publicOf,
  safetyNumber,
  seal,
  sign,
  toFrames,
  toHex,
  utf8,
  verify,
  type ChatMessage,
  type MeshEvent,
} from "../src";

/* ── Test network: nodes joined by in-memory links that deliver synchronously via a queue ── */

class Net {
  nodes: MeshNode[] = [];
  events = new Map<MeshNode, MeshEvent[]>();
  queue: (() => void)[] = [];
  delivered = 0;

  add(name: string): MeshNode {
    const events: MeshEvent[] = [];
    const node = new MeshNode(createIdentity(name), { onEvent: (e) => events.push(e) });
    this.events.set(node, events);
    this.nodes.push(node);
    return node;
  }

  connect(a: MeshNode, b: MeshNode, mtu = 64) {
    const ab = `${a.peerId}>${b.peerId}`;
    const ba = `${b.peerId}>${a.peerId}`;
    a.addLink({ id: ba, mtu, send: (f) => this.queue.push(() => (this.delivered++, b.receive(ab, f))) });
    b.addLink({ id: ab, mtu, send: (f) => this.queue.push(() => (this.delivered++, a.receive(ba, f))) });
    this.run();
  }

  disconnect(a: MeshNode, b: MeshNode) {
    a.removeLink(`${b.peerId}>${a.peerId}`);
    b.removeLink(`${a.peerId}>${b.peerId}`);
  }

  run(limit = 200_000) {
    let n = 0;
    while (this.queue.length) {
      this.queue.shift()!();
      if (++n > limit) throw new Error("message storm: queue never drained");
    }
  }

  messages(node: MeshNode): ChatMessage[] {
    return this.events
      .get(node)!
      .filter((e): e is Extract<MeshEvent, { type: "message" }> => e.type === "message")
      .map((e) => e.message);
  }

  delivered_(node: MeshNode): string[] {
    return this.events
      .get(node)!
      .filter((e): e is Extract<MeshEvent, { type: "delivered" }> => e.type === "delivered")
      .map((e) => e.id);
  }
}

describe("packets", () => {
  it("round-trips through the wire format and verifies", () => {
    const a = createIdentity("alice");
    const p = sign(a, { type: PacketType.Public, ttl: 5, id: newPacketId(), recipient: BROADCAST, timestamp: Date.now(), payload: utf8.encode("hi") });
    const back = decode(encode(p));
    expect(utf8.decode(back.payload)).toBe("hi");
    expect(verify(back, a.signPublic)).toBe(true);
  });

  it("keeps the signature valid when a relay lowers the ttl, but not when content changes", () => {
    const a = createIdentity("alice");
    const p = sign(a, { type: PacketType.Public, ttl: MAX_TTL, id: newPacketId(), recipient: BROADCAST, timestamp: Date.now(), payload: utf8.encode("hi") });
    expect(verify({ ...p, ttl: 2 }, a.signPublic)).toBe(true);
    expect(verify({ ...p, payload: utf8.encode("ho") }, a.signPublic)).toBe(false);
    expect(verify(p, createIdentity("mallory").signPublic)).toBe(false);
  });

  it("encrypts direct messages so only the recipient can read them", () => {
    const a = createIdentity("alice");
    const b = createIdentity("bob");
    const eve = createIdentity("eve");
    const id = newPacketId();
    const p = sign(a, { type: PacketType.Direct, ttl: 5, id, recipient: b.peerId, timestamp: Date.now(), payload: seal(a, publicOf(b), id, utf8.encode("secret")) });
    expect(utf8.decode(open(b, publicOf(a), p)!)).toBe("secret");
    expect(open(eve, publicOf(a), p)).toBeNull();
    const tampered = { ...p, payload: p.payload.map((x, i) => (i === 30 ? x ^ 1 : x)) };
    expect(open(b, publicOf(a), tampered)).toBeNull();
  });

  it("shows both people the same safety number", () => {
    const a = createIdentity("alice");
    const b = createIdentity("bob");
    expect(safetyNumber(a.signPublic, b.signPublic)).toBe(safetyNumber(b.signPublic, a.signPublic));
    expect(safetyNumber(a.signPublic, b.signPublic)).toMatch(/^\d{4} \d{4} \d{4}$/);
  });
});

describe("frames", () => {
  it("splits and reassembles packets for small BLE writes, in any order", () => {
    const data = Uint8Array.from({ length: 900 }, (_, i) => i % 251);
    const frames = toFrames(data, 64);
    expect(frames.length).toBeGreaterThan(10);
    const r = new Reassembler();
    let out: Uint8Array | null = null;
    for (const f of [...frames].reverse()) out = r.push("link", f) ?? out;
    expect(out).toEqual(data);
  });
});

describe("mesh", () => {
  it("delivers a direct message across four hops and returns a receipt", () => {
    const net = new Net();
    const [a, b, c, d, e] = ["a", "b", "c", "d", "e"].map((n) => net.add(n)) as MeshNode[];
    net.connect(a!, b!);
    net.connect(b!, c!);
    net.connect(c!, d!);
    net.connect(d!, e!);
    a!.announce();
    e!.announce();
    net.run();

    const sent = a!.sendDirect(e!.peerId, "hello from the other end");
    net.run();

    const got = net.messages(e!);
    expect(got.map((m) => m.text)).toEqual(["hello from the other end"]);
    expect(got[0]!.from.nickname).toBe("a");
    expect(net.delivered_(a!)).toEqual([sent.id]);
    // Relays carried it but could not read it.
    for (const relay of [b!, c!, d!]) expect(net.messages(relay)).toEqual([]);
  });

  it("does not loop forever in a fully connected mesh and delivers each public message once", () => {
    const net = new Net();
    const nodes = Array.from({ length: 6 }, (_, i) => net.add(`n${i}`));
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) net.connect(nodes[i]!, nodes[j]!);
    nodes[0]!.sendPublic("everyone");
    net.run();
    for (const n of nodes.slice(1)) expect(net.messages(n).map((m) => m.text)).toEqual(["everyone"]);
  });

  it("stops relaying after the hop limit", () => {
    const net = new Net();
    const chain = Array.from({ length: MAX_TTL + 3 }, (_, i) => net.add(`c${i}`));
    for (let i = 0; i + 1 < chain.length; i++) net.connect(chain[i]!, chain[i + 1]!);
    chain[0]!.announce();
    net.run();
    chain[0]!.sendPublic("how far?");
    net.run();
    const reached = chain.filter((n) => net.messages(n).length > 0).length;
    expect(reached).toBe(MAX_TTL);
  });

  it("queues a message for a peer we have not heard from, and sends it once they announce", () => {
    const net = new Net();
    const a = net.add("a");
    const b = net.add("b");
    const bob = createIdentity("x"); // placeholder so we know b's id before connecting
    void bob;
    a.sendDirect(b.peerId, "waiting for you");
    net.connect(a, b);
    net.run();
    expect(net.messages(b).map((m) => m.text)).toEqual(["waiting for you"]);
  });

  it("stores and forwards: a relay hands a message to the recipient when they arrive later", () => {
    const net = new Net();
    const a = net.add("a");
    const relay = net.add("relay");
    const c = net.add("c");
    // c and a learn each other first, then c walks away.
    net.connect(a, relay);
    net.connect(relay, c);
    net.disconnect(relay, c);

    a.sendDirect(c.peerId, "left while you were away");
    net.run();
    expect(net.messages(c)).toEqual([]);

    net.connect(relay, c); // c comes back in range of the relay only
    net.run();
    expect(net.messages(c).map((m) => m.text)).toEqual(["left while you were away"]);
    expect(net.delivered_(a).length).toBe(1);
  });

  it("ignores packets that claim another node's id", () => {
    const net = new Net();
    const a = net.add("a");
    const b = net.add("b");
    net.connect(a, b);
    const mallory = createIdentity("mallory");
    const forged = sign(mallory, { type: PacketType.Public, ttl: 3, id: newPacketId(), recipient: BROADCAST, timestamp: Date.now(), payload: utf8.encode("i am a") });
    const spoofed = { ...forged, sender: a.me.peerId };
    for (const f of toFrames(encode(spoofed), 64)) b.receive(`${a.peerId}>${b.peerId}`, f);
    net.run();
    expect(net.messages(b)).toEqual([]);
  });
});

describe("fountain QR transfer", () => {
  const file = { name: "notes.txt", data: Uint8Array.from({ length: 12_345 }, (_, i) => (i * 7) % 256) };

  it("rebuilds the file from exactly K frames when nothing is missed", () => {
    const enc = new FountainEncoder(file, 400);
    const dec = new FountainDecoder();
    let last;
    for (let i = 0; i < enc.k; i++) last = dec.push(enc.nextFrame());
    expect(last!.done).toBe(true);
    expect(last!.file!.name).toBe("notes.txt");
    expect(last!.file!.data).toEqual(file.data);
  });

  it("still finishes when 40% of frames are lost, without needing a restart", () => {
    const enc = new FountainEncoder(file, 400);
    const dec = new FountainDecoder();
    let state = dec.push(enc.frame(10_000));
    let seed = 0;
    let rand = 12345;
    while (!state.done && seed < enc.k * 6) {
      rand = (rand * 1103515245 + 12345) % 2 ** 31;
      const frame = enc.frame(seed++);
      if (rand / 2 ** 31 < 0.4) continue; // camera missed it
      state = dec.push(frame);
    }
    expect(state.done).toBe(true);
    expect(state.file!.data).toEqual(file.data);
    expect(toHex(state.file!.data.slice(0, 4))).toBe(toHex(file.data.slice(0, 4)));
  });

  it("ignores frames from a different transfer and junk QR codes", () => {
    const a = new FountainEncoder(file, 400, 1);
    const b = new FountainEncoder({ name: "other", data: new Uint8Array(100) }, 400, 2);
    const dec = new FountainDecoder();
    dec.push(a.frame(0));
    dec.push(b.frame(0));
    dec.push("https://example.com");
    let s = dec.push(a.frame(1));
    for (let i = 2; !s.done && i < a.k * 4; i++) s = dec.push(a.frame(i));
    expect(s.file!.name).toBe("notes.txt");
  });
});
