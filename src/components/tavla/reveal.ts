/**
 * What the board brings into view after a step: the newest thing the step wrote (a line added or changed, a new field),
 * or what its last mark or glow points at, which is what its sentence in the chat is about. Pure; the scrolling is
 * TavlaBoard's, and only while the student is where the board is being written (useFollow).
 */
import type { BoardView } from "@/lib/board/content";
import type { BoardOp } from "@/lib/board/stream";

export function revealTarget(before: BoardView, ops: readonly BoardOp[]): string | null {
  let target: string | null = null;
  for (const op of ops) {
    if (op.op === "felt") {
      const field = op.field;
      const old = before.fields.find((f) => f.id === field.id);
      if ("lines" in field) {
        const was = old && "lines" in old ? old.lines : [];
        const changed = field.lines.filter((l) => JSON.stringify(was.find((w) => w.id === l.id)) !== JSON.stringify(l));
        target = changed.at(-1)?.id ?? (old ? target : field.id);
      } else if (!old || JSON.stringify(old) !== JSON.stringify(field)) {
        target = field.id;
      }
    } else if (op.op === "merke") {
      target = op.mark.kind === "pil" ? op.mark.to : op.mark.target;
    } else if (op.op === "uthev") {
      target = op.target;
    } else if (op.op === "fokus") {
      target = `gap:${op.gap}`;
    }
  }
  return target;
}

/** Keys that scroll a box: pressed in the board, the student is reading where they chose. */
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

/**
 * Whether the student is where the board is being written: true until they scroll the board themselves (wheel, finger,
 * keys), and again once they scroll back to its end or ask something new (`asking` turns true). Then the board brings
 * each new step into view; otherwise it leaves them reading where they are.
 */
export function followScroller(box: HTMLElement): { live: () => boolean; reset: () => void; stop: () => void } {
  let away = false;
  const leave = () => (away = true);
  const keys = (e: KeyboardEvent) => {
    if (SCROLL_KEYS.has(e.key) && !(e.target instanceof Element && e.target.matches("input, textarea"))) away = true;
  };
  const back = () => {
    if (box.scrollTop + box.clientHeight >= box.scrollHeight - 48) away = false;
  };
  box.addEventListener("wheel", leave, { passive: true });
  box.addEventListener("touchmove", leave, { passive: true });
  box.addEventListener("keydown", keys);
  box.addEventListener("scroll", back, { passive: true });
  return {
    live: () => !away,
    reset: () => (away = false),
    stop: () => {
      box.removeEventListener("wheel", leave);
      box.removeEventListener("touchmove", leave);
      box.removeEventListener("keydown", keys);
      box.removeEventListener("scroll", back);
    },
  };
}
