"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { atX, curveName, describePoint, fmtNumber, holeCurves, holeName, isPointAt, markedPoint, prettyExpression, sharedHoleCurve, valueTable } from "@/lib/graph-data";
import { ticks } from "@/lib/plot";
import type { Figure, Pointer } from "@/lib/ui-types";

/** Curves are told apart by colour and by stroke (f solid, g dashed, h dotted); the colours are theme tokens. */
export const COLORS = ["var(--curve-1)", "var(--curve-2)", "var(--curve-3)"];
export const DASHES = [undefined, "9 5", "2.5 4"];
const PAD = { left: 34, right: 18, top: 22, bottom: 24 };
/** Half of the 44 px a finger needs to hit something. */
const HIT = 22;
/** In rem, so it grows with the student's text size. */
const POPOVER_WIDTH = "13rem";

export const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

type Near = { curve: string; x: number; y: number; px: number; py: number };

/** The drawing's coordinates, for what the board draws on top of a graph (src/components/board/). */
export type Plot = { W: number; H: number; sx: (x: number) => number; sy: (y: number) => number; top: number; bottom: number };

/** What the little window by a tapped spot says, and what asking about it sends. */
type Spot = { pointer: Pointer; x: number; y: number; title: string; detail: string; action: string };

const round3 = (v: number) => Number(v.toPrecision(3));

/**
 * The drawing of a graph. In an answer, tapping a marked point or the curve opens a small window that asks about it,
 * and the keyboard moves a sight along the curve (the points are also buttons under the graph). On the board
 * (`board`), a tap points at once, anywhere in the plot, and the keyboard moves the sight freely.
 */
