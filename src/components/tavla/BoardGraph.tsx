"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { BoardTex } from "@/components/canvas/BoardTex";
import type { GraphField } from "@/components/canvas";
import { plotAttributes } from "@/components/canvas/pointing";
import type { GraphObjectView } from "@/lib/board/content";
import { curveFunctions, sampleCurve } from "@/lib/board/curves";
import { fmtNumber } from "@/lib/graph-data";
import { ticks } from "@/lib/plot";
import { motionStore, type GraphMotion } from "./motion";

const PAD = { left: 36, right: 16, top: 16, bottom: 26 };

/** A curve as SVG path data, from the same samples the server checked, broken where it is undefined or far outside. */
function curvePath(f: (v: number) => number, x: [number, number], y: [number, number], sx: (v: number) => number, sy: (v: number) => number): string {
  const span = y[1] - y[0];
  let d = "";
  let pen = false;
  for (const p of sampleCurve(f, x)) {
    if (!p || p[1] < y[0] - span * 2 || p[1] > y[1] + span * 2) {
      pen = false;
      continue;
    }
    d += `${pen ? "L" : "M"}${sx(p[0]).toFixed(1)} ${sy(p[1]).toFixed(1)}`;
    pen = true;
  }
  return d;
}

const slotOf = (o: GraphObjectView) => ("slot" in o && o.slot ? o.slot : undefined);

