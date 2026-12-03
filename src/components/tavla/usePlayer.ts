"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Highlight } from "@/components/canvas";
import type { BoardView } from "@/lib/board/content";
import type { BoardHistory, StepSummary } from "@/lib/board/server/history";
import { applyOps, boardStepSchema, EMPTY_VIEW, type BoardOp, type BoardStep } from "@/lib/board/stream";
import { boardViewSchema } from "@/lib/board/content";
import { prefersLessMotion } from "@/lib/client/display";
import { playEntrances } from "./blocks";
import { motionStore, sweep } from "./motion";
import { GLOW_MS, readMs, STEP_GAP_MS, stopsBefore } from "./timeline";

/** What the student sees of the board now. */
export type PlayerSnapshot = {
  view: BoardView;
  /** The version of the last step shown (or started). */
  played: number;
  /** Waiting for «Neste» before a new sub-goal. */
  paused: boolean;
  /** The sub-goal being worked on («Finn u′ og v′»). */
  heading: string | null;
  /** The tutor's glows, while they last. */
  highlights: readonly Highlight[];
  /** The answer buttons of the last step shown. */
  valg: { version: number; options: readonly string[] } | null;
  /** Steps received and not yet shown, in order: their sentences wait in the chat. */
  pending: readonly BoardStep[];
  /** What each known step said, by version (live and restored): the colours of its maths in the chat. */
  steps: ReadonlyMap<number, StepSummary>;
  /** The board has been fetched once. */
  loaded: boolean;
};

const INITIAL: PlayerSnapshot = { view: EMPTY_VIEW, played: 0, paused: false, heading: null, highlights: [], valg: null, pending: [], steps: new Map(), loaded: false };

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted || ms <= 0) return resolve();
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
  });

/** The graph objects (not curves) a step changed in a graph: computed for the motion's end, hidden while it runs. */
function changedObjects(before: BoardView, ops: readonly BoardOp[], graph: string): Set<string> {
  const after = applyOps(before, ops).fields.find((f) => f.id === graph);
  const old = before.fields.find((f) => f.id === graph);
  if (after?.kind !== "graf") return new Set();
  const was = old?.kind === "graf" ? old.objects : [];
  return new Set(
    after.objects
      .filter((o) => o.kind !== "kurve")
      .filter((o) => JSON.stringify(was.find((w) => w.id === o.id)) !== JSON.stringify(o))
      .map((o) => o.id)
  );
}

const summary = (s: BoardStep, messageId: string | null = null): StepSummary => ({
  version: s.version,
  n: s.n,
  si: s.si,
  colours: s.colours,
  ...(s.overskrift ? { overskrift: s.overskrift } : {}),
  ...(s.valg ? { valg: s.valg } : {}),
  messageId,
});

/** The board as stored, or null when it can't be had (or isn't valid). */
export async function fetchBoard(conversationId: string): Promise<BoardHistory | null> {
  const res = await fetch(`/api/conversations/${conversationId}/board`, { cache: "no-store" }).catch(() => null);
  if (!res?.ok) return null;
  const body = (await res.json().catch(() => null)) as Partial<BoardHistory> | null;
  const view = boardViewSchema.safeParse(body?.view);
  if (!view.success || !Number.isInteger(body?.version) || !Array.isArray(body?.steps)) return null;
  return { version: body.version!, view: view.data, steps: body.steps };
}

/** The board as a reload finds it: drawn whole, with the last answer's sub-goal and buttons. */
function restored(history: BoardHistory): Pick<PlayerSnapshot, "view" | "played" | "heading" | "valg"> {
  const last = history.steps.at(-1);
  let heading: string | null = null;
  for (const s of [...history.steps].reverse()) {
    if (s.overskrift) heading = s.overskrift;
    if (heading || s.n === 1) break;
  }
  const valg = last?.valg && last.version === history.version ? { version: history.version, options: last.valg } : null;
  return { view: history.view, played: history.version, heading, valg };
}

/**
 * The player of the board v2: it takes the steps as they stream in (`receive`) and shows them one at a time, in calm
 * automatic pace, with each step's motion (entrances, glows, sweeps, glides, pauses), and stops before each new
 * sub-goal until «Neste» (`next`) or an answer (`hurry`, which shows the rest at once). The board is restored from
 * the server on load (`refresh`). Reduced motion removes the motion, never the glows: they stay as long.
 */
