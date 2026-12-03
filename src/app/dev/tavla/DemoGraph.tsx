"use client";

import { plotAttributes } from "@/components/canvas/pointing";
import type { GraphField } from "@/components/canvas";
import { curveFunctions } from "@/lib/board/pointing/graph";
import { ticks } from "@/lib/plot";

const SIZE = { w: 400, h: 260 };
const AREA = { x: 30, y: 10, w: 358, h: 226 };

/** A plain graph for the dev page, so pointing in a plot can be tried and measured before the player draws graphs. */
export function DemoGraph({ field }: { field: GraphField }) {
  const [x0, x1] = field.x;
  const [y0, y1] = field.y;
  const sx = (x: number) => AREA.x + ((x - x0) / (x1 - x0)) * AREA.w;
  const sy = (y: number) => AREA.y + ((y1 - y) / (y1 - y0)) * AREA.h;
  const fns = curveFunctions(field);
  const curve = (id: string) => {
    let d = "";
    let pen = false;
    for (let i = 0; i <= 240; i++) {
      const x = x0 + ((x1 - x0) * i) / 240;
      const y = fns[id](x);
      if (!Number.isFinite(y) || y < y0 - (y1 - y0) || y > y1 + (y1 - y0)) {
        pen = false;
        continue;
      }
      d += `${pen ? "L" : "M"}${sx(x).toFixed(1)},${sy(y).toFixed(1)}`;
      pen = true;
    }
    return d;
  };
  const names = field.objects.map((o) => o.id).join(", ");
  return (
    <svg viewBox={`0 0 ${SIZE.w} ${SIZE.h}`} width="100%" role="img" aria-label={`Graf med ${names}`} {...plotAttributes(field.id, AREA)}>
      {ticks(x0, x1).map((x) => (
        <g key={`x${x}`}>
          <line x1={sx(x)} x2={sx(x)} y1={sy(y0)} y2={sy(y1)} stroke="var(--grid)" />
          <text x={sx(x)} y={SIZE.h - 8} textAnchor="middle" fontSize="12" fill="var(--axis)">
            {String(x).replace(".", ",")}
          </text>
        </g>
      ))}
      {ticks(y0, y1).map((y) => (
        <g key={`y${y}`}>
          <line x1={sx(x0)} x2={sx(x1)} y1={sy(y)} y2={sy(y)} stroke="var(--grid)" />
          <text x={AREA.x - 6} y={sy(y) + 4} textAnchor="end" fontSize="12" fill="var(--axis)">
            {String(y).replace(".", ",")}
          </text>
        </g>
      ))}
      {field.objects.map((o) => {
        const id = `${field.id}.${o.id}`;
        if (o.kind === "kurve" && Object.hasOwn(fns, o.id)) return <path key={id} data-obj={id} d={curve(o.id)} fill="none" stroke="var(--curve-1)" strokeWidth="2.5" />;
        if (o.kind === "punkt" || o.kind === "hull")
          return <circle key={id} data-obj={id} cx={sx(o.x)} cy={sy(o.y)} r="5" fill={o.kind === "hull" ? "var(--board-bg)" : "var(--curve-1)"} stroke="var(--curve-1)" strokeWidth="2.5" />;
        return null;
      })}
    </svg>
  );
}
