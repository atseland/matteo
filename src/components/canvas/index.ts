/**
 * The canvas of board v2 (behind TAVLE_V2=1): `Canvas` draws a BoardView (src/lib/board/content.ts). It places the
 * fields, draws the marks over them, and holds the gap's input; what an answer is sent to, how the board steps, and
 * how the student points are the callers'.
 */
export { Canvas, type CanvasProps } from "./Canvas";
export { GraphPlaceholder } from "./Fields";
export { gapExpression, gapPreview } from "./gap-preview";
export { WIDE_FROM, type GraphField } from "./layout";
export type { Highlight } from "./marks";
