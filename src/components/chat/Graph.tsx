"use client";

import { useContext } from "react";
import type { Figure } from "@/lib/ui-types";
import { PointingContext } from "./pointing";

const W = 560;
const H = 360;
const PAD = { left: 40, right: 16, top: 16, bottom: 28 };
const COLORS = ["#2563eb", "#9333ea", "#059669"];

/** About five round tick values across a range: 1, 2 or 5 times a power of ten apart. */
export function ticks(lo: number, hi: number, count = 6): number[] {
  const raw = (hi - lo) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Number(v.toPrecision(10)));
  return out;
}

const fmt = (v: number) => (Math.abs(v) < 1e-9 ? "0" : String(Number(v.toPrecision(4))).replace(".", ","));

/** A graph the tutor drew (vis_graf). The student can tap a marked point to ask about it. */
export function Graph({ figure }: { figure: Figure }) {
  const point = useContext(PointingContext);
  const [x0, x1] = figure.x;
  const [y0, y1] = figure.y;
  const sx = (x: number) => PAD.left + ((x - x0) / (x1 - x0)) * (W - PAD.left - PAD.right);
  const sy = (y: number) => H - PAD.bottom - ((y - y0) / (y1 - y0)) * (H - PAD.top - PAD.bottom);
  const clampX = (x: number) => Math.min(Math.max(x, x0), x1);
  const clampY = (y: number) => Math.min(Math.max(y, y0), y1);
  // Axes through the origin when it is in view, otherwise along the edge.
  const axisX = sy(clampY(0));
  const axisY = sx(clampX(0));

  return (
    <figure data-figur={figure.id} className="not-prose my-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
      {figure.title && <figcaption className="mb-1 text-sm font-medium text-[var(--text-primary)]">{figure.title}</figcaption>}
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`Graf: ${figure.curves.map((c) => `${c.label}(x) = ${c.expression}`).join(", ")}`}>
        <defs>
          <clipPath id={`plot-${figure.id}`}>
            <rect x={PAD.left} y={PAD.top} width={W - PAD.left - PAD.right} height={H - PAD.top - PAD.bottom} />
          </clipPath>
        </defs>
        <g className="text-[var(--text-tertiary)]" stroke="currentColor" strokeWidth={0.5} opacity={0.35}>
          {ticks(x0, x1).map((t) => <line key={`gx${t}`} x1={sx(t)} x2={sx(t)} y1={PAD.top} y2={H - PAD.bottom} />)}
          {ticks(y0, y1).map((t) => <line key={`gy${t}`} y1={sy(t)} y2={sy(t)} x1={PAD.left} x2={W - PAD.right} />)}
        </g>
        <g className="text-[var(--text-secondary)]" stroke="currentColor" strokeWidth={1.2}>
          <line x1={PAD.left} x2={W - PAD.right} y1={axisX} y2={axisX} />
          <line y1={PAD.top} y2={H - PAD.bottom} x1={axisY} x2={axisY} />
        </g>
        <g className="fill-[var(--text-tertiary)]" fontSize={13}>
          {ticks(x0, x1).map((t) => <text key={`tx${t}`} x={sx(t)} y={Math.min(axisX + 14, H - 6)} textAnchor="middle">{fmt(t)}</text>)}
          {ticks(y0, y1)
            .filter((t) => Math.abs(t) > 1e-9)
            .map((t) => <text key={`ty${t}`} x={Math.max(axisY - 5, PAD.left - 4)} y={sy(t) + 4} textAnchor="end">{fmt(t)}</text>)}
        </g>
        <g clipPath={`url(#plot-${figure.id})`}>
          {figure.lines.map((l, i) =>
            l.axis === "x" ? (
              <line key={`l${i}`} x1={sx(l.value)} x2={sx(l.value)} y1={PAD.top} y2={H - PAD.bottom} stroke="#6b7280" strokeDasharray="6 5" strokeWidth={1.3} />
            ) : (
              <line key={`l${i}`} y1={sy(l.value)} y2={sy(l.value)} x1={PAD.left} x2={W - PAD.right} stroke="#6b7280" strokeDasharray="6 5" strokeWidth={1.3} />
            )
          )}
          {figure.curves.map((c, i) =>
            c.segments.map((seg, j) => (
              <polyline
                key={`c${i}-${j}`}
                points={seg.map(([x, y]) => `${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join(" ")}
                fill="none"
                stroke={COLORS[i % COLORS.length]}
                strokeWidth={2.4}
                strokeLinejoin="round"
              />
            ))
          )}
        </g>
        {figure.curves.map((c, i) => {
          // On the longest piece, a little before its end: the end is often at an asymptote, off the view.
          const longest = [...c.segments].sort((a, b) => b.length - a.length)[0];
          const last = longest?.[Math.floor((longest.length - 1) * 0.8)];
          if (!last) return null;
          return (
            <text key={`n${i}`} x={Math.min(sx(last[0]) + 4, W - PAD.right - 10)} y={Math.min(Math.max(sy(last[1]) - 6, PAD.top + 10), H - PAD.bottom - 4)} fontSize={13} fontStyle="italic" fill={COLORS[i % COLORS.length]}>
              {c.label}
            </text>
          );
        })}
        {figure.lines.map((l, i) =>
          l.label ? (
            <text key={`ln${i}`} x={l.axis === "x" ? sx(l.value) + 4 : W - PAD.right - 4} y={l.axis === "x" ? PAD.top + 12 : sy(l.value) - 5} textAnchor={l.axis === "x" ? "start" : "end"} fontSize={11} fill="#6b7280">
              {l.label}
            </text>
          ) : null
        )}
        {figure.points.map((p) => {
          const inside = p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;
          if (!inside) return null;
          const ask = point
            ? () => point({ kind: "pointer", target: "point", figure: figure.id, label: p.label, x: p.x, y: p.y })
            : undefined;
          return (
            <g
              key={`p${p.label}`}
              data-punkt={`${figure.id}:${p.label}`}
              onClick={ask}
              className={ask ? "cursor-pointer" : undefined}
              role={ask ? "button" : undefined}
              aria-label={ask ? `Pek på ${p.label} (${fmt(p.x)}, ${fmt(p.y)})` : undefined}
            >
              <circle cx={sx(p.x)} cy={sy(p.y)} r={12} fill="transparent" />
              {p.open ? (
                <circle cx={sx(p.x)} cy={sy(p.y)} r={5} fill="var(--surface)" stroke={COLORS[0]} strokeWidth={2.2} />
              ) : (
                <circle cx={sx(p.x)} cy={sy(p.y)} r={5} className="fill-[var(--text-primary)]" stroke="var(--surface)" strokeWidth={2} />
              )}
              <text x={sx(p.x) + 8} y={sy(p.y) - 8} fontSize={12} className="fill-[var(--text-primary)]">
                {p.label} ({fmt(p.x)}, {fmt(p.y)})
              </text>
            </g>
          );
        })}
      </svg>
      {point && figure.points.length > 0 && (
        <p className="mt-1 text-[11px] text-[var(--text-tertiary)]">Trykk på et punkt for å spørre om det.</p>
      )}
    </figure>
  );
}
