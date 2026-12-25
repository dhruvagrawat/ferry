"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MeshNode, PacketType, createIdentity, decode, toHex, type MeshEvent } from "@ferry/core";
import { useOnScreen, useReducedMotion } from "@/lib/hooks";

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
const HELLO_MS = 9000;
/** Big enough that every demo packet travels as a single frame. */
const MTU = 1024;
const FRAME_HEADER = 7;

type Flight = { key: number; from: number; to: number; kind: "hello" | "message" | "receipt" };
type LogLine = { key: number; text: string; tone: "ok" | "mute" | "warn" };

const name = (i: number) => PHONES[i]!.name;
const edge = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);
const ends = (key: string) => key.split("-").map(Number) as [number, number];

const LINKS = PHONES.flatMap((a, i) =>
  PHONES.flatMap((b, j) => (j > i && Math.hypot(a.x - b.x, a.y - b.y) <= RANGE ? [edge(i, j)] : [])),
);

const COLOR = { hello: "var(--color-mute)", message: "var(--color-signal)", receipt: "var(--color-amber)" };

export default function MeshDemo() {
  const [online, setOnline] = useState<boolean[]>(() => PHONES.map(() => true));
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(PHONES.length - 1);
  const [text, setText] = useState("Meet at the north gate, 6pm");
  const [log, setLog] = useState<LogLine[]>([]);
  const [flights, setFlights] = useState<Flight[]>([]);
  const [route, setRoute] = useState<number[]>([]);
  const [lit, setLit] = useState<number | null>(null);

  const board = useRef<HTMLDivElement>(null);
  const visible = useOnScreen(board);
  const still = useReducedMotion();

  const nodes = useRef<MeshNode[]>([]);
  const linked = useRef(new Set<string>());
  const timers = useRef(new Set<number>());
  const nextKey = useRef(0);
  /** For each packet: which phone first handed it to whom. Gives the real route it took. */
  const cameFrom = useRef(new Map<string, Map<number, number>>());
  const greeted = useRef(false);

  const later = useCallback((ms: number, run: () => void) => {
    const t = window.setTimeout(() => {
      timers.current.delete(t);
      run();
    }, ms);
    timers.current.add(t);
  }, []);

  const say = useCallback((line: string, tone: LogLine["tone"] = "mute") => {
    setLog((l) => [{ key: nextKey.current++, text: line, tone }, ...l].slice(0, 40));
  }, []);

  const routeTo = (id: string, dest: number) => {
    const hops = cameFrom.current.get(id);
    const path = [dest];
    for (let at = hops?.get(dest); at !== undefined && !path.includes(at); at = hops?.get(at)) path.unshift(at);
    return path;
  };

  const onEvent = useCallback(
    (i: number, e: MeshEvent) => {
      if (e.type === "message") {
        const path = routeTo(e.message.id, i);
        setRoute(path);
        setLit(i);
        later(2400, () => setLit((v) => (v === i ? null : v)));
        say(`${name(i)} decrypted “${e.message.text}” from ${e.message.from.nickname}`, "ok");
        say(`Route: ${path.map(name).join(" → ")} (${path.length - 1} hop${path.length === 2 ? "" : "s"})`);
      }
      if (e.type === "delivered") say(`${name(i)} got a signed delivery receipt`, "ok");
    },
    [later, say],
  );

  // One MeshNode per phone, running the real Ferry protocol. Created once the demo is first seen.
  const wake = useCallback(() => {
    if (nodes.current.length === 0)
      nodes.current = PHONES.map((p, i) => new MeshNode(createIdentity(p.name), { onEvent: (e) => onEvent(i, e) }));
    return nodes.current;
  }, [onEvent]);

  // Keep links in sync with who is online.
  useEffect(() => {
    if (!visible && nodes.current.length === 0) return;
    const ns = wake();
    const want = new Set(LINKS.filter((key) => ends(key).every((i) => online[i])));

    for (const key of [...linked.current]) {
      if (want.has(key)) continue;
      const [i, j] = ends(key);
      linked.current.delete(key);
      ns[i]!.removeLink(`L${j}`);
      ns[j]!.removeLink(`L${i}`);
    }

    const wire = (a: number, b: number) => ({
      id: `L${b}`,
      mtu: MTU,
      send: (frame: Uint8Array) => {
        const p = decode(frame.slice(FRAME_HEADER));
        const id = toHex(p.id);
        const flight: Flight = {
          key: nextKey.current++,
          from: a,
          to: b,
          kind: p.type === PacketType.Announce ? "hello" : p.type === PacketType.Ack ? "receipt" : "message",
        };
        setFlights((f) => [...f, flight]);
        later(HOP_MS, () => {
          setFlights((f) => f.filter((x) => x !== flight));
          if (!linked.current.has(edge(a, b))) return; // walked away mid-flight
          if (p.type === PacketType.Direct) {
            const hops = cameFrom.current.get(id) ?? new Map<number, number>();
            if (!hops.has(b)) hops.set(b, a);
            cameFrom.current.set(id, hops);
            if (cameFrom.current.size > 50) cameFrom.current.delete(cameFrom.current.keys().next().value!);
          }
          ns[b]!.receive(`L${a}`, frame);
        });
      },
    });
    for (const key of want) {
      if (linked.current.has(key)) continue;
      const [i, j] = ends(key);
      linked.current.add(key);
      ns[i]!.addLink(wire(i, j));
      ns[j]!.addLink(wire(j, i));
    }
  }, [online, visible, wake, later]);

  const send = useCallback(
    (a: number, b: number, body: string) => {
      setRoute([]);
      const ns = wake();
      ns[a]!.sendDirect(ns[b]!.peerId, body);
      say(
        online[a]
          ? `${name(a)} encrypted a message only ${name(b)} can read`
          : `${name(a)} is out of range. The message waits on ${name(a)}'s phone until someone is near.`,
        online[a] ? "mute" : "warn",
      );
    },
    [online, say, wake],
  );

  // Show the relay working as soon as the demo is seen, instead of an empty log.
  useEffect(() => {
    if (!visible || greeted.current) return;
    greeted.current = true;
    send(0, PHONES.length - 1, "Meet at the north gate, 6pm");
  }, [visible, send]);

  // Phones say hello now and then, but only while someone is watching.
  useEffect(() => {
    if (!visible) return;
    const t = window.setInterval(() => nodes.current.forEach((n, i) => online[i] && n.announce()), HELLO_MS);
    return () => clearInterval(t);
  }, [visible, online]);

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((t) => clearTimeout(t));
  }, []);

  const toggle = (i: number) => {
    setOnline((o) => o.map((v, k) => (k === i ? !v : v)));
    setRoute([]);
    say(online[i] ? `${name(i)} walked out of range` : `${name(i)} is back in range`, "warn");
  };

  const onRoute = new Set(route.slice(1).map((b, k) => edge(route[k]!, b)));
  const blocked = from === to ? "Pick two different people." : !text.trim() ? "Write a message first." : null;

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
      <div ref={board} className="rounded-xl border border-line bg-panel/80 p-3">
        <svg viewBox="0 0 100 60" className="w-full select-none" role="group" aria-label="Map of eight simulated phones">
          <g fill="var(--color-signal)" pointerEvents="none">
            {PHONES.map((p, i) => online[i] && <circle key={p.name} cx={p.x} cy={p.y} r={RANGE / 2} opacity={0.05} />)}
          </g>
          {LINKS.filter((key) => ends(key).every((i) => online[i])).map((key) => {
            const [a, b] = ends(key).map((i) => PHONES[i]!) as [(typeof PHONES)[number], (typeof PHONES)[number]];
            const hot = onRoute.has(key);
            return (
              <line key={key} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={hot ? "var(--color-signal)" : "#3a4d46"} strokeWidth={hot ? 0.8 : 0.45} />
            );
          })}
          {!still &&
            flights.map((f) => {
              const a = PHONES[f.from]!;
              const b = PHONES[f.to]!;
              return (
                <circle
                  key={f.key}
                  className="packet"
                  r={f.kind === "hello" ? 0.55 : 1}
                  fill={COLOR[f.kind]}
                  style={{ "--x0": `${a.x}px`, "--y0": `${a.y}px`, "--x1": `${b.x}px`, "--y1": `${b.y}px`, animationDuration: `${HOP_MS}ms` } as React.CSSProperties}
                />
              );
            })}
          {PHONES.map((p, i) => {
            const role = i === from ? "from" : i === to ? "to" : null;
            return (
              <g
                key={p.name}
                role="button"
                tabIndex={0}
                aria-pressed={online[i]}
                aria-label={`${p.name}, ${online[i] ? "in range" : "out of range"}`}
                onClick={() => toggle(i)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  toggle(i);
                }}
                className="phone cursor-pointer outline-none"
              >
                <circle cx={p.x} cy={p.y + 1} r={7} fill="transparent" />
                <circle
                  className="dot"
                  cx={p.x}
                  cy={p.y}
                  r={2.6}
                  fill={online[i] && lit === i ? "var(--color-signal)" : "var(--color-ink)"}
                  stroke={online[i] ? (role ? "var(--color-signal)" : "var(--color-paper)") : "var(--color-mute)"}
                  strokeDasharray={online[i] ? undefined : "1 1"}
                  strokeWidth={role ? 0.7 : 0.35}
                />
                <text x={p.x} y={p.y + 6.8} textAnchor="middle" fill={online[i] ? "var(--color-paper)" : "var(--color-mute)"} className="halo font-mono text-[3.6px] md:text-[2.4px]">
                  {p.name}
                </text>
                {role && (
                  <text x={p.x} y={p.y - 4.4} textAnchor="middle" fill="var(--color-signal)" className="halo font-mono text-[3.4px] md:text-[2px]">
                    {role}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 px-1 pt-2 text-[13px] text-mute">
          <span className="text-paper">Tap a phone to move it out of range.</span>
          {!still &&
            ([["message", "Message"], ["receipt", "Receipt"], ["hello", "Hello"]] as const).map(([kind, label]) => (
              <span key={kind} className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full" style={{ background: COLOR[kind] }} />
                {label}
              </span>
            ))}
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <form
          className="rounded-xl border border-line bg-panel/80 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!blocked) send(from, to, text.trim());
          }}
        >
          <div className="grid grid-cols-2 gap-2">
            {(["From", "To"] as const).map((label) => (
              <label key={label} className="text-[13px] text-mute">
                {label}
                <select
                  value={label === "From" ? from : to}
                  onChange={(e) => {
                    (label === "From" ? setFrom : setTo)(Number(e.target.value));
                    setRoute([]);
                  }}
                  className="mt-1 h-11 w-full rounded-md border border-line bg-ink px-2 text-base text-paper md:text-sm"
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
          <label className="mt-3 block text-[13px] text-mute">
            Message
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={120}
              className="mt-1 h-11 w-full rounded-md border border-line bg-ink px-3 text-base text-paper md:text-sm"
            />
          </label>
          <button
            disabled={!!blocked}
            className="mt-3 h-11 w-full rounded-md bg-signal px-3 text-sm font-semibold text-ink transition hover:brightness-110 disabled:opacity-50"
          >
            Send private message
          </button>
          {blocked && <p className="mt-2 text-[13px] text-amber">{blocked}</p>}
        </form>
        <div className="relative h-52 lg:h-auto lg:min-h-40 lg:flex-1">
        <ol
          aria-label="What just happened, newest first"
          aria-live="polite"
          tabIndex={0}
          className="absolute inset-0 space-y-1.5 overflow-y-auto rounded-xl border border-line bg-panel/80 p-4 text-[13px] leading-snug"
        >
          {log.length === 0 && <li className="text-mute">Starting eight phones…</li>}
          {log.map((l) => (
            <li key={l.key} className={l.tone === "ok" ? "text-signal" : l.tone === "warn" ? "text-amber" : "text-mute"}>
              {l.text}
            </li>
          ))}
        </ol>
        </div>
      </div>
    </div>
  );
}
