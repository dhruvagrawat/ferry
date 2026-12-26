import { describe, expect, it } from "vitest";
import {
  BROADCAST,
  FountainDecoder,
  FountainEncoder,
  MAX_TEXT_BYTES,
  MAX_TTL,
  MeshNode,
  PacketType,
  QR_PREFIX,
  Reassembler,
  Writer,
  announcePayload,
  concat,
  contactCode,
  createIdentity,
  encode,
  fromHex,
  newPacketId,
  parseContactCode,
  publicOf,
  seal,
  sign,
  toBase64,
  toFrames,
  toHex,
  utf8,
  type Identity,
  type MeshEvent,
  type Packet,
} from "../src";

function device(name: string, now?: () => number) {
  const events: MeshEvent[] = [];
  const node = new MeshNode(createIdentity(name), { onEvent: (e) => events.push(e), now });
  const texts = () => events.flatMap((e) => (e.type === "message" ? [e.message.text] : []));
  const ids = (type: "delivered" | "relayed") => events.flatMap((e) => (e.type === type ? [e.id] : []));
  return { node, events, texts, ids };
}
type Device = ReturnType<typeof device>;

const inject = (d: Device, p: Packet) => toFrames(encode(p)).forEach((f) => d.node.receive("radio", f));
const packet = (from: Identity, type: PacketType, payload: Uint8Array, over: Partial<Packet> = {}) =>
  sign(from, { type, ttl: MAX_TTL, id: newPacketId(), recipient: BROADCAST, timestamp: Date.now(), payload, ...over });
const announce = (who: Identity, timestamp = Date.now()) => packet(who, PacketType.Announce, announcePayload(who), { timestamp });

function join(a: Device, b: Device) {
  a.node.addLink({ id: b.node.peerId, send: (f) => b.node.receive(a.node.peerId, f) });
  b.node.addLink({ id: a.node.peerId, send: (f) => a.node.receive(b.node.peerId, f) });
}
function part(a: Device, b: Device) {
  a.node.removeLink(b.node.peerId);
  b.node.removeLink(a.node.peerId);
}
function introduce(...all: Device[]) {
  for (const a of all) for (const b of all) if (a !== b) inject(a, announce(b.node.me));
}

describe("hostile or damaged input", () => {
  it("ignores malformed radio frames", () => {
    const { node } = device("a");
    for (const f of [[], [0xf1], [0xf1, 1, 2, 3], [0, 0, 0, 0, 0, 0, 0, 0]]) expect(() => node.receive("x", Uint8Array.from(f))).not.toThrow();
  });

  it("limits half-finished packets per link without affecting other links", () => {
    const r = new Reassembler();
    const [first, second] = toFrames(new Uint8Array(200), 180) as [Uint8Array, Uint8Array];
    r.push("good", first);
    for (let i = 0; i < 5000; i++) r.push("bad", toFrames(new Uint8Array(200), 180)[0]!);
    expect(r.size).toBeLessThan(100);
    expect(r.push("good", second)).toHaveLength(200);
  });

  it("ignores malformed and oversized QR frames", () => {
    const frame = (total: number, blockSize: number, data = blockSize) =>
      QR_PREFIX + toBase64(concat(new Writer().u32(1).u32(total).u16(blockSize).u32(0).done(), new Uint8Array(data)));
    const dec = new FountainDecoder();
    for (const t of [QR_PREFIX, QR_PREFIX + "AAAA", QR_PREFIX + "!!", frame(4e9, 400), frame(0, 400), frame(100_000, 1), frame(500, 0)])
      expect(dec.push(t)).toMatchObject({ done: false, total: 0 });
    // None of that junk locks the decoder: a real transfer still works.
    const enc = new FountainEncoder({ name: "ok", data: new Uint8Array(900) }, 300);
    let s = dec.push(enc.nextFrame());
    while (!s.done) s = dec.push(enc.nextFrame());
    expect(s.file?.name).toBe("ok");
  });

  it("does not let a damaged copy block the real packet, known sender or not", () => {
    for (const known of [true, false]) {
      const a = device("a");
      const b = createIdentity("b");
      if (known) inject(a, announce(b));
      const real = packet(b, PacketType.Public, utf8.encode("real"));
      inject(a, { ...real, payload: utf8.encode("fake") });
      inject(a, real);
      inject(a, real);
      if (!known) inject(a, announce(b));
      inject(a, real);
      expect(a.texts()).toEqual(["real"]);
    }
  });

  it("only accepts a receipt from the person the message was for", () => {
    const [a, b, relay] = [device("a"), device("b"), device("relay")];
    introduce(a, b, relay);
    const sent = a.node.sendDirect(b.node.peerId, "hi");
    const receipt = (from: Identity) => {
      const id = newPacketId();
      const box = seal(from, publicOf(a.node.me), id, fromHex(sent.id));
      return packet(from, PacketType.Ack, box, { id, recipient: a.node.me.peerId });
    };
    inject(a, receipt(relay.node.me));
    expect(a.ids("delivered")).toEqual([]);
    inject(a, receipt(b.node.me));
    expect(a.ids("delivered")).toEqual([sent.id]);
  });

  it("ignores peers that announce an unusable encryption key", () => {
    const a = device("a");
    inject(a, announce({ ...createIdentity("bad"), dhPublic: new Uint8Array(32) }));
    expect(a.node.knownPeers()).toEqual([]);
  });

  it("does not let an older announce replace a newer name", () => {
    const a = device("a");
    const b = createIdentity("new name");
    inject(a, announce(b));
    inject(a, announce({ ...b, nickname: "old name" }, Date.now() - 60_000));
    expect(a.node.knownPeers().map((p) => p.nickname)).toEqual(["new name"]);
  });

  it("bounds what strangers can make us store, and keeps our own messages", () => {
    const [a, b] = [device("a"), device("b")];
    introduce(a, b);
    a.node.sendDirect(b.node.peerId, "mine");
    const stranger = createIdentity("stranger");
    for (let i = 0; i < 700; i++) inject(a, packet(stranger, PacketType.Direct, new Uint8Array(50), { recipient: new Uint8Array(8).fill(9) }));
    let packets = 0;
    a.node.addLink({ id: "probe", send: () => packets++ });
    expect(packets).toBeLessThan(600);
    join(a, b);
    expect(b.texts()).toEqual(["mine"]);
  });

  it("forgets the longest-unheard strangers first, never contacts", () => {
    const a = new MeshNode(createIdentity("a"), { maxPeers: 5 });
    const friend = createIdentity("friend");
    a.addContact(publicOf(friend));
    for (let i = 0; i < 12; i++) toFrames(encode(announce(createIdentity(`s${i}`)))).forEach((f) => a.receive("x", f));
    const names = a.knownPeers().map((p) => p.nickname);
    expect(names).toHaveLength(5);
    expect(names).toEqual(expect.arrayContaining(["friend", "s11"]));
  });

  it("refuses text too long for the smallest link, before sending any of it", () => {
    const a = device("a");
    let frames = 0;
    a.node.addLink({ id: "x", mtu: 23, send: () => frames++ });
    frames = 0;
    expect(() => a.node.sendPublic("x".repeat(MAX_TEXT_BYTES + 1))).toThrow(RangeError);
    expect(frames).toBe(0);
    a.node.sendPublic("x".repeat(MAX_TEXT_BYTES));
    expect(frames).toBeGreaterThan(0);
  });
});

