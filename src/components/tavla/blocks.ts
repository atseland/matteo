/**
 * The block library: how each new thing comes onto the board. The model only names an entrance (lang.ts ENTRANCES);
 * each block owns its duration, easing and origin, and how it looks with reduced motion (it is simply there). Web
 * Animations on opacity, transform and clip-path: they run on the compositor, set no style attribute from the model's
 * text and pass the CSP.
 */
import type { BoardView, LineView } from "@/lib/board/content";
import type { BoardOp } from "@/lib/board/stream";
import { ENTER_MS, STAGGER_MS, TERM_MS } from "./timeline";

export type Entrance = "tegn" | "sprett" | "tone" | "fyll" | "avdekk" | "ledd" | "ingen";

const EASE = "cubic-bezier(.4,0,.2,1)";
const done = (a: Animation) => a.finished.then(
  () => undefined,
  () => undefined
);

function animate(el: Element, frames: Keyframe[], options: KeyframeAnimationOptions): Promise<void> {
  // jsdom and old browsers have no Web Animations: the thing is simply there.
  if (typeof (el as HTMLElement).animate !== "function") return Promise.resolve();
  return done((el as HTMLElement).animate(frames, { fill: "backwards", easing: EASE, ...options }));
}

const BLOCKS: Record<Exclude<Entrance, "ledd" | "ingen">, (el: Element, delay: number) => Promise<void>> = {
  // A stroke drawn from the left: curves, lines, vectors.
  tegn: (el, delay) => animate(el, [{ clipPath: "inset(-20% 100% -20% -2%)" }, { clipPath: "inset(-20% -2% -20% -2%)" }], { duration: 900, delay }),
  // A region or an interval filled from the left.
  fyll: (el, delay) => animate(el, [{ clipPath: "inset(0 100% 0 0)", opacity: 0.4 }, { clipPath: "inset(0 0 0 0)", opacity: 1 }], { duration: 800, delay }),
  // A point pops in, a little past full size and back.
  sprett: (el, delay) =>
    animate(el, [{ transform: "scale(0)", opacity: 0 }, { transform: "scale(1.25)", opacity: 1, offset: 0.7 }, { transform: "scale(1)" }], {
      duration: 420,
      delay,
    }),
  tone: (el, delay) => animate(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 350, delay }),
  // A line of maths, a row, «written» from the left in twelve steps.
  avdekk: (el, delay) => animate(el, [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }], { duration: ENTER_MS, delay, easing: "steps(12, end)" }),
};

/** The default for what comes in without an entrance of its own: by what it is. */
function defaultFor(el: Element): Entrance {
  const kind = el.getAttribute("data-kind");
  if (el.hasAttribute("data-line")) return "avdekk";
  if (kind === "kurve" || kind === "linje" || kind === "tangent" || kind === "segment" || kind === "vektor" || kind === "asymptote") return "tegn";
  if (kind === "punkt" || kind === "hull") return "sprett";
  if (kind === "område" || kind === "intervall") return "fyll";
  return "tone";
}

const byPath = (root: ParentNode, path: string) =>
  root.querySelector(`[data-obj="${CSS.escape(path)}"]`) ?? root.querySelector(`[data-t="${CSS.escape(path)}"]`);

/** The top terms of a line, in the order they are read (for «ledd»: one at a time). */
function topTerms(root: ParentNode, line: LineView): Element[] {
  const top = line.terms.find((t) => t.parent === null);
  const order = top ? top.children : [];
  return order.map((p) => root.querySelector(`[data-t="${CSS.escape(p)}"]`)).filter((e): e is Element => e !== null);
}

/**
 * Plays the entrances of one step's operations on the drawn board: what the step names with an entrance gets it;
 * a new field without one tones in; in a field that was there before, only the lines that are new or changed come in
 * (lines that stayed the same stand still). Staggered 140 ms in the order of the operations. Resolves when all are in.
 */
export function playEntrances(
  root: ParentNode,
  ops: readonly BoardOp[],
  before: BoardView,
  reduced: boolean
): Promise<void> {
  if (reduced) return Promise.resolve();
  const runs: Promise<void>[] = [];
  let delay = 0;
  const run = (el: Element | null, entrance: Entrance | undefined) => {
    if (!el || entrance === "ingen") return;
    const block = entrance ?? defaultFor(el);
    if (block === "ledd" || block === "ingen") return;
    runs.push(BLOCKS[block](el, delay));
    delay += STAGGER_MS;
  };
  for (const op of ops) {
    if (op.op === "felt") {
      const field = op.field;
      const enter = op.enter ?? {};
      const old = before.fields.find((f) => f.id === field.id);
      const lines = "lines" in field ? field.lines : [];
      if (!old) {
        if (enter[field.id] || !lines.length) {
          run(byPath(root, field.id), enter[field.id]);
        } else {
          // A new calculation comes in line by line.
          for (const l of lines) run(byPath(root, l.id), enter[l.id]);
        }
      } else {
        for (const l of lines) {
          const was = "lines" in old ? old.lines.find((o) => o.id === l.id) : undefined;
          if (was && JSON.stringify(was) === JSON.stringify(l)) continue;
          run(byPath(root, l.id), enter[l.id] ?? (was ? "tone" : undefined));
        }
      }
      if (field.kind === "graf") {
        for (const o of field.objects) {
          const path = `${field.id}.${o.id}`;
          const was = old?.kind === "graf" ? old.objects.find((x) => x.id === o.id) : undefined;
          if (was && JSON.stringify(was) === JSON.stringify(o)) continue;
          run(byPath(root, path), enter[path]);
        }
      }
      for (const l of lines) {
        if (enter[l.id] !== "ledd") continue;
        // «ledd»: the line's terms come one at a time, 250 ms apart: worked out on the board.
        for (const [i, el] of topTerms(root, l).entries()) runs.push(BLOCKS.tone(el, delay + i * TERM_MS));
        delay += STAGGER_MS;
      }
    }
    // Marks are drawn in by the mark layer itself (canvas.css).
  }
  return Promise.all(runs).then(() => undefined);
}
