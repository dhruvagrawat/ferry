"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { MeshNode, createIdentity, type MeshEvent } from "@ferry/core";

/** Phones placed on a 100×60 board; two are linked when within RANGE of each other. */
const PHONES = [
  { name: "Asha", x: 8, y: 44 },
  { name: "Ben", x: 22, y: 26 },
  { name: "Chen", x: 37, y: 40 },
  { name: "Dara", x: 50, y: 18 },
  { name: "Eli", x: 58, y: 42 },
  { name: "Femi", x: 72, y: 24 },
  { name: "Gus", x: 80, y: 48 },
  { name: "Hana", x: 93, y: 30 },
];
const RANGE = 23;
const HOP_MS = 520;

type Flight = { from: number; to: number; start: number; kind: "announce" | "data" };
type LogLine = { t: number; text: string; tone: "ok" | "mute" | "warn" };

const dist = (a: (typeof PHONES)[number], b: (typeof PHONES)[number]) => Math.hypot(a.x - b.x, a.y - b.y);

export default function MeshDemo() {
  const [online, setOnline] = useState<boolean[]>(() => PHONES.map(() => true));
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(PHONES.length - 1);
  const [text, setText] = useState("Meet at the north gate, 6pm");
  const [log, setLog] = useState<LogLine[]>([]);
  const [, setTick] = useState(0);
  const flights = useRef<Flight[]>([]);
  const linked = useRef(new Set<string>());
  const timers = useRef<number[]>([]);
  const glow = useRef<Map<number, number>>(new Map());

  const push = (text: string, tone: LogLine["tone"] = "mute") =>
    setLog((l) => [{ t: Date.now(), text, tone }, ...l].slice(0, 40));

  // One MeshNode per phone, running the real Ferry protocol.
  const nodes = useMemo(() => {
    return PHONES.map((p, i) => {
      const node: MeshNode = new MeshNode(createIdentity(p.name), {
        onEvent: (e: MeshEvent) => {
          if (e.type === "message" && !e.message.mine) {
            glow.current.set(i, performance.now());
            push(`${p.name} decrypted a message from ${e.message.from.nickname}: “${e.message.text}”`, "ok");
          }
          if (e.type === "delivered") push(`${p.name} got a signed delivery receipt`, "ok");
        },
      });
      return node;
    });
  }, []);

  // Keep links in sync with who is online and in range.
  useEffect(() => {
    const want = new Set<string>();
    for (let i = 0; i < PHONES.length; i++)
      for (let j = i + 1; j < PHONES.length; j++)
        if (online[i] && online[j] && dist(PHONES[i]!, PHONES[j]!) <= RANGE) want.add(`${i}-${j}`);

    for (const key of [...linked.current]) {
      if (want.has(key)) continue;
      const [i, j] = key.split("-").map(Number) as [number, number];
      nodes[i]!.removeLink(`L${j}`);
      nodes[j]!.removeLink(`L${i}`);
      linked.current.delete(key);
    }
    for (const key of want) {
      if (linked.current.has(key)) continue;
      const [i, j] = key.split("-").map(Number) as [number, number];
      linked.current.add(key);
      const wire = (a: number, b: number) => ({
        id: `L${b}`,
        mtu: 512,
        send: (frame: Uint8Array) => {
          const kind = frame.length > 200 && frame.length < 230 ? "announce" : "data";
          flights.current.push({ from: a, to: b, start: performance.now(), kind });
          const t = window.setTimeout(() => {
            if (linked.current.has(a < b ? `${a}-${b}` : `${b}-${a}`)) nodes[b]!.receive(`L${a}`, frame);
          }, HOP_MS);
          timers.current.push(t);
        },
      });
      nodes[i]!.addLink(wire(i, j));
      nodes[j]!.addLink(wire(j, i));
    }
  }, [online, nodes]);

  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const now = performance.now();
      flights.current = flights.current.filter((f) => now - f.start < HOP_MS);
      setTick((t) => (t + 1) % 1_000_000);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    const ann = window.setInterval(() => nodes.forEach((n, i) => online[i] && n.announce()), 9000);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(ann);
    };
  }, [nodes, online]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const send = () => {
    if (from === to || !text.trim()) return;
    if (!online[from]) return push(`${PHONES[from]!.name} is out of range of everyone.`, "warn");
    nodes[from]!.sendDirect(nodes[to]!.peerId, text.trim());
    push(`${PHONES[from]!.name} encrypted a message only ${PHONES[to]!.name} can read and handed it to nearby phones`);
  };

  const toggle = (i: number) => {
    setOnline((o) => o.map((v, k) => (k === i ? !v : v)));
    push(online[i] ? `${PHONES[i]!.name} walked out of range` : `${PHONES[i]!.name} is back in range`, "warn");
  };

  const now = performance.now();

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
      <div className="rounded-xl border border-line bg-panel/80 p-3">
        <svg viewBox="0 0 100 62" className="w-full select-none" role="img" aria-label="Simulated mesh of eight phones">
          {[...linked.current].map((key) => {
            const [i, j] = key.split("-").map(Number) as [number, number];
            const a = PHONES[i]!;
            const b = PHONES[j]!;
            return <line key={key} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--color-line)" strokeWidth={0.5} />;
          })}
          {flights.current.map((f, k) => {
            const a = PHONES[f.from]!;
            const b = PHONES[f.to]!;
            const p = Math.min(1, (now - f.start) / HOP_MS);
            return (
              <circle
                key={k}
                cx={a.x + (b.x - a.x) * p}
                cy={a.y + (b.y - a.y) * p}
                r={f.kind === "announce" ? 0.55 : 0.9}
                fill={f.kind === "announce" ? "var(--color-mute)" : "var(--color-signal)"}
              />
            );
          })}
          {PHONES.map((p, i) => {
            const lit = now - (glow.current.get(i) ?? -1e9) < 1600;
            const role = i === from ? "from" : i === to ? "to" : null;
            return (
              <g key={p.name} onClick={() => toggle(i)} className="cursor-pointer">
                <circle cx={p.x} cy={p.y} r={RANGE} fill="var(--color-signal)" opacity={online[i] ? 0.025 : 0} />
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={2.6}
                  fill={online[i] ? (lit ? "var(--color-signal)" : "var(--color-ink)") : "transparent"}
                  stroke={online[i] ? (role ? "var(--color-signal)" : "var(--color-paper)") : "var(--color-mute)"}
                  strokeDasharray={online[i] ? undefined : "1 1"}
                  strokeWidth={role ? 0.7 : 0.35}
                />
                <text x={p.x} y={p.y + 6.2} textAnchor="middle" fontSize={2.6} fill={online[i] ? "var(--color-paper)" : "var(--color-mute)"} className="font-mono">
                  {p.name}
                </text>
                {role && (
                  <text x={p.x} y={p.y - 4.3} textAnchor="middle" fontSize={1.9} fill="var(--color-signal)" className="font-mono uppercase">
                    {role}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        <p className="px-1 pt-2 font-mono text-[11px] text-mute">
          Tap a phone to move it out of range. Green dots are encrypted packets; grey are hellos.
        </p>
      </div>

      <div className="flex flex-col gap-3">
        <div className="rounded-xl border border-line bg-panel/80 p-4">
          <div className="grid grid-cols-2 gap-2">
            {(["From", "To"] as const).map((label) => (
              <label key={label} className="font-mono text-[11px] uppercase tracking-wider text-mute">
                {label}
                <select
                  value={label === "From" ? from : to}
                  onChange={(e) => (label === "From" ? setFrom : setTo)(Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-line bg-ink px-2 py-1.5 font-sans text-sm normal-case tracking-normal text-paper"
                >
                  {PHONES.map((p, i) => (
                    <option key={p.name} value={i}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && send()}
            maxLength={120}
            className="mt-3 w-full rounded-md border border-line bg-ink px-3 py-2 text-sm text-paper outline-none focus:border-signal"
            aria-label="Message"
          />
          <button
            onClick={send}
            className="mt-3 w-full rounded-md bg-signal px-3 py-2 text-sm font-semibold text-ink transition hover:brightness-110 active:scale-[0.99]"
          >
            Send private message
          </button>
        </div>
        <ol className="h-56 overflow-y-auto rounded-xl border border-line bg-panel/80 p-3 font-mono text-[11.5px] leading-relaxed lg:h-auto lg:flex-1">
          {log.length === 0 && <li className="text-mute">Events appear here.</li>}
          {log.map((l) => (
            <li key={l.t + l.text} className={l.tone === "ok" ? "text-signal" : l.tone === "warn" ? "text-amber" : "text-mute"}>
              {l.text}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
