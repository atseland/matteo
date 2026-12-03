/**
 * Free pointing on the board v2 (behind TAVLE_V2=1): wrap `Canvas` in `Pointing` and send what `onPoint` gives. A graph
 * renderer spreads `plotAttributes` on its <svg> so taps in it become spots in the plane. The server resolves what is
 * sent with `resolveBoardPointing` (src/lib/board/server/pointing.ts).
 */
export { Pointing, type PointingProps, type PointSelection, type PointVia } from "./Pointing";
export { PhraseText } from "./Chips";
export { plotAttributes } from "./plot";
export { tavlepekingSchema, type Tavlepeking } from "@/lib/board/pointing/schema";
export type { Phrase } from "@/lib/board/pointing/describe";
