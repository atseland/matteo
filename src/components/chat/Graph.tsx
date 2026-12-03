"use client";

import { useContext, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { plottable, ticks } from "@/lib/plot";
import type { Figure, Pointer } from "@/lib/ui-types";
import { PointingContext } from "./pointing";

/** Curves are told apart by colour and by stroke (f solid, g dashed, h dotted); the colours are theme tokens. */
export const COLORS = ["var(--curve-1)", "var(--curve-2)", "var(--curve-3)"];
export const DASHES = [undefined, "9 5", "2.5 4"];
const PAD = { left: 34, right: 18, top: 22, bottom: 24 };
/** Half of the 44 px a finger needs to hit something. */
const HIT = 22;

/** A number as Norwegian text: decimal comma, real minus sign. */
const fmt = (v: number) => (Math.abs(v) < 1e-9 ? "0" : String(Number(v.toPrecision(4))).replace(".", ",").replace("-", "−"));

/** A point's name with its coordinates, unless the name already is the coordinates ("(0, 0)"). */
export function pointLabel(label: string, x: number, y: number): string {
  return /\(\s*[-−]?[\d.,]+\s*[,;]\s*[-−]?[\d.,]+\s*\)/.test(label) ? label : `${label} (${fmt(x)}, ${fmt(y)})`;
}

/** The drawing's size follows the space it has, so text stays readable on a phone; it is never taller than 320 px. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(560);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const w = Math.round(entry.contentRect.width);
      if (w > 0) setWidth(w);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

type Near = { label: string; x: number; y: number; px: number; py: number };

/** The drawing's coordinates, for what the board draws on top of a graph (src/components/board/). */
export type Plot = { W: number; H: number; sx: (x: number) => number; sy: (y: number) => number; top: number; bottom: number };

/**
 * A graph the tutor drew (vis_graf). The student can tap a marked point, or the curve, to ask about it. On the board,
 * `overlay` draws on top of it, `onPlotClick` gets a tap anywhere else in the plot, and the hint below is left out.
 */
export function Graph({
  figure,
  overlay,
  onPlotClick,
  hint = true,
}: {
  figure: Figure;
  overlay?: (plot: Plot) => ReactNode;
  onPlotClick?: (x: number, y: number) => void;
  hint?: boolean;
}) {
  const point = useContext(PointingContext);
  const [ref, W] = useWidth();
  const H = Math.round(Math.min(320, Math.max(240, W * 0.66)));
  const [hover, setHover] = useState<Near | null>(null);
  // The keyboard's crosshair on the board's graph: arrow keys move it, Enter points there.
  const [cross, setCross] = useState<{ x: number; y: number } | null>(null);
  const [x0, x1] = figure.x;
  const [y0, y1] = figure.y;
  const sx = (x: number) => PAD.left + ((x - x0) / (x1 - x0)) * (W - PAD.left - PAD.right);
  const sy = (y: number) => H - PAD.bottom - ((y - y0) / (y1 - y0)) * (H - PAD.top - PAD.bottom);
  const clampX = (x: number) => Math.min(Math.max(x, x0), x1);
  const clampY = (y: number) => Math.min(Math.max(y, y0), y1);
  // Axes through the origin when it is in view, otherwise along the edge.
  const axisX = sy(clampY(0));
  const axisY = sx(clampX(0));
  const origin = x0 <= 0 && x1 >= 0 && y0 <= 0 && y1 >= 0;
  const narrow = W < 420;
  const xTicks = ticks(x0, x1, narrow ? 5 : 8);
  const yTicks = ticks(y0, y1, narrow ? 5 : 6);

  const ask = (p: Pointer) => point?.(p);

  // A graph saved before ranges were checked can have one that can't be drawn: say so instead of drawing nothing.
  if (!plottable(figure.x) || !plottable(figure.y)) {
    return (
      <figure data-figur={figure.id} className="not-prose my-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 text-sm text-[var(--text-secondary)]">
        {figure.title && <figcaption className="mb-1 font-medium text-[var(--text-primary)]">{figure.title}</figcaption>}
        Grafen til {figure.curves.map((c) => `${c.label}(x) = ${c.expression}`).join(", ")} kan ikke tegnes for dette området.
      </figure>
    );
  }

  const keyboard = Boolean(onPlotClick);
  const round3 = (v: number) => Number(v.toPrecision(3));
  /** Arrow keys move the crosshair a 40th of the view (Shift: a 10th); Enter or Space points at it. */
  const onPlotKey = (event: KeyboardEvent<SVGSVGElement>) => {
    if (!onPlotClick || event.target !== event.currentTarget) return;
    const at = cross ?? { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onPlotClick(round3(at.x), round3(at.y));
      return;
    }
    const share = event.shiftKey ? 10 : 40;
    const dx = { ArrowLeft: -1, ArrowRight: 1 }[event.key] ?? 0;
    const dy = { ArrowDown: -1, ArrowUp: 1 }[event.key] ?? 0;
    if (!dx && !dy) return;
    event.preventDefault();
    setCross({ x: clampX(at.x + (dx * (x1 - x0)) / share), y: clampY(at.y + (dy * (y1 - y0)) / share) });
  };

  /** The sampled point on a curve closest to where the student is, if it is within a finger's reach. */
  const nearestOnCurve = (event: MouseEvent<SVGSVGElement>): Near | null => {
    const rect = event.currentTarget.getBoundingClientRect();
    const px = ((event.clientX - rect.left) * W) / rect.width;
    const py = ((event.clientY - rect.top) * H) / rect.height;
    let best: Near | null = null;
    let bestDistance = HIT;
    for (const c of figure.curves)
      for (const seg of c.segments)
        for (const [x, y] of seg) {
          if (y < y0 || y > y1) continue;
          const d = Math.hypot(sx(x) - px, sy(y) - py);
          if (d < bestDistance) {
            bestDistance = d;
            best = { label: `kurven ${c.label}`, x: Number(x.toPrecision(3)), y: Number(y.toPrecision(3)), px: sx(x), py: sy(y) };
          }
        }
    return best;
  };

  const onCurveClick = (event: MouseEvent<SVGSVGElement>) => {
    const near = nearestOnCurve(event);
    if (near) return ask({ kind: "pointer", target: "point", figure: figure.id, label: near.label, x: near.x, y: near.y });
    if (!onPlotClick) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const px = ((event.clientX - rect.left) * W) / rect.width;
    const py = ((event.clientY - rect.top) * H) / rect.height;
    if (px < PAD.left || px > W - PAD.right || py < PAD.top || py > H - PAD.bottom) return;
    const x = x0 + ((px - PAD.left) / (W - PAD.left - PAD.right)) * (x1 - x0);
    const y = y0 + ((H - PAD.bottom - py) / (H - PAD.top - PAD.bottom)) * (y1 - y0);
    onPlotClick(Number(x.toPrecision(3)), Number(y.toPrecision(3)));
  };

  return (
    <figure ref={ref} data-figur={figure.id} className="not-prose my-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
      {figure.title && <figcaption className="mb-1 text-sm font-medium text-[var(--text-primary)]">{figure.title}</figcaption>}
      <svg
        // No width/height: a fixed size would make the figure as wide as the last measurement and never let it shrink.
        viewBox={`0 0 ${W} ${H}`}
        className={`block h-auto w-full${point && hover ? " cursor-pointer" : ""}`}
        // With points to press it is a group of buttons; an img would hide them from screen readers.
        role={keyboard || (point && figure.points.length > 0) ? "group" : "img"}
        aria-label={`Graf: ${figure.curves.map((c) => `${c.label}(x) = ${c.expression}`).join(", ")}${
          keyboard ? ". Flytt siktet med piltastene, og trykk Enter for å peke der." : ""
        }`}
        tabIndex={keyboard ? 0 : undefined}
        onKeyDown={keyboard ? onPlotKey : undefined}
        onFocus={(e) => {
          if (!keyboard || e.target !== e.currentTarget) return;
          // Only for the keyboard: a tap focuses the drawing too, and points where it lands.
          let visible = true;
          try {
            visible = e.currentTarget.matches(":focus-visible");
          } catch {}
          if (visible) setCross((c) => c ?? { x: (x0 + x1) / 2, y: (y0 + y1) / 2 });
        }}
        onBlur={(e) => e.target === e.currentTarget && setCross(null)}
        onClick={point || onPlotClick ? onCurveClick : undefined}
        onMouseMove={point ? (e) => setHover(nearestOnCurve(e)) : undefined}
        onMouseLeave={() => setHover(null)}
      >
        <defs>
          <clipPath id={`plot-${figure.id}`}>
            <rect x={PAD.left} y={PAD.top} width={W - PAD.left - PAD.right} height={H - PAD.top - PAD.bottom} />
          </clipPath>
        </defs>
        <g className="text-[var(--text-tertiary)]" stroke="currentColor" strokeWidth={0.5} opacity={0.35}>
          {xTicks.map((t) => <line key={`gx${t}`} x1={sx(t)} x2={sx(t)} y1={PAD.top} y2={H - PAD.bottom} />)}
          {yTicks.map((t) => <line key={`gy${t}`} y1={sy(t)} y2={sy(t)} x1={PAD.left} x2={W - PAD.right} />)}
        </g>
        <g className="text-[var(--text-secondary)]" stroke="currentColor" strokeWidth={1.2}>
          <line x1={PAD.left} x2={W - PAD.right} y1={axisX} y2={axisX} />
          <line y1={PAD.top} y2={H - PAD.bottom} x1={axisY} x2={axisY} />
        </g>
        <g className="fill-[var(--text-secondary)]" fontSize={12}>
          {xTicks
            // At the origin a single 0 sits below and left of it, off both axes and the curve.
            .filter((t) => !(origin && Math.abs(t) < 1e-9))
            .map((t) => <text key={`tx${t}`} x={sx(t)} y={Math.min(axisX + 15, H - 5)} textAnchor="middle">{fmt(t)}</text>)}
          {yTicks
            .filter((t) => Math.abs(t) > 1e-9)
            .map((t) => <text key={`ty${t}`} x={Math.max(axisY - 5, PAD.left - 4)} y={sy(t) + 4} textAnchor="end">{fmt(t)}</text>)}
          {origin && <text x={axisY - 5} y={Math.min(axisX + 15, H - 5)} textAnchor="end">0</text>}
        </g>
        <g className="fill-[var(--text-primary)]" fontSize={14} fontStyle="italic" fontFamily="KaTeX_Math, 'Times New Roman', serif">
          <text x={W - PAD.right + 4} y={axisX + 4} textAnchor="start">x</text>
          <text x={axisY + 7} y={PAD.top - 8} textAnchor="start">y</text>
        </g>
        <g clipPath={`url(#plot-${figure.id})`}>
          {figure.lines.map((l, i) =>
            l.axis === "x" ? (
              <line key={`l${i}`} x1={sx(l.value)} x2={sx(l.value)} y1={PAD.top} y2={H - PAD.bottom} stroke="var(--guide)" strokeDasharray="6 5" strokeWidth={1.3} />
            ) : (
              <line key={`l${i}`} y1={sy(l.value)} y2={sy(l.value)} x1={PAD.left} x2={W - PAD.right} stroke="var(--guide)" strokeDasharray="6 5" strokeWidth={1.3} />
            )
          )}
          {figure.curves.map((c, i) =>
            c.segments.map((seg, j) => (
              <polyline
                key={`c${i}-${j}`}
                points={seg.map(([x, y]) => `${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join(" ")}
                fill="none"
                stroke={COLORS[i % COLORS.length]}
                strokeDasharray={DASHES[i % DASHES.length]}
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
            <text
              key={`n${i}`}
              x={Math.min(sx(last[0]) + 6, W - PAD.right - 14)}
              y={Math.min(Math.max(sy(last[1]) - 8, PAD.top + 12), H - PAD.bottom - 4)}
              fontSize={15}
              fontStyle="italic"
              fontWeight={600}
              fontFamily="KaTeX_Math, 'Times New Roman', serif"
              fill={COLORS[i % COLORS.length]}
              stroke="var(--surface)"
              strokeWidth={3}
              paintOrder="stroke"
            >
              {c.label}
            </text>
          );
        })}
        {figure.lines.map((l, i) =>
          l.label ? (
            <text key={`ln${i}`} x={l.axis === "x" ? sx(l.value) + 4 : W - PAD.right - 4} y={l.axis === "x" ? PAD.top + 12 : sy(l.value) - 5} textAnchor={l.axis === "x" ? "start" : "end"} fontSize={12} fill="var(--text-secondary)">
              {l.label}
            </text>
          ) : null
        )}
        {overlay?.({ W, H, sx, sy, top: PAD.top, bottom: H - PAD.bottom })}
        {cross && (
          <g pointerEvents="none" data-sikte="">
            <path
              d={`M${sx(cross.x)} ${PAD.top}V${H - PAD.bottom}M${PAD.left} ${sy(cross.y)}H${W - PAD.right}`}
              stroke="var(--focus)"
              strokeWidth={1.5}
              strokeDasharray="4 3"
            />
            <circle cx={sx(cross.x)} cy={sy(cross.y)} r={9} fill="none" stroke="var(--focus)" strokeWidth={3} />
          </g>
        )}
        {hover && (
          <g pointerEvents="none">
            <circle cx={hover.px} cy={hover.py} r={5} fill="none" stroke="var(--text-primary)" strokeWidth={1.5} />
            <text x={hover.px + 8} y={hover.py - 8} fontSize={12} className="fill-[var(--text-primary)]" stroke="var(--surface)" strokeWidth={3} paintOrder="stroke">
              ({fmt(hover.x)}, {fmt(hover.y)})
            </text>
          </g>
        )}
        {figure.points.map((p) => {
          const inside = p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;
          if (!inside) return null;
          const name = pointLabel(p.label, p.x, p.y);
          const pick = () => ask({ kind: "pointer", target: "point", figure: figure.id, label: p.label, x: p.x, y: p.y });
          // The label goes left of the point when it would run off the right edge.
          const leftSide = sx(p.x) + 8 + name.length * 6.6 > W;
          return (
            <g
              key={`p${p.label}`}
              data-punkt={`${figure.id}:${p.label}`}
              className={point ? "graf-punkt cursor-pointer" : undefined}
              {...(point
                ? {
                    role: "button",
                    tabIndex: 0,
                    "aria-label": `Spør om ${name}`,
                    onClick: (e: MouseEvent) => {
                      e.stopPropagation();
                      pick();
                    },
                    onKeyDown: (e: KeyboardEvent) => {
                      if (e.key !== "Enter" && e.key !== " ") return;
                      e.preventDefault();
                      pick();
                    },
                  }
                : {})}
            >
              {/* A 44 px target for a finger, and a ring that shows keyboard focus. */}
              <circle cx={sx(p.x)} cy={sy(p.y)} r={HIT} fill="transparent" />
              <circle className="graf-fokus" cx={sx(p.x)} cy={sy(p.y)} r={10} fill="none" strokeWidth={2} />
              {p.open ? (
                <circle cx={sx(p.x)} cy={sy(p.y)} r={5} fill="var(--surface)" stroke={COLORS[0]} strokeWidth={2.2} />
              ) : (
                <circle cx={sx(p.x)} cy={sy(p.y)} r={5} className="fill-[var(--text-primary)]" stroke="var(--surface)" strokeWidth={2} />
              )}
              <text
                x={leftSide ? sx(p.x) - 8 : sx(p.x) + 8}
                y={sy(p.y) - 9}
                textAnchor={leftSide ? "end" : "start"}
                fontSize={12}
                className="fill-[var(--text-primary)]"
                stroke="var(--surface)"
                strokeWidth={3}
                paintOrder="stroke"
              >
                {name}
              </text>
            </g>
          );
        })}
      </svg>
      {keyboard && (
        <p className="sr-only" aria-live="polite">
          {cross ? `Siktet står ved x ≈ ${fmt(round3(cross.x))}, y ≈ ${fmt(round3(cross.y))}.` : ""}
        </p>
      )}
      {hint && point && figure.curves.length > 0 && (
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          Trykk på {figure.points.length > 0 ? "et punkt eller kurven" : "kurven"} for å spørre om det.
        </p>
      )}
    </figure>
  );
}
