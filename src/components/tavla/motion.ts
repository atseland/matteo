/**
 * The motion on a graph while the player runs a sweep («animer») or a glide («flytt»): the parameter's value or the
 * point's x this frame, and the objects that depend on the motion (hidden until it lands, since code computed them
 * for the end only). Kept outside React's tree, so only the graph redraws each frame, never the whole board.
 */
export type GraphMotion = {
  graph: string;
  params?: Readonly<Record<string, number>>;
  point?: { id: string; x: number };
  hidden: ReadonlySet<string>;
};

function createStore() {
  let current: GraphMotion | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    server: () => null,
    set(next: GraphMotion | null) {
      current = next;
      for (const l of listeners) l();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const motionStore = createStore();

const easeInOut = (u: number) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
  });

/** One leg from a to b over `ms`, easing in and out; each frame is given to `frame`. */
function leg(a: number, b: number, ms: number, log: boolean, frame: (v: number) => void, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const start = performance.now();
    const tick = (now: number) => {
      if (signal.aborted) return resolve();
      const u = Math.min(1, (now - start) / ms);
      const e = easeInOut(u);
      frame(log && a * b > 0 ? Math.sign(a) * Math.exp(Math.log(Math.abs(a)) + (Math.log(Math.abs(b)) - Math.log(Math.abs(a))) * e) : a + (b - a) * e);
      if (u < 1) requestAnimationFrame(tick);
      else resolve();
    };
    requestAnimationFrame(tick);
  });
}

/**
 * A value runs from → to through its stops, resting 700 ms at each (time shared by length, on a log scale with
 * `log`). Reduced motion: the same stops shown one after the other, 900 ms apart, nothing moving between them.
 */
export async function sweep(
  s: { from: number; to: number; seconds: number; stops?: readonly number[]; log?: boolean },
  frame: (v: number) => void,
  reduced: boolean,
  signal: AbortSignal
): Promise<void> {
  const points = [s.from, ...(s.stops ?? []), s.to];
  const pos = (v: number) => (s.log && v !== 0 ? Math.log(Math.abs(v)) : v);
  const total = Math.abs(pos(s.to) - pos(s.from)) || 1;
  frame(s.from);
  for (let i = 0; i + 1 < points.length; i++) {
    if (signal.aborted) return;
    const [a, b] = [points[i], points[i + 1]];
    if (reduced) {
      await sleep(900, signal);
      frame(b);
    } else {
      await leg(a, b, Math.max(250, (s.seconds * 1000 * Math.abs(pos(b) - pos(a))) / total), Boolean(s.log), frame, signal);
      if (i + 2 < points.length) await sleep(700, signal);
    }
  }
}