describe("reliability", () => {
  it("resends when the same phone reconnects after a dropped link", () => {
    const [a, b] = [device("a"), device("b")];
    introduce(a, b);
    a.node.addLink({ id: b.node.peerId, send: () => {} }); // link looks up, but nothing arrives
    a.node.sendDirect(b.node.peerId, "again");
    a.node.removeLink(b.node.peerId);
    join(a, b);
    expect(b.texts()).toEqual(["again"]);
  });

  it("carries the receipt back to a sender who had walked away", () => {
    const [a, relay, b] = [device("a"), device("relay"), device("b")];
    introduce(a, relay, b);
    join(a, relay);
    const sent = a.node.sendDirect(b.node.peerId, "hi");
    part(a, relay);
    join(relay, b);
    expect(b.texts()).toEqual(["hi"]);
    part(relay, b);
    join(a, relay);
    expect(a.ids("delivered")).toEqual([sent.id]);
  });

  it("says when a waiting message is first handed to another phone", () => {
    const [a, b] = [device("a"), device("b")];
    introduce(a, b);
    const sent = a.node.sendDirect(b.node.peerId, "hi");
    expect(a.ids("relayed")).toEqual([]);
    join(a, b);
    expect(a.ids("relayed")).toEqual([sent.id]);
  });

  it("keeps our own unsent messages longer than relayed ones", () => {
    let t = 1_800_000_000_000;
    const now = () => t;
    const [a, b] = [device("a", now), device("b", now)];
    a.node.addContact(publicOf(b.node.me));
    a.node.sendDirect(b.node.peerId, "hours later");
    t += 5 * 60 * 60_000;
    join(a, b);
    expect(b.texts()).toEqual(["hours later"]);
  });

  it("switches to a restarted QR transfer instead of getting stuck on the old one", () => {
    const file = { name: "a", data: new Uint8Array(3000) };
    const [first, second] = [new FountainEncoder(file, 300, 1), new FountainEncoder(file, 300, 2)];
    const dec = new FountainDecoder();
    dec.push(first.nextFrame());
    let s = dec.push(second.nextFrame());
    for (let i = 0; i < 40 && !s.done; i++) s = dec.push(second.nextFrame());
    expect(s.done).toBe(true);
  });
});

describe("QR efficiency", () => {
  it("needs under twice the ideal number of scans when 40% are missed", () => {
    let rand = 7;
    const missed = () => (rand = (rand * 1103515245 + 12345) % 2 ** 31) / 2 ** 31 < 0.4;
    let caught = 0;
    let ideal = 0;
    for (let t = 1; t <= 10; t++) {
      const enc = new FountainEncoder({ name: "f", data: new Uint8Array(20_000).fill(t) }, 300, t);
      const dec = new FountainDecoder();
      for (let i = 0, done = false; !done; i++) {
        expect(i).toBeLessThan(enc.k * 10);
        const frame = enc.nextFrame();
        if (missed()) continue;
        caught++;
        done = dec.push(frame).done;
      }
      ideal += enc.k;
    }
    expect(caught / ideal).toBeLessThan(2);
  });
});

describe("QR contacts", () => {
  it("round-trips a contact and rejects altered or unrelated codes", () => {
    const me = createIdentity("Zoë");
    const code = contactCode(me);
    expect(parseContactCode(code)).toEqual(publicOf(me));
    expect(parseContactCode(code.slice(0, 60) + (code[60] === "A" ? "B" : "A") + code.slice(61))).toBeNull();
    for (const junk of ["", "https://example.com", code.slice(0, 30)]) expect(parseContactCode(junk)).toBeNull();
  });

  it("lets you message a scanned contact you have never heard on the radio", () => {
    const [a, b] = [device("a"), device("b")];
    a.node.addContact(parseContactCode(contactCode(b.node.me))!);
    a.node.sendDirect(b.node.peerId, "scanned you");
    join(a, b);
    expect(b.texts()).toEqual(["scanned you"]);
    expect(toHex(a.node.knownPeers()[0]!.peerId)).toBe(b.node.peerId);
  });
});
