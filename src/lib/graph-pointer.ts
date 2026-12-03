/**
 * A pointer at a graph in an answer, as it is stored and read by the tutor. The history the tutor reads holds only the
 * newest messages, so a curve is looked up in the answer it is in, in the student's own conversation, and goes with its
 * expression.
 */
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
  const { expression, message, ...reference } = sent;
  void expression;
  const found = await findFigure(userId, conversationId, sent.figure, message);
  const name = sent.target === "curve" ? sent.label : sent.label.startsWith(CURVE_SPOT) ? sent.label.slice(CURVE_SPOT.length) : null;
  const curve = found?.figure.curves.find((c) => c.label === name);
  // A curve is nothing without its graph; a marked point still says where it is, unless its answer was named.
  if (sent.target === "curve" ? !curve : message !== undefined && !found) return null;
  // Whether the point is a hole is read off the stored graph: it decides how the student sees it.
  const hole = reference.target === "point" && found?.figure.points.some((p) => p.open && p.label === reference.label && p.x === reference.x);
  return {
    ...reference,
    ...(hole ? { open: true } : {}),
    ...(found ? { message: found.message } : {}),
    ...(curve ? { expression: curve.expression } : {}),
  };
}