export function usePlayer(conversationId: string, enabled: boolean, initial?: BoardHistory | null) {
  const [snap, setSnap] = useState<PlayerSnapshot>(() =>
    initial ? { ...INITIAL, ...restored(initial), steps: new Map(initial.steps.map((s) => [s.version, s])), loaded: true } : INITIAL
  );
  const current = useRef(snap);
  const update = useCallback((patch: Partial<PlayerSnapshot>) => {
    current.current = { ...current.current, ...patch };
    setSnap(current.current);
  }, []);

  const queue = useRef<BoardStep[]>([]);
  const running = useRef(false);
  const fast = useRef<AbortController>(new AbortController());
  const proceed = useRef<(() => void) | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const entering = useRef<{ ops: readonly BoardOp[]; before: BoardView; done: () => void } | null>(null);
  const glowId = useRef(0);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

  const pendingNow = () => queue.current.filter((s) => s.version > current.current.played);

  // The entrances run as the new board is committed, before it is painted, so nothing flashes in first.
  useLayoutEffect(() => {
    const e = entering.current;
    if (!e) return;
    entering.current = null;
    const root = stage.current;
    if (!root) return e.done();
    void playEntrances(root, e.ops, e.before, prefersLessMotion()).then(e.done);
  }, [snap.view]);

  const glow = useCallback(
    (target: string, word?: string) => {
      const h: Highlight = { id: `u${++glowId.current}`, target, ...(word ? { word } : {}) };
      update({ highlights: [...current.current.highlights, h] });
      const t = setTimeout(() => {
        timers.current.delete(t);
        update({ highlights: current.current.highlights.filter((x) => x.id !== h.id) });
      }, GLOW_MS);
      timers.current.add(t);
    },
    [update]
  );

  const play = useCallback(
    async (step: BoardStep) => {
      const signal = fast.current.signal;
      const before = current.current.view;
      const view = applyOps(before, step.ops);
      const valg = step.valg ? { version: step.version, options: step.valg } : step.n === 1 ? null : current.current.valg;
      const heading = step.overskrift ?? (step.n === 1 ? null : current.current.heading);
      if (signal.aborted) {
        update({ view, played: step.version, valg, heading, pending: pendingNow() });
        return;
      }
      const reduced = prefersLessMotion();
      const read = sleep(step.si.trim() ? readMs(step.si) : 0, signal);
      const entered = new Promise<void>((done) => (entering.current = { ops: step.ops, before, done }));
      update({ view, played: step.version, valg, heading, pending: pendingNow() });
      await Promise.race([entered, sleep(4000, signal)]);
      const lasting: Promise<void>[] = [read];
      for (const op of step.ops) {
        if (signal.aborted) break;
        if (op.op === "uthev") {
          const task = view.fields.find((f) => f.id === op.target && f.kind === "oppgave");
          glow(op.target, task ? op.text : undefined);
          lasting.push(sleep(GLOW_MS, signal));
        } else if (op.op === "animer") {
          const hidden = changedObjects(before, step.ops, op.graph);
          await sweep(op, (v) => motionStore.set({ graph: op.graph, params: { [op.parameter]: v }, hidden }), reduced, signal);
          motionStore.set(null);
        } else if (op.op === "flytt") {
          const hidden = changedObjects(before, step.ops, op.graph);
          hidden.delete(op.point);
          await sweep({ from: op.from, to: op.to, seconds: op.seconds }, (x) => motionStore.set({ graph: op.graph, point: { id: op.point, x }, hidden }), reduced, signal);
          motionStore.set(null);
        } else if (op.op === "vent") {
          await sleep(op.seconds * 1000, signal);
        } else if (op.op === "fokus") {
          // The gap the student answers in gets focus (not on a phone, where the keyboard would cover the board).
          const input = stage.current?.querySelector<HTMLInputElement>(`[data-gap="${CSS.escape(op.gap)}"] input`);
          if (input && window.matchMedia("(pointer: fine)").matches) input.focus({ preventScroll: true });
        }
      }
      motionStore.set(null);
      await Promise.all(lasting);
      await sleep(STEP_GAP_MS, signal);
    },
    [glow, update]
  );

  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    try {
      while (queue.current.length) {
        const step = queue.current[0];
        if (step.version <= current.current.played) {
          queue.current.shift();
          continue;
        }
        if (stopsBefore(step) && !fast.current.signal.aborted) {
          update({ paused: true });
          await new Promise<void>((resolve) => (proceed.current = resolve));
          proceed.current = null;
          update({ paused: false });
        }
        queue.current.shift();
        await play(step);
      }
    } finally {
      running.current = false;
      update({ pending: pendingNow() });
    }
  }, [play, update]);

  /** A step from the stream: validated, queued in version order, and played when its turn comes. */
  const receive = useCallback(
    (raw: unknown) => {
      if (!enabled) return;
      const parsed = boardStepSchema.safeParse(raw);
      if (!parsed.success) return;
      const step = parsed.data;
      if (step.version <= current.current.played || queue.current.some((s) => s.version === step.version)) return;
      queue.current = [...queue.current, step].sort((a, b) => a.version - b.version);
      update({ pending: pendingNow(), steps: new Map(current.current.steps).set(step.version, summary(step)) });
      void run();
    },
    [enabled, run, update]
  );

  /** «Neste»: on to the next sub-goal. */
  const next = useCallback(() => proceed.current?.(), []);

  /** The student answered or asked: what is left of the answer is shown at once (the buttons stay, as pressed). */
  const hurry = useCallback(() => {
    fast.current.abort();
    proceed.current?.();
    const settle = () => {
      if (running.current) return void setTimeout(settle, 20);
      fast.current = new AbortController();
    };
    settle();
  }, []);

  /** The board as stored: taken when nothing is playing, so it never jumps under a step being shown. */
  const refresh = useCallback(async () => {
    if (!enabled) return;
    const history = await fetchBoard(conversationId);
    if (!history) return update({ loaded: true });
    const known = new Map(current.current.steps);
    for (const s of history.steps) known.set(s.version, s);
    const idle = !running.current && !queue.current.some((s) => s.version > current.current.played);
    const take = idle && (history.version !== current.current.played || !current.current.loaded);
    update({ steps: known, loaded: true, ...(take ? restored(history) : {}) });
  }, [conversationId, enabled, update]);

  // Restored with the conversation when the page had it; otherwise fetched now.
  useEffect(() => {
    if (!initial) void refresh();
  }, [initial, refresh]);

  useEffect(() => {
    const all = timers.current;
    const stop = fast;
    return () => {
      for (const t of all) clearTimeout(t);
      stop.current.abort();
      motionStore.set(null);
    };
  }, []);

  return useMemo(() => ({ snap, stage, receive, next, hurry, refresh }), [snap, receive, next, hurry, refresh]);
}

export type Player = ReturnType<typeof usePlayer>;
