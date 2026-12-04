/**
 * The canvas of board v2 (behind TAVLE_V2=1): `Canvas` draws a BoardView (src/lib/board/content.ts). It places the
 * fields, draws the marks over them, and fills a gap's box with what the chat input holds for it; where an answer is
 * written and sent, how the board steps, and how the student points are the callers'.
 */
export { Canvas, type CanvasProps } from "./Canvas";
export { GraphPlaceholder } from "./Fields";
export { answerPreview, gapExpression, gapPreview } from "./gap-preview";
export type { GapDraft } from "./context";
export { WIDE_FROM, type GraphField } from "./layout";
export type { Highlight } from "./marks";