/** Where a straight line through (x, y) with a slope crosses the window's sides. */
function lineEnds(through: [number, number], slope: number | null, x: [number, number], y: [number, number]): [[number, number], [number, number]] {
  if (slope === null) return [[through[0], y[0]], [through[0], y[1]]];
  return [x[0], x[1]].map((vx) => [vx, through[1] + slope * (vx - through[0])]) as [[number, number], [number, number]];
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

/**
 * A graph field on the board v2, drawn from what code computed (CAS values for points and lines; curves sampled from
 * their Giac text with the board's own evaluator, never eval). While the player sweeps a parameter or glides a point
 * (motion.ts), the curves follow every frame, and what depends on the motion is hidden until it lands.
 */
export function BoardGraph({ field }: { field: GraphField }) {
  const { ref, width } = useWidth();
  const motion = useSyncExternalStore(motionStore.subscribe, motionStore.get, motionStore.server);
  const moving: GraphMotion | null = motion?.graph === field.id ? motion : null;
  const params = useMemo(() => Object.fromEntries(field.parameters.map((p) => [p.id, p.value])), [field.parameters]);
  const live = useMemo(() => ({ ...params, ...moving?.params }), [params, moving?.params]);
  const fns = useMemo(() => curveFunctions(field.objects, live), [field.objects, live]);

  const W = Math.max(width, 240);
  const H = Math.round(Math.min(380, Math.max(220, W * 0.62)));
  const [x0, x1] = field.x;
  const [y0, y1] = field.y;
  const sx = (v: number) => PAD.left + ((v - x0) / (x1 - x0)) * (W - PAD.left - PAD.right);
  const sy = (v: number) => H - PAD.bottom - ((v - y0) / (y1 - y0)) * (H - PAD.top - PAD.bottom);
  const narrow = W < 420;
  const xTicks = ticks(x0, x1, narrow ? 5 : 8);
  const yTicks = ticks(y0, y1, narrow ? 5 : 6);
  const axisY = sx(Math.min(Math.max(0, x0), x1));
  const axisX = sy(Math.min(Math.max(0, y0), y1));
  const hidden = moving?.hidden ?? new Set<string>();
  const values = field.objects.filter((o): o is Extract<GraphObjectView, { kind: "verdi" }> => o.kind === "verdi");
  const sliders = field.parameters.filter((p) => p.slider || moving?.params?.[p.id] !== undefined);

  // A point's name stands right of it; of two points close together, the one on the left has its name on the left.
  const spots = field.objects.flatMap((o) => (o.kind === "punkt" || o.kind === "hull" ? [{ id: o.id, px: sx(o.x), py: sy(o.y) }] : []));
  const labelSide = (id: string, px: number, py: number) =>
    spots.some((s) => s.id !== id && Math.hypot(s.px - px, s.py - py) < 28 && (s.px > px || (s.px === px && s.id > id))) ? -1 : 1;
  // Holes last, so a point that runs up to one never covers the ring that says the curve has none there.
  const order = [...field.objects.filter((o) => o.kind !== "hull"), ...field.objects.filter((o) => o.kind === "hull")];
  const drawn = order.map((o) => {
    const key = `${field.id}.${o.id}`;
    if (hidden.has(o.id) || o.kind === "verdi") return null;
    const common = { "data-obj": key, "data-r": slotOf(o), "data-kind": o.kind } as const;
    switch (o.kind) {
      case "kurve": {
        const f = fns[o.id];
        return f ? <path key={key} {...common} className="tavla-kurve" d={curvePath(f, field.x, field.y, sx, sy)} /> : null;
      }
      case "punkt": {
        const at = moving?.point?.id === o.id ? { x: moving.point.x, y: o.on && fns[o.on] ? fns[o.on](moving.point.x) : o.y } : o;
        if (!Number.isFinite(at.y)) return null;
        const side = labelSide(o.id, sx(at.x), sy(at.y));
        return (
          <g key={key} {...common} className="tavla-punkt">
            <circle cx={sx(at.x)} cy={sy(at.y)} r={5} />
            <text x={sx(at.x) + 8 * side} y={sy(at.y) - 8} textAnchor={side < 0 ? "end" : "start"}>
              {o.id}
            </text>
          </g>
        );
      }
      case "hull": {
        // Named as a point is: pointing calls it «hullet H», so the H is on the board.
        const side = labelSide(o.id, sx(o.x), sy(o.y));
        return (
          <g key={key} {...common} className="tavla-hull">
            <circle cx={sx(o.x)} cy={sy(o.y)} r={5} />
            <text x={sx(o.x) + 8 * side} y={sy(o.y) - 8} textAnchor={side < 0 ? "end" : "start"}>
              {o.id}
            </text>
          </g>
        );
      }
      case "linje":
      case "tangent": {
        const [a, b] = lineEnds(o.through, o.slope, field.x, field.y);
        return <line key={key} {...common} className="tavla-linje" x1={sx(a[0])} y1={sy(a[1])} x2={sx(b[0])} y2={sy(b[1])} />;
      }
      case "segment":
      case "vektor":
        return (
          <g key={key} {...common} className="tavla-segment" data-dashed={o.dashed || undefined}>
            <line x1={sx(o.from[0])} y1={sy(o.from[1])} x2={sx(o.to[0])} y2={sy(o.to[1])} markerEnd={o.kind === "vektor" ? `url(#${field.id}-spiss)` : undefined} />
            {o.components && (
              <path className="tavla-komponent" d={`M${sx(o.from[0])} ${sy(o.from[1])}H${sx(o.to[0])}V${sy(o.to[1])}`} />
            )}
          </g>
        );
      case "område": {
        const f = fns[o.curve];
        const g = o.against ? fns[o.against] : () => 0;
        if (!f || !g) return null;
        const n = 80;
        const xs = Array.from({ length: n + 1 }, (_, i) => o.from + ((o.to - o.from) * i) / n);
        const top = xs.map((v) => `${sx(v).toFixed(1)} ${sy(Number.isFinite(f(v)) ? f(v) : 0).toFixed(1)}`);
        const bottom = xs.reverse().map((v) => `${sx(v).toFixed(1)} ${sy(Number.isFinite(g(v)) ? g(v) : 0).toFixed(1)}`);
        return <path key={key} {...common} className="tavla-omrade" d={`M${top.join("L")}L${bottom.join("L")}Z`} />;
      }
      case "intervall":
        return (
          <g key={key} {...common} className="tavla-intervall">
            <line x1={sx(o.from)} x2={sx(o.to)} y1={axisX} y2={axisX} />
            {o.text && (
              <text x={(sx(o.from) + sx(o.to)) / 2} y={axisX - 10} textAnchor="middle">
                {o.text}
              </text>
            )}
          </g>
        );
      case "asymptote":
        return o.x !== undefined ? (
          <line key={key} {...common} className="tavla-asymptote" x1={sx(o.x)} x2={sx(o.x)} y1={PAD.top} y2={H - PAD.bottom} />
        ) : o.y !== undefined ? (
          <line key={key} {...common} className="tavla-asymptote" x1={PAD.left} x2={W - PAD.right} y1={sy(o.y)} y2={sy(o.y)} />
        ) : null;
    }
  });

  const curves = field.objects.filter((o): o is Extract<GraphObjectView, { kind: "kurve" }> => o.kind === "kurve");
  return (
    <div ref={ref} className="tavla-graf">
      <svg
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Graf, x fra ${fmtNumber(x0)} til ${fmtNumber(x1)}`}
        // The plot's window (field.x × field.y) in viewBox units: free pointing maps a tap through it to the plane.
        {...plotAttributes(field.id, { x: PAD.left, y: PAD.top, w: W - PAD.left - PAD.right, h: H - PAD.top - PAD.bottom })}
      >
        <defs>
          <clipPath id={`${field.id}-klipp`}>
            <rect x={PAD.left} y={PAD.top} width={W - PAD.left - PAD.right} height={H - PAD.top - PAD.bottom} />
          </clipPath>
          <marker id={`${field.id}-spiss`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0L10 5L0 10z" fill="context-stroke" />
          </marker>
        </defs>
        <g className="tavla-rutenett" aria-hidden="true">
          {xTicks.map((t) => (
            <line key={`x${t}`} x1={sx(t)} x2={sx(t)} y1={PAD.top} y2={H - PAD.bottom} />
          ))}
          {yTicks.map((t) => (
            <line key={`y${t}`} x1={PAD.left} x2={W - PAD.right} y1={sy(t)} y2={sy(t)} />
          ))}
        </g>
        <g className="tavla-akser" aria-hidden="true">
          <line x1={PAD.left} x2={W - PAD.right} y1={axisX} y2={axisX} />
          <line x1={axisY} x2={axisY} y1={PAD.top} y2={H - PAD.bottom} />
          {/* The axes' names: x above the end of the first axis, y beside the top of the second (the numbers are below
              and to the left of them). */}
          <text className="tavla-aksenavn" x={W - PAD.right - 2} y={axisX - 7} textAnchor="end">
            x
          </text>
          <text className="tavla-aksenavn" x={axisY + 7} y={PAD.top + 11} textAnchor="start">
            y
          </text>
          {xTicks.map((t) =>
            t === 0 ? null : (
              <text key={`tx${t}`} x={sx(t)} y={Math.min(axisX + 16, H - 6)} textAnchor="middle">
                {fmtNumber(t)}
              </text>
            )
          )}
          {yTicks.map((t) =>
            t === 0 ? null : (
              <text key={`ty${t}`} x={Math.max(axisY - 6, 30)} y={sy(t) + 4} textAnchor="end">
                {fmtNumber(t)}
              </text>
            )
          )}
        </g>
        <g clipPath={`url(#${field.id}-klipp)`}>{drawn}</g>
      </svg>
      {/* What the graph shows, in words and in the curves' own names: the drawing is only seen. */}
      <ul className="tavla-graf-forklaring">
        {curves.map((c) => (
          <li key={c.id} data-r={c.slot}>
            <BoardTex latex={c.label} display={false} />
          </li>
        ))}
        {sliders.map((p) => (
          <li key={p.id} className="tavla-parameter">
            {p.id} = {fmtNumber(live[p.id] ?? p.value)}
          </li>
        ))}
        {values.map((v) =>
          hidden.has(v.id) ? null : (
            <li key={v.id} data-obj={`${field.id}.${v.id}`}>
              <BoardTex latex={`${v.name} = ${v.value}`} display={false} from="code" />
            </li>
          )
        )}
      </ul>
      <ul className="sr-only">
        {field.objects.map((o) =>
          o.kind === "punkt" ? (
            <li key={o.id}>
              Punktet {o.id} ({fmtNumber(o.x)}; {fmtNumber(o.y)})
            </li>
          ) : o.kind === "hull" ? (
            <li key={o.id}>Et hull i grafen ved x = {fmtNumber(o.x)}</li>
          ) : o.kind === "asymptote" ? (
            <li key={o.id}>Asymptote {o.x !== undefined ? `x = ${fmtNumber(o.x)}` : `y = ${fmtNumber(o.y ?? 0)}`}</li>
          ) : null
        )}
      </ul>
    </div>
  );
}
