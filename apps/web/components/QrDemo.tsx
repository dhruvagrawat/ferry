"use client";

import { useEffect, useRef, useState } from "react";
import { FountainDecoder, FountainEncoder, utf8 } from "@ferry/core";
import { useOnScreen } from "@/lib/hooks";

/** Slow enough (under 3 changes a second) not to bother anyone sensitive to flicker. The app runs faster. */
const FRAME_MS = 380;
const BLOCK = 110;

const SAMPLE = {
  name: "sample-note.txt",
  text: Array.from({ length: 24 }, (_, i) => `Line ${i + 1} of a sample file, made up for this demo and sent as QR codes.`).join("\n"),
};

type State = { shown: number; missed: number; caught: boolean; blocks: boolean[]; done: boolean; verified: boolean };
type Run = { enc: FountainEncoder; dec: FountainDecoder };

export default function QrDemo() {
  const [loss, setLoss] = useState(30);
  const [running, setRunning] = useState(false);
  const [path, setPath] = useState<{ d: string; size: number } | null>(null);
  const [state, setState] = useState<State | null>(null);
  const run = useRef<Run | null>(null);
  const lossRef = useRef(loss);
  const box = useRef<HTMLDivElement>(null);
  const visible = useOnScreen(box);

  const start = () => {
    const enc = new FountainEncoder({ name: SAMPLE.name, data: utf8.encode(SAMPLE.text) }, BLOCK);
    run.current = { enc, dec: new FountainDecoder() };
    setState({ shown: 0, missed: 0, caught: true, blocks: new Array(enc.k).fill(false), done: false, verified: false });
    setRunning(true);
  };

  useEffect(() => {
    if (!running || !visible) return;
    let live = true;
    let timer = 0;
    void import("qrcode").then(({ create }) => {
      const step = () => {
        if (!live || !run.current) return;
        const { enc, dec } = run.current;
        const frame = enc.nextFrame();
        const { size, data } = create(frame, { errorCorrectionLevel: "L" }).modules;
        let d = "";
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (data[y * size + x]) d += `M${x} ${y}h1v1h-1z`;
        setPath({ d, size });

        const caught = Math.random() * 100 >= lossRef.current;
        const p = caught ? dec.push(frame) : null;
        setState((s) => s && {
          shown: s.shown + 1,
          missed: s.missed + (caught ? 0 : 1),
          caught,
          blocks: caught ? dec.blocks() : s.blocks,
          done: !!p?.done,
          verified: !!p?.file,
        });
        if (p?.done) setRunning(false);
        else timer = window.setTimeout(step, FRAME_MS);
      };
      step();
    });
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [running, visible]);

  const solved = state?.blocks.filter(Boolean).length ?? 0;
  const total = state?.blocks.length ?? 0;

  return (
    <div ref={box} className="rounded-xl border border-line bg-panel/80 p-5">
      <div className="grid items-start gap-6 sm:grid-cols-[200px_1fr]">
        <div>
          <p className="mb-2 text-[13px] text-mute">Sender&apos;s screen</p>
          <div className="grid aspect-square w-[200px] max-w-full place-items-center rounded-lg bg-white p-3 text-center text-sm text-ink">
            {path ? (
              <svg viewBox={`0 0 ${path.size} ${path.size}`} className="h-full w-full" shapeRendering="crispEdges" role="img" aria-label="QR code frame">
                <path d={path.d} fill="#000" />
              </svg>
            ) : (
              "QR codes appear here"
            )}
          </div>
        </div>
        <div className="min-w-0">
          <p className="mb-2 text-[13px] text-mute">Pieces the receiver has rebuilt</p>
          <div className="flex min-h-[72px] flex-wrap content-start gap-1" role="img" aria-label={`${solved} of ${total} pieces rebuilt`}>
            {(state?.blocks ?? new Array(18).fill(false)).map((b: boolean, i: number) => (
              <span key={i} className={`h-5 w-5 rounded-[3px] border ${b ? "border-signal bg-signal" : "border-line"}`} />
            ))}
          </div>
          <p className="mt-3 min-h-[42px] text-[15px] leading-snug" aria-live={state?.done ? "polite" : "off"}>
            {!state ? (
              <span className="text-mute">Start the transfer to watch a file cross over.</span>
            ) : state.done ? (
              <span className={state.verified ? "text-signal" : "text-danger"}>
                {state.verified ? `File rebuilt and SHA-256 verified, with ${state.missed} of ${state.shown} frames missed.` : "Checksum didn't match."}
              </span>
            ) : (
              <span className={state.caught ? "text-paper" : "text-amber"}>
                {state.caught ? "Frame caught" : "Frame missed"}: {solved} of {total} pieces after {state.shown} frames
              </span>
            )}
          </p>
        </div>
      </div>
      <div className="mt-5 flex flex-wrap items-end gap-4 border-t border-line pt-5">
        <label className="min-w-[200px] flex-1 text-[13px] text-mute">
          Camera misses {loss}% of frames
          <input
            type="range"
            min={0}
            max={70}
            step={10}
            value={loss}
            onChange={(e) => {
              setLoss(Number(e.target.value));
              lossRef.current = Number(e.target.value);
            }}
            className="mt-1 block h-8 w-full accent-signal"
          />
        </label>
        <button onClick={running ? () => setRunning(false) : start} className="h-11 rounded-md bg-signal px-5 text-sm font-semibold text-ink hover:brightness-110">
          {running ? "Stop" : state ? "Send it again" : "Start transfer"}
        </button>
      </div>
      <p className="mt-4 text-[13px] text-mute">Real Ferry encoder and decoder with a made-up sample file. Missed frames are simulated; no camera is used.</p>
    </div>
  );
}