export function GraphDrawing({
  figure,
  width: W,
  board,
  point,
  pointed,
  overlay,
  onPlotClick,
}: {
  figure: Figure;
  width: number;
  board: boolean;
  point: ((pointer: Pointer) => void) | null;
  /** What the student points at now; the spot gets the full ring. */
  pointed: Pointer | null;
  overlay?: (plot: Plot) => ReactNode;
  onPlotClick?: (x: number, y: number) => void;
}) {
  const H = Math.round(Math.min(320, Math.max(240, W * 0.66)));
  const svg = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<Near | null>(null);
  // The keyboard's sight on the board's graph: arrow keys move it, Enter points there.
  const [cross, setCross] = useState<{ x: number; y: number } | null>(null);
  // The keyboard's sight on an answer's graph: it follows a curve, sample by sample.
  const [along, setAlong] = useState<{ curve: number; at: number } | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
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

  const free = board && Boolean(onPlotClick);
  const follows = !board && Boolean(point);
  const samples = figure.curves.map((c) => c.segments.flat().filter(([, y]) => y >= y0 && y <= y1));
  const onCurve = along && samples[along.curve]?.[along.at];

  /** The nearest of the holes within `dx` of x (and `dy` of y) that `fits`, by its place in the points. */
  const holeNear = (x: number, y: number, dx: number, dy = Infinity, fits: (p: Figure["points"][number]) => boolean = () => true) => {
    let best: number | null = null;
    let bestDistance = Infinity;
    figure.points.forEach((p, i) => {
      const [offX, offY] = [Math.abs(p.x - x), Math.abs(p.y - y)];
      if (!p.open || !fits(p) || offX > dx * (1 + 1e-6) || offY > dy * (1 + 1e-6)) return;
      const distance = Math.hypot(offX / (x1 - x0), offY / (y1 - y0));
      if (distance < bestDistance) [best, bestDistance] = [i, distance];
    });
    return best as number | null;
  };
  /**
   * What a place on a curve is to the curve's holes. `atHole`: at a hole's x (the samples nearest it are a step and a
   * half away at most), where no height is told. `hole`: on the hole itself.
   */
  const onCurveAt = (curve: number, x: number, y: number) => {
    const step = (x1 - x0) / 240;
    const own = (p: Figure["points"][number]) => holeCurves(figure, p).includes(curve);
    return { atHole: holeNear(x, y, step * 1.5, Infinity, own) !== null, hole: holeNear(x, y, step * 1.5, (y1 - y0) / 10, own) };
  };
  /** The same for the board's free sight, which moves a 40th of the view: within half a move of a hole. */
  const freeAt = (x: number, y: number) => ({
    atHole: holeNear(x, y, (x1 - x0) / 80) !== null,
    hole: holeNear(x, y, (x1 - x0) / 80, (y1 - y0) / 80),
  });
  const holeLabel = (index: number) => holeName(figure.points[index].x, "hull", sharedHoleCurve(figure, index));

  const curveSpot = (curve: string, x: number, y: number): Spot => {
    const { atHole, hole } = onCurveAt(figure.curves.findIndex((c) => c.label === curve), x, y);
    if (hole !== null) return pointSpot(hole);
    return {
      pointer: { kind: "pointer", target: "point", figure: figure.id, label: `kurven ${curve}`, x: round3(x), y: round3(y) },
      x,
      y,
      title: `Kurven ${curve}`,
      detail: `ved x ≈ ${fmtNumber(round3(x))}${atHole ? "" : `, y ≈ ${fmtNumber(round3(y))}`}`,
      action: "Spør om dette stedet",
    };
  };
  const pointSpot = (index: number): Spot => {
    const p = figure.points[index];
    const marked = markedPoint(figure, index);
    const hole = valueTable(figure).rows.some((r) => r.x === p.x && r.cells.some((c) => c.kind === "hole"));
    return {
      pointer: { kind: "pointer", target: "point", figure: figure.id, ...marked },
      x: p.x,
      y: p.y,
      title: capitalized(describePoint(p.label, p.x, p.y, p.open === true, marked.curve)),
      detail: p.open ? `Åpen sirkel: ${hole ? "ikke definert her" : "punktet er ikke med"}` : "Markert punkt på grafen",
      action: p.open ? "Spør om hullet" : "Spør om punktet",
    };
  };

  const close = (refocus: boolean) => {
    setSpot(null);
    if (refocus) svg.current?.focus();
  };

  /** Arrow keys on the board move the sight a 40th of the view (Shift: a 10th); Enter or Space points at it. */
  const onFreeKey = (event: KeyboardEvent<SVGSVGElement>) => {
    const at = cross ?? { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const { hole } = freeAt(at.x, at.y);
      if (hole !== null && point) point({ kind: "pointer", target: "point", figure: figure.id, ...markedPoint(figure, hole) });
      else onPlotClick?.(round3(at.x), round3(at.y));
      return;
    }
    const share = event.shiftKey ? 10 : 40;
    const dx = { ArrowLeft: -1, ArrowRight: 1 }[event.key] ?? 0;
    const dy = { ArrowDown: -1, ArrowUp: 1 }[event.key] ?? 0;
    if (!dx && !dy) return;
    event.preventDefault();
    setCross({ x: clampX(at.x + (dx * (x1 - x0)) / share), y: clampY(at.y + (dy * (y1 - y0)) / share) });
  };

  const middle = (curve: number) => ({ curve, at: Math.floor((samples[curve]?.length ?? 0) / 2) });
  const firstCurve = Math.max(0, samples.findIndex((s) => s.length > 0));

  /** Left and right move along the curve (Shift: further), up and down change curve; Enter or Space opens the spot. */
  const onFollowKey = (event: KeyboardEvent<SVGSVGElement>) => {
    const now = along ?? middle(firstCurve);
    const own = samples[now.curve] ?? [];
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const sample = own[now.at];
      if (sample) setSpot(curveSpot(figure.curves[now.curve].label, sample[0], sample[1]));
      return;
    }
    const jump = Math.max(1, Math.round(own.length / (event.shiftKey ? 10 : 40)));
    const to = (at: number) => setAlong({ curve: now.curve, at: Math.min(Math.max(at, 0), own.length - 1) });
    if (event.key === "ArrowLeft") to(now.at - jump);
    else if (event.key === "ArrowRight") to(now.at + jump);
    else if (event.key === "Home") to(0);
    else if (event.key === "End") to(own.length - 1);
    else if ((event.key === "ArrowUp" || event.key === "ArrowDown") && figure.curves.length > 1) {
      const step = event.key === "ArrowDown" ? 1 : figure.curves.length - 1;
      const curve = (now.curve + step) % figure.curves.length;
      const x = own[now.at]?.[0] ?? (x0 + x1) / 2;
      const other = samples[curve] ?? [];
      const at = other.reduce((best, s, i) => (Math.abs(s[0] - x) < Math.abs(other[best][0] - x) ? i : best), 0);
      setAlong({ curve, at });
    } else return;
    event.preventDefault();
  };

  const onKey = (event: KeyboardEvent<SVGSVGElement>) => {
    if (event.target !== event.currentTarget) return;
    if (free) onFreeKey(event);
    else if (follows) onFollowKey(event);
  };

  const toDrawing = (event: MouseEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return [((event.clientX - rect.left) * W) / rect.width, ((event.clientY - rect.top) * H) / rect.height] as const;
  };

  /** The sampled point on a curve closest to where the student is, if it is within a finger's reach. */
  const nearestOnCurve = (event: MouseEvent<SVGSVGElement>): Near | null => {
    const [px, py] = toDrawing(event);
    let best: Near | null = null;
    let bestDistance = HIT;
    figure.curves.forEach((c, i) => {
      for (const [x, y] of samples[i]) {
        const d = Math.hypot(sx(x) - px, sy(y) - py);
        if (d < bestDistance) {
          bestDistance = d;
          best = { curve: c.label, x, y, px: sx(x), py: sy(y) };
        }
      }
    });
    return best;
  };

  /** Whether a curve climbs where it passes (x, y), going right. */
  const rises = (x: number, y: number) =>
    samples.some((own) => {
      const next = own.findIndex((s) => s[0] > x);
      return next > 0 && Math.abs(sy(own[next][1]) - sy(y)) < HIT && own[next][1] > own[next - 1][1];
    });

  const overPoint = (event: MouseEvent<SVGSVGElement>) => {
    const [px, py] = toDrawing(event);
    return figure.points.some((p) => Math.hypot(sx(p.x) - px, sy(p.y) - py) < HIT);
  };

  const onClick = (event: MouseEvent<SVGSVGElement>) => {
    const near = point ? nearestOnCurve(event) : null;
    if (near) {
      const spotThere = curveSpot(near.curve, near.x, near.y);
      return board ? point?.(spotThere.pointer) : setSpot(spotThere);
    }
    setSpot(null);
    if (!onPlotClick) return;
    const [px, py] = toDrawing(event);
    if (px < PAD.left || px > W - PAD.right || py < PAD.top || py > H - PAD.bottom) return;
    const x = x0 + ((px - PAD.left) / (W - PAD.left - PAD.right)) * (x1 - x0);
    const y = y0 + ((H - PAD.bottom - py) / (H - PAD.top - PAD.bottom)) * (y1 - y0);
    onPlotClick(round3(x), round3(y));
  };

  // The full ring: on the spot with the open window, otherwise on what the student points at.
  const marked = spot?.pointer ?? (!board && pointed && "figure" in pointed && pointed.figure === figure.id ? pointed : null);
  const isMarkedPoint = (index: number) => marked?.target === "point" && isPointAt(figure, index, marked);
  const markedSpot = marked?.target === "point" && !figure.points.some((_, i) => isMarkedPoint(i)) ? marked : null;

  const name = figure.curves.map((c) => `${curveName(c.label)} = ${prettyExpression(c.expression)}`).join(", ");
  const help = free
    ? ". Flytt siktet med piltastene, og trykk Enter for å peke der."
    : follows
      ? ". Flytt siktet langs kurven med piltastene, og trykk Enter for å spørre om stedet. Punktene står også som knapper under grafen."
      : "";
  const focusable = free || follows;
  const sight = free ? cross : onCurve ? { x: onCurve[0], y: onCurve[1] } : null;

  /** Where the keyboard's sight is, in words. At a hole's x no height is told, and on the hole it is named. */
  const sightWords = () => {
    if (!sight) return "";
    const curve = onCurve && along ? along.curve : null;
    const { atHole, hole } = curve === null ? freeAt(sight.x, sight.y) : onCurveAt(curve, sight.x, sight.y);
    const on = curve === null ? "" : `på kurven ${figure.curves[curve].label}`;
    if (hole !== null) return `Siktet står ${on ? `${on}, ` : "ved "}${holeLabel(hole)}.`;
    const height = atHole ? "" : `, y ≈ ${fmtNumber(round3(sight.y))}`;
    return `Siktet står ${on ? `${on} ` : ""}ved x ≈ ${fmtNumber(round3(sight.x))}${height}.`;
  };

  /** The coordinates beside the mouse, under the same rule as the sight. */
  const hoverWords = (near: Near) => {
    const { atHole, hole } = onCurveAt(figure.curves.findIndex((c) => c.label === near.curve), near.x, near.y);
    if (hole !== null) return holeLabel(hole);
    return atHole ? atX(round3(near.x)) : `(${fmtNumber(round3(near.x))}, ${fmtNumber(round3(near.y))})`;
  };

  return (
    <div className="relative">
      <svg
        ref={svg}
        // No width/height: a fixed size would make the figure as wide as the last measurement and never let it shrink.
        viewBox={`0 0 ${W} ${H}`}
        className={`block h-auto w-full rounded-lg bg-[var(--graph-bg)]${point && hover ? " cursor-pointer" : ""}`}
        // With something to do in it, it is a group; an img would hide the board's buttons from screen readers.
        role={focusable || (board && point && figure.points.length > 0) ? "group" : "img"}
        aria-label={`Graf: ${name}${help}`}
        tabIndex={focusable ? 0 : undefined}
        onKeyDown={focusable ? onKey : undefined}
        onFocus={(e) => {
          if (!focusable || e.target !== e.currentTarget) return;
          // Only for the keyboard: a tap focuses the drawing too, and points where it lands.
          let visible = true;
          try {
            visible = e.currentTarget.matches(":focus-visible");
          } catch {}
          if (!visible) return;
          if (free) setCross((c) => c ?? { x: (x0 + x1) / 2, y: (y0 + y1) / 2 });
          else setAlong((a) => a ?? middle(firstCurve));
        }}
        onBlur={(e) => {
          if (e.target !== e.currentTarget) return;
          setCross(null);
          setAlong(null);
        }}
        onClick={point || onPlotClick ? onClick : undefined}
        // No coordinates beside a marked point, which has its own, or while its window is open.
        onMouseMove={point ? (e) => setHover(!board && (spot || overPoint(e)) ? null : nearestOnCurve(e)) : undefined}
        onMouseLeave={() => setHover(null)}
      >
        <defs>
          <clipPath id={`plot-${figure.id}`}>
            <rect x={PAD.left} y={PAD.top} width={W - PAD.left - PAD.right} height={H - PAD.top - PAD.bottom} />
          </clipPath>
        </defs>
        <g stroke="var(--grid)" strokeWidth={1}>
          {xTicks.map((t) => <line key={`gx${t}`} x1={sx(t)} x2={sx(t)} y1={PAD.top} y2={H - PAD.bottom} />)}
          {yTicks.map((t) => <line key={`gy${t}`} y1={sy(t)} y2={sy(t)} x1={PAD.left} x2={W - PAD.right} />)}
        </g>
        <g className="text-[var(--axis)]" stroke="currentColor" strokeWidth={1.2}>
          <line x1={PAD.left} x2={W - PAD.right} y1={axisX} y2={axisX} />
          <line y1={PAD.top} y2={H - PAD.bottom} x1={axisY} x2={axisY} />
        </g>
        <g className="fill-[var(--text-secondary)]" fontSize={12}>
          {xTicks
            // At the origin a single 0 sits below and left of it, off both axes and the curve.
            .filter((t) => !(origin && Math.abs(t) < 1e-9))
            .map((t) => <text key={`tx${t}`} x={sx(t)} y={Math.min(axisX + 15, H - 5)} textAnchor="middle">{fmtNumber(t)}</text>)}
          {yTicks
            .filter((t) => Math.abs(t) > 1e-9)
            .map((t) => <text key={`ty${t}`} x={Math.max(axisY - 5, PAD.left - 4)} y={sy(t) + 4} textAnchor="end">{fmtNumber(t)}</text>)}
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
            c.segments.map((seg, j) => {
              const points = seg.map(([x, y]) => `${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join(" ");
              return (
                <g key={`c${i}-${j}`}>
                  {/* The whole curve is pointed at: a broad green band under it. */}
                  {marked?.target === "curve" && marked.label === c.label && (
                    <polyline data-valgt-kurve="" points={points} fill="none" stroke="var(--accent)" strokeOpacity={0.35} strokeWidth={12} strokeLinecap="round" strokeLinejoin="round" />
                  )}
                  <polyline points={points} fill="none" stroke={COLORS[i % COLORS.length]} strokeDasharray={DASHES[i % DASHES.length]} strokeWidth={2.4} strokeLinejoin="round" />
                </g>
              );
            })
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
              stroke="var(--graph-surface)"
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
        {markedSpot && (
          <g pointerEvents="none" data-valgt="">
            <circle cx={sx(markedSpot.x)} cy={sy(markedSpot.y)} r={15} fill="var(--accent-light)" stroke="var(--accent)" strokeWidth={3} />
            <circle cx={sx(markedSpot.x)} cy={sy(markedSpot.y)} r={4.5} className="fill-[var(--text-primary)]" />
          </g>
        )}
        {sight && (
          <g pointerEvents="none" data-sikte="">
            <path
              d={`M${sx(sight.x)} ${PAD.top}V${H - PAD.bottom}M${PAD.left} ${sy(sight.y)}H${W - PAD.right}`}
              stroke="var(--focus)"
              strokeWidth={1.5}
              strokeDasharray="4 3"
            />
            <circle cx={sx(sight.x)} cy={sy(sight.y)} r={9} fill="none" stroke="var(--focus)" strokeWidth={3} />
          </g>
        )}
        {hover && (
          <g pointerEvents="none">
            <circle cx={hover.px} cy={hover.py} r={5} fill="none" stroke="var(--text-primary)" strokeWidth={1.5} />
            <text x={hover.px + 8} y={hover.py - 8} fontSize={12} className="fill-[var(--text-primary)]" stroke="var(--graph-surface)" strokeWidth={3} paintOrder="stroke">
              {hoverWords(hover)}
            </text>
          </g>
        )}
        {figure.points.map((p, index) => {
          if (p.x < x0 || p.x > x1 || p.y < y0 || p.y > y1) return null;
          const label = describePoint(p.label, p.x, p.y, p.open === true, sharedHoleCurve(figure, index));
          const ringed = follows;
          const offset = ringed ? 12 : 8;
          // The label goes left of the point when it would run off the right edge.
          const leftSide = sx(p.x) + offset + label.length * 6.6 > W;
          // In an answer it stays off a curve that rises through the point: below on the right, above on the left.
          const below = ringed && rises(p.x, p.y) !== leftSide;
          const pick = () => point?.({ kind: "pointer", target: "point", figure: figure.id, ...markedPoint(figure, index) });
          return (
            <g
              key={`p${index}`}
              data-punkt={`${figure.id}:${p.label}`}
              className={point ? "graf-punkt cursor-pointer" : "graf-punkt"}
              {...(!point
                ? {}
                : board
                  ? {
                      role: "button",
                      tabIndex: 0,
                      "aria-label": `Spør om ${label}`,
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
                  : {
                      // The buttons under the graph are the keyboard's way to the points.
                      onClick: (e: MouseEvent) => {
                        e.stopPropagation();
                        setSpot(pointSpot(index));
                      },
                    })}
            >
              {/* A 44 px target for a finger, and a ring that shows keyboard focus. */}
              <circle cx={sx(p.x)} cy={sy(p.y)} r={HIT} fill="transparent" />
              <circle className="graf-fokus" cx={sx(p.x)} cy={sy(p.y)} r={10} fill="none" strokeWidth={3} />
              {/* The ring: faint on a point that can be pointed at, full and green on the one that is. */}
              {ringed &&
                (isMarkedPoint(index) ? (
                  <circle data-ring="valgt" cx={sx(p.x)} cy={sy(p.y)} r={15} fill="var(--accent-light)" stroke="var(--accent)" strokeWidth={3} />
                ) : (
                  <circle data-ring="svak" cx={sx(p.x)} cy={sy(p.y)} r={13} fill="var(--accent)" stroke="var(--accent)" strokeWidth={1.5} style={{ fillOpacity: "var(--ring-faint-opacity)" }} />
                ))}
              {/* The tutor's «se her»: the yellow marker, with its edge and the words. */}
              <g className="graf-se-her" pointerEvents="none">
                <circle cx={sx(p.x)} cy={sy(p.y)} r={16} fill="var(--tusj)" stroke="var(--tusj-edge)" strokeWidth={2.5} />
                <rect x={sx(p.x) - 28} y={sy(p.y) + 20} width={56} height={20} rx={6} fill="var(--tusj)" stroke="var(--tusj-edge)" strokeWidth={1.5} />
                <text x={sx(p.x)} y={sy(p.y) + 34} textAnchor="middle" fontSize={12} fontWeight={600} fill="var(--on-tusj)">
                  Se her
                </text>
              </g>
              {p.open ? (
                <circle cx={sx(p.x)} cy={sy(p.y)} r={5} fill="var(--graph-surface)" stroke={COLORS[0]} strokeWidth={2.2} />
              ) : (
                <circle cx={sx(p.x)} cy={sy(p.y)} r={5} className="fill-[var(--text-primary)]" stroke="var(--graph-surface)" strokeWidth={2} />
              )}
              <text
                x={leftSide ? sx(p.x) - offset : sx(p.x) + offset}
                y={below ? sy(p.y) + offset + 9 : sy(p.y) - offset - 1}
                textAnchor={leftSide ? "end" : "start"}
                fontSize={12}
                className="fill-[var(--text-primary)]"
                stroke="var(--graph-surface)"
                strokeWidth={3}
                paintOrder="stroke"
              >
                {label}
              </text>
            </g>
          );
        })}
      </svg>
      {focusable && (
        <p className="sr-only" aria-live="polite">
          {sightWords()}
        </p>
      )}
      {spot && point && (
        <SpotWindow
          spot={spot}
          // Beside the spot, pushed in where it would leave the drawing.
          left={`max(0px, min(${Math.round(sx(spot.x) - 24)}px, 100% - ${POPOVER_WIDTH}))`}
          // Below the spot in the upper half of the drawing, above it in the lower.
          vertical={sy(spot.y) < H / 2 ? { top: sy(spot.y) + 20 } : { bottom: H - sy(spot.y) + 20 }}
          onAsk={() => {
            setSpot(null);
            point(spot.pointer);
          }}
          onClose={close}
        />
      )}
    </div>
  );
}

/** «Spør om hullet»: the small window by a tapped spot. Escape, a tap elsewhere or moving on closes it. */
function SpotWindow({
  spot,
  left,
  vertical,
  onAsk,
  onClose,
}: {
  spot: Spot;
  left: string;
  vertical: { top: number } | { bottom: number };
  onAsk: () => void;
  onClose: (refocus: boolean) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const ask = useRef<HTMLButtonElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => ask.current?.focus({ preventScroll: true }), [spot]);

  useEffect(() => {
    const outside = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) close.current(false);
    };
    const escape = (e: globalThis.KeyboardEvent) => e.key === "Escape" && close.current(true);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, []);

  return (
    <div
      ref={box}
      role="dialog"
      aria-label="Valgt sted på grafen"
      className="absolute z-20 flex flex-col gap-2 rounded-2xl border border-[var(--border-hover)] bg-[var(--surface-raised)] p-3 text-[0.9375rem] leading-snug shadow-[0_8px_24px_rgba(0,0,0,0.18)]"
      style={{ left, width: POPOVER_WIDTH, ...vertical }}
    >
      <span>
        <strong className="font-semibold">{spot.title}</strong>
        <br />
        {spot.detail}
      </span>
      <button
        ref={ask}
        type="button"
        onClick={onAsk}
        className="min-h-11 rounded-full bg-[var(--accent)] px-3 font-semibold text-[var(--on-accent)] hover:bg-[var(--accent-hover)]"
      >
        {spot.action}
      </button>
    </div>
  );
}
