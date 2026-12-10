"use client";

import { useId } from "react";
import type { CampaignStatus } from "@/lib/campaign";

/** Small deterministic PRNG (mulberry32) so the same campaign id always draws the same mountain. */
function rng(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const W = 400;
const H = 200;
const pts = (p: [number, number][]) => p.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");

/** A ridge line across the whole width: `n` segments around `base`, each up to `amp` higher. */
function ridge(r: () => number, base: number, amp: number, n: number): [number, number][] {
  const out: [number, number][] = [[0, H]];
  for (let i = 0; i <= n; i++) out.push([(i / n) * W, base - r() * amp]);
  out.push([W, H]);
  return out;
}

/**
 * Generated cover art for a campaign: sky, sun, two background ridges and a main peak with a snow
 * cap and a summit flag. Decorative only, seeded by the campaign id, no external images.
 */
export function MountainArt({ seed, className, anchorTop = false }: { seed: string; className?: string; /** Wide banner: crops to the upper band so the summit stays in view. */ anchorTop?: boolean }) {
  const uid = useId().replace(/:/g, "");
  const r = rng(`summitpay:${seed}`);
  const hue = 212 + Math.round(r() * 22);
  const sun: [number, number, number] = [80 + r() * 240, 36 + r() * 30, 13 + r() * 9];
  const far = ridge(r, 112, 46, 9);
  const mid = ridge(r, 140, 40, 6);

  // Main peak: straight flanks near the top so the snow cap sits exactly on them.
  const px = 120 + r() * 160;
  const py = 34 + r() * 30;
  const lx = px - (150 + r() * 70);
  const rx = px + (150 + r() * 70);
  const foot = H - 8;
  const flank = (fromX: number, steps: number, dir: -1 | 1): [number, number][] => {
    const out: [number, number][] = [];
    for (let i = 1; i <= steps; i++) {
      const t = i / (steps + 1);
      const x = px + (fromX - px) * t;
      const y = py + (foot - py) * t;
      const jitter = t > 0.3 ? (r() - 0.5) * 22 : 0;
      out.push([x + dir * Math.abs(jitter) * 0.3, y + jitter]);
    }
    return out;
  };
  const left = flank(lx, 5, -1).reverse();
  const right = flank(rx, 5, 1);
  const peak: [number, number][] = [[lx, H], [lx, foot], ...left, [px, py], ...right, [rx, foot], [rx, H]];
  const cap = 0.22;
  const capL: [number, number] = [px + (lx - px) * cap, py + (foot - py) * cap];
  const capR: [number, number] = [px + (rx - px) * cap, py + (foot - py) * cap];
  const zig: [number, number][] = [];
  for (let i = 1; i < 6; i++) {
    const t = i / 6;
    zig.push([capR[0] + (capL[0] - capR[0]) * t, capR[1] + (i % 2 ? -7 - r() * 6 : 2)]);
  }
  const snow: [number, number][] = [[px, py], capR, ...zig, capL];
  const shade: [number, number][] = [[px, py], [px + (rx - px) * 0.55, py + (foot - py) * 0.55], [px + 6, foot], [px + 10, py + (foot - py) * 0.45]];

  return (
    <svg className={className} viewBox={anchorTop ? `0 12 ${W} 100` : `0 0 ${W} ${H}`} preserveAspectRatio={anchorTop ? "xMidYMin slice" : "xMidYMid slice"} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`${uid}-sky`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={`hsl(${hue} 62% 13%)`} />
          <stop offset="1" stopColor={`hsl(${hue} 55% 30%)`} />
        </linearGradient>
        <radialGradient id={`${uid}-glow`}>
          <stop offset="0" stopColor="#ffd166" stopOpacity="0.35" />
          <stop offset="1" stopColor="#ffd166" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width={W} height={H} fill={`url(#${uid}-sky)`} />
      <circle cx={sun[0]} cy={sun[1]} r={sun[2] * 3.2} fill={`url(#${uid}-glow)`} />
      <circle cx={sun[0]} cy={sun[1]} r={sun[2]} fill="#ffd166" />
      <polygon points={pts(far)} fill={`hsl(${hue} 45% 34%)`} opacity="0.55" />
      <polygon points={pts(mid)} fill={`hsl(${hue} 48% 17%)`} />
      <polygon points={pts(peak)} fill={`hsl(${hue} 52% 24%)`} />
      <polygon points={pts(shade)} fill="#0a1a3c" opacity="0.75" />
      <polygon points={pts(snow)} fill="#eef4ff" />
      <line x1={px} y1={py} x2={px} y2={py - 18} stroke="#f4f7fb" strokeWidth="2" strokeLinecap="round" />
      <path d={`M${px + 1} ${py - 18} l12 4 l-12 4 z`} fill="#3ddc97" />
      <rect x="0" y={H - 4} width={W} height="4" fill="#3ddc97" opacity="0.85" />
    </svg>
  );
}

// ------------------------------------------------------------------ altitude progress

// The climbing route, from Base Camp (bottom left) to the Summit (top right), in a 600 x 200 box.
const ROUTE: [number, number][] = [
  [24, 182], [92, 168], [150, 172], [206, 146], [262, 150], [318, 118], [368, 122], [420, 88], [462, 92], [506, 58], [540, 50], [576, 18],
];
const SEG = ROUTE.slice(1).map((p, i) => Math.hypot(p[0] - ROUTE[i][0], p[1] - ROUTE[i][1]));
const TOTAL = SEG.reduce((a, b) => a + b, 0);

/** The route up to `f` (0..1) of its length, and the point it ends at. */
function along(f: number): { path: [number, number][]; at: [number, number] } {
  let left = Math.max(0, Math.min(1, f)) * TOTAL;
  const path: [number, number][] = [ROUTE[0]];
  for (let i = 0; i < SEG.length; i++) {
    const [a, b] = [ROUTE[i], ROUTE[i + 1]];
    if (left >= SEG[i]) {
      path.push(b);
      left -= SEG[i];
      continue;
    }
    const t = SEG[i] ? left / SEG[i] : 0;
    const p: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    path.push(p);
    return { path, at: p };
  }
  return { path, at: ROUTE[ROUTE.length - 1] };
}

const MASSIF = `0,200 ${pts(ROUTE.map(([x, y]) => [x, y - 6]))} 600,70 600,200`;
const CAMPS = [0.25, 0.5, 0.75].map((f) => ({ f, at: along(f).at }));

/**
 * Progress drawn as a climb: the goal is the summit. Exact amounts and the percentage are always
 * printed as text next to it, and the whole block is exposed as a progressbar to assistive tech.
 */
export function Altitude({
  pledged,
  goal,
  status,
  pct,
  amount,
  size = "sm",
}: {
  pledged: bigint;
  goal: bigint;
  status: CampaignStatus | null;
  /** Percent of the goal pledged, as computed by the page (may exceed 100). */
  pct: number;
  /** Formats a token amount with its symbol. */
  amount: (v: bigint) => string;
  size?: "sm" | "lg";
}) {
  const reached = goal > 0n && pledged >= goal;
  const tone = status === "failed" ? "bad" : reached ? "good" : "climb";
  const { path, at } = along(pct / 100);
  const pctText = `${pct.toFixed(pct < 10 ? 1 : 0)}%`;
  return (
    <div
      className={`altitude ${size} ${tone}`}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.min(Math.round(pct), 100)}
      aria-valuetext={`${amount(pledged)} pledged of a ${amount(goal)} goal, ${pctText}`}
    >
      <div className="altitude-head">
        <span className="altitude-pledged num">{amount(pledged)}</span>
        <span className="altitude-pct num">{pctText}</span>
      </div>
      <svg className="altitude-svg" viewBox="0 0 600 200" aria-hidden="true" focusable="false">
        <polygon points={MASSIF} className="altitude-massif" />
        {[0.25, 0.5, 0.75].map((f) => (
          <line key={f} x1="0" x2="600" y1={182 - f * 164} y2={182 - f * 164} className="altitude-grid" />
        ))}
        <polyline points={pts(ROUTE)} className="altitude-route" vectorEffect="non-scaling-stroke" />
        {path.length > 1 && <polyline points={pts(path)} className="altitude-done" vectorEffect="non-scaling-stroke" />}
        {CAMPS.map((c) => (
          <circle key={c.f} cx={c.at[0]} cy={c.at[1]} r="3.5" className={pct / 100 >= c.f ? "altitude-camp passed" : "altitude-camp"} />
        ))}
        <line x1="576" y1="18" x2="576" y2="2" className="altitude-pole" vectorEffect="non-scaling-stroke" />
        <path d="M577 2 l14 4 l-14 4 z" className="altitude-flag" />
        <circle cx={at[0]} cy={at[1]} r="7" className="altitude-me" />
      </svg>
      <div className="altitude-foot">
        <span>
          <span className="altitude-label">Base Camp</span> <span className="num">{amount(0n)}</span>
        </span>
        <span>
          <span className="altitude-label">Summit · goal</span> <span className="num">{amount(goal)}</span>
        </span>
      </div>
    </div>
  );
}
