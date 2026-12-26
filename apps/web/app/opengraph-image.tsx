import { ImageResponse } from "next/og";

export const alt = "Ferry: messages that find their way when the internet doesn't";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const DOTS = [
  [90, 470],
  [330, 545],
  [590, 460],
  [850, 540],
  [1090, 455],
] as const;

export default function Image() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#0b0f0e", color: "#e9efe9", padding: 72 }}>
        <div style={{ fontSize: 28, letterSpacing: 12, color: "#5cf2a8" }}>FERRY</div>
        <div style={{ fontSize: 76, lineHeight: 1.05, marginTop: 36, maxWidth: 1000, letterSpacing: -2 }}>
          Messages that find their way when the internet doesn&apos;t.
        </div>
        <svg width="1200" height="630" viewBox="0 0 1200 630" style={{ position: "absolute", top: 0, left: 0 }}>
          <polyline points={DOTS.map((d) => d.join(",")).join(" ")} fill="none" stroke="#5cf2a8" strokeWidth="3" />
          {DOTS.map(([x, y], i) => (
            <circle key={x} cx={x} cy={y} r="16" fill={i === 4 ? "#5cf2a8" : "#0b0f0e"} stroke="#5cf2a8" strokeWidth="4" />
          ))}
        </svg>
      </div>
    ),
    size,
  );
}
