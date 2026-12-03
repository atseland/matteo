/**
 * A pointer at a graph in an answer, as it is stored and read by the tutor. The history the tutor reads holds only the
 * newest messages, so a curve is looked up in the answer it is in, in the student's own conversation, and goes with its
 * expression.
 */
import { isPointAt, markedPoint } from "@/lib/graph-data";
import { findFigure } from "@/lib/repo/conversations";
import type { Pointer } from "@/lib/ui-types";

type GraphPointer = Extract<Pointer, { target: "point" | "curve" }>;

/** The name a spot on a curve has (src/components/chat/GraphDrawing.tsx). */
const CURVE_SPOT = "kurven ";

/**
 * `sent.message` names the answer the graph is in; without it (an answer just streamed in has no stored id on the page
 * yet) the newest graph with that id is meant. Null when it names nothing in the conversation. Any expression the
 * client sent is replaced by the stored one.
 */
export async function resolveGraphPointer(userId: string, conversationId: string, sent: GraphPointer): Promise<Pointer | null> {
  const { expression, message, ...rest } = sent;
  void expression;
  // What the page says about the marked point is dropped: only its place helps find it in the stored graph.
  let reference: GraphPointer = rest;
  let point: number | undefined;
  if (rest.target === "point") {
    const { open, curve: holeCurve, point: place, ...bare } = rest;
    void [open, holeCurve];
    [reference, point] = [bare, place];
  }
  const found = await findFigure(userId, conversationId, sent.figure, message);
  const name = sent.target === "curve" ? sent.label : sent.label.startsWith(CURVE_SPOT) ? sent.label.slice(CURVE_SPOT.length) : null;
  const curve = found?.figure.curves.find((c) => c.label === name);
  // A curve is nothing without its graph; a marked point still says where it is, unless its answer was named.
  if (sent.target === "curve" ? !curve : message !== undefined && !found) return null;
  // A marked point is read off the stored graph, whether it is a hole too: that decides how the student sees it.
  let marked: ReturnType<typeof markedPoint> | undefined;
  if (found && reference.target === "point" && name === null) {
    const ref = { label: reference.label, x: reference.x, y: reference.y, point };
    const index = found.figure.points.findIndex((_, i) => isPointAt(found.figure, i, ref));
    if (index >= 0) marked = markedPoint(found.figure, index);
  }
  return {
    ...reference,
    ...marked,
    ...(found ? { message: found.message } : {}),
    ...(curve ? { expression: curve.expression } : {}),
  };
}
