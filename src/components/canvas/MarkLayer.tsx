"use client";

import { BADGE_RADIUS } from "./geometry";
import type { Shape } from "./marks";

/**
 * One layer of the mark layer: an SVG over (or behind) the content, in the canvas's own pixels. It is only drawn; the
 * marks are read out from the lines (Notes). Shapes keep their key when the board reflows, so a mark is drawn once and
 * then only moves; with reduced motion it simply stands there (canvas.css). While the board has changed and isn't measured
 * again (`stale`, a frame), the layer is hidden, not removed, so nothing is drawn at an old place or drawn in again.
 */
export function MarkLayer({ shapes, layer, stale }: { shapes: readonly Shape[]; layer: "back" | "front"; stale: boolean }) {
  return (
    <svg
      className={`lerret-merker lerret-merker-${layer === "back" ? "bak" : "foran"}`}
      data-stale={stale || undefined}
      width="100%"
      height="100%"
      aria-hidden="true"
      focusable="false"
    >
      {shapes.map((s) => (
        <Drawn key={s.key} shape={s} />
      ))}
    </svg>
  );
}

function Drawn({ shape }: { shape: Shape }) {
  switch (shape.kind) {
    case "band":
      return <path className="lerret-tusj" data-mark="tusj" d={shape.d} />;
    case "glow": {
      const r = shape.rect;
      return <rect className="lerret-glod" data-mark="uthev" x={r.x} y={r.y} width={r.w} height={r.h} rx={8} />;
    }
    case "stroke":
      // pathLength 1, so the draw-in animation fits any length.
      return <path className="lerret-strek" data-mark={shape.mark} d={shape.d} pathLength={1} />;
    case "head":
      return <path className="lerret-spiss" d={shape.d} />;
    case "connector":
      return <path className="lerret-kobling" d={shape.d} />;
    case "outline": {
      const r = shape.rect;
      return <rect className="lerret-kobling" data-mark="lapp-mål" x={r.x} y={r.y} width={r.w} height={r.h} rx={6} />;
    }
    case "badge":
      return (
        <g className="lerret-nummer" data-mark="pil-nummer">
          <circle cx={shape.at.x} cy={shape.at.y} r={BADGE_RADIUS} />
          <text x={shape.at.x} y={shape.at.y} dy="0.35em" textAnchor="middle">
            {shape.number}
          </text>
        </g>
      );
    case "sign":
      return <path className="lerret-rolletegn" data-slot={shape.slot} data-line-style={shape.line} d={shape.d} />;
    case "frame": {
      const r = shape.rect;
      return <rect className="lerret-ramme" data-slot={shape.slot} x={r.x} y={r.y} width={r.w} height={r.h} rx={5} />;
    }
  }
}
