"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Highlight } from "@/components/canvas";
import type { BoardView } from "@/lib/board/content";
import type { BoardHistory, BoardResume, StepSummary } from "@/lib/board/server/history";
import { applyOps, boardStepSchema, EMPTY_VIEW, isContinuation, type BoardOp, type BoardStep } from "@/lib/board/stream";
import { boardViewSchema } from "@/lib/board/content";
import { prefersLessMotion } from "@/lib/client/display";
import { playEntrances } from "./blocks";
import { revealTarget } from "./reveal";
import { motionStore, sweep } from "./motion";
import { GLOW_MS, readMs, STEP_GAP_MS, stopsBefore } from "./timeline";

/** What the student sees of the board now. */
export type PlayerSnapshot = {
  view: BoardView;
  /** The version of the last step shown (or started). */
  played: number;
  /** Waiting for «Neste» before a new sub-goal. */
  paused: boolean;
  /** The id of the step that made the board as shown (what a pointing names), null when it isn't known. */
  stepId: string | null;
  /** What the last step shown wrote or pointed at (reveal.ts), by its version: brought into view while the student follows. */
  reveal: { version: number; target: string } | null;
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
  /** What a screen reader is told about the board now: a stop for «Neste», a new gap (kept in a live region). */
  announce: string;
};

/**
 * Whether the board has nothing to show: nothing drawn, no sub-goal, and no «Neste» or answer buttons waiting. The
 * board's part of the page is hidden then; while it waits for the student it never is, even with nothing drawn, and
 * a sub-goal keeps it (after «Neste» the focus is on it, also while the sub-goal's first part has cleared the board).
 */
export const boardIsEmpty = (snap: Pick<PlayerSnapshot, "view" | "paused" | "valg" | "heading">) =>
  !snap.view.fields.length && !snap.paused && !snap.valg && !snap.heading;

const INITIAL: PlayerSnapshot = { view: EMPTY_VIEW, played: 0, stepId: null, reveal: null, paused: false, heading: null, highlights: [], valg: null, pending: [], steps: new Map(), loaded: false, announce: "" };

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

/** Whether an element takes typing: focus never leaves one for the board. */
const editable = (el: Element) => el.matches("input, textarea, select, [contenteditable]:not([contenteditable='false'])");

/** What a step brings into view, by its version. */
const shown = (before: BoardView, step: BoardStep) => {
  const target = revealTarget(before, step.ops);
  return target ? { version: step.version, target } : null;
};

const summary = (s: BoardStep, messageId: string | null = null): StepSummary => ({
  version: s.version,
  n: s.n,
  ...(s.part ? { part: s.part } : {}),
  si: s.si,
  colours: s.colours,
  ...(s.overskrift ? { overskrift: s.overskrift } : {}),
  ...(s.valg ? { valg: s.valg } : {}),
  messageId,
});

/** The board as stored, or null when it can't be had (or isn't valid). */
export async function fetchBoard(conversationId: string, timeoutMs = 15_000): Promise<BoardHistory | null> {
  const res = await fetch(`/api/conversations/${conversationId}/board`, { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) }).catch(
    () => null
  );
  if (!res?.ok) return null;
  const body = (await res.json().catch(() => null)) as Partial<BoardHistory> | null;
  const view = boardViewSchema.safeParse(body?.view);
  if (!view.success || !Number.isInteger(body?.version) || !Array.isArray(body?.steps)) return null;
  const stepId = typeof body?.stepId === "string" ? body.stepId : null;
  return { version: body.version!, view: view.data, steps: body.steps, stepId, resume: resumeOf(body?.resume) };
}

/** A stop to resume at, validated whole (the board before it, and every step after it), or null. */
function resumeOf(raw: unknown): BoardResume | null {
  const r = raw as Partial<BoardResume> | null | undefined;
  if (!r || !Number.isInteger(r.from) || typeof r.stepId !== "string" || !Array.isArray(r.steps) || !r.steps.length) return null;
  const view = boardViewSchema.safeParse(r.view);
  const steps = r.steps.map((s) => boardStepSchema.safeParse(s));
  if (!view.success || steps.some((s) => !s.success)) return null;
  return { from: r.from!, view: view.data, stepId: r.stepId, steps: steps.map((s) => s.data!) };
}

/** How far this browser has seen the board of a conversation (a step's version): past a stop, a reload doesn't stop again. */
const seenKey = (conversationId: string) => `tavla:vist:${conversationId}`;
function seenOf(conversationId: string): number {
  try {
    return Number(window.localStorage.getItem(seenKey(conversationId)) ?? -1);
  } catch {
    return -1;
  }
}

/** The stop a reload starts at: the last answer's, unless this browser went past it already. */
function stopOf(conversationId: string, history: BoardHistory | null | undefined): BoardResume | null {
  const resume = history?.resume;
  if (!resume || seenOf(conversationId) >= resume.steps[0].version) return null;
  return resume;
}

/** The board as a reload finds it: drawn whole, with the last answer's sub-goal and buttons. */
function restored(history: BoardHistory, known: Iterable<StepSummary> = []): Pick<PlayerSnapshot, "view" | "played" | "stepId" | "heading" | "valg"> {
  const steps = [...new Map([...known, ...history.steps].map((s) => [s.version, s])).values()]
    .filter((s) => s.version <= history.version)
    .sort((a, b) => a.version - b.version);
  const last = steps.at(-1);
  let heading: string | null = null;
  // Back to the last heading, but not past the start of the answer's first step (its parts all have n 1).
  for (const s of [...steps].reverse()) {
    if (s.overskrift) heading = s.overskrift;
    if (heading || (s.n === 1 && !isContinuation(s))) break;
  }
  const valg = last?.valg && last.version === history.version ? { version: history.version, options: last.valg } : null;
  return { view: history.view, played: history.version, stepId: history.stepId, heading, valg };
}

/**
 * The player of the board v2: it takes the steps as they stream in (`receive`) and shows them one at a time, in calm
 * automatic pace, with each step's motion (entrances, glows, sweeps, glides, pauses), and stops before each new
 * sub-goal until «Neste» (`next`) or an answer (`hurry`, which shows the rest at once). The board is restored from
 * the server on load (`refresh`). Reduced motion removes the motion, never the glows: they stay as long.
 */
export function usePlayer(conversationId: string, enabled: boolean, initial?: BoardHistory | null, pageSteps: readonly StepSummary[] = []) {
  // A reload at a «Neste» stop stops there again: the board up to it, and the rest waiting (see BoardResume).
  const [stop] = useState(() => stopOf(conversationId, initial));
  const [snap, setSnap] = useState<PlayerSnapshot>(() => {
    const steps = new Map([...pageSteps, ...(initial?.steps ?? [])].map((s) => [s.version, s]));
    if (!initial) return { ...INITIAL, steps };
    const from = stop ? { ...initial, version: stop.from, view: stop.view, stepId: stop.stepId } : initial;
    return { ...INITIAL, ...restored(from, pageSteps), steps, loaded: true };
  });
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
  /** A stored board fetched while steps were being shown: taken once they are done. */
  const deferred = useRef<BoardHistory | null>(null);
  /** Fetches of the stored board by the order they were asked for: one that comes back after a newer one is dropped. */
  const asked = useRef(0);
  const answered = useRef(0);
  const fetchNewest = useCallback(async () => {
    const n = ++asked.current;
    const history = await fetchBoard(conversationId);
    if (n < answered.current) return "superseded" as const;
    answered.current = n;
    return history;
  }, [conversationId]);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  /**
   * What the steps shown still hold the board for (their sentence's reading time, their glows, the calm gap): the next
   * step waits for it, but a later part of the same step (shown action by action as the model wrote it) comes at once.
   */
  const owed = useRef<Promise<void>>(Promise.resolve());
  /** Whether what the steps shown hold the board for is over (so the next step starts without a wait). */
  const paid = useRef(true);
  /**
   * The id of each step shown, by version. A version is used again when the steps of a dropped answer are taken back
   * on the server, so a step at a version shown before, with another id, means the board shown is not the stored one.
   */
  const shownIds = useRef(new Map<number, string>(initial?.stepId ? [[initial.version, initial.stepId]] : []));
  /** The board shown has a step the server dropped: the stored board is fetched before the next step is drawn. */
  const stale = useRef(false);

  const pendingNow = () => queue.current.filter((s) => s.version > current.current.played);
  /** Whether a stored board is another than the one shown: another version, or the same version made by another step. */
  const differs = (history: BoardHistory) =>
    history.version !== current.current.played || (history.stepId !== null && history.stepId !== current.current.stepId);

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

  /** Shows a step and runs its motion; resolves to what it still holds the board for afterwards (`rest`). */
  const play = useCallback(
    async (step: BoardStep): Promise<{ rest: Promise<void> }> => {
      const signal = fast.current.signal;
      const before = current.current.view;
      const view = applyOps(before, step.ops);
      // A step's later part keeps its sub-goal and buttons; a new answer's first step clears them.
      const starts = step.n === 1 && !isContinuation(step);
      const valg = step.valg ? { version: step.version, options: step.valg } : starts ? null : current.current.valg;
      const heading = step.overskrift ?? (starts ? null : current.current.heading);
      for (const v of shownIds.current.keys()) if (v >= step.version) shownIds.current.delete(v);
      if (step.id) shownIds.current.set(step.version, step.id);
      if (signal.aborted) {
        update({ view, played: step.version, stepId: step.id ?? null, reveal: shown(before, step), valg, heading, pending: pendingNow() });
        return { rest: Promise.resolve() };
      }
      const reduced = prefersLessMotion();
      const read = sleep(step.si.trim() ? readMs(step.si) : 0, signal);
      const entered = new Promise<void>((done) => (entering.current = { ops: step.ops, before, done }));
      update({ view, played: step.version, stepId: step.id ?? null, reveal: shown(before, step), valg, heading, pending: pendingNow(), announce: "" });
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
          // The gap gets focus only when no input has it (never the student's message, never another gap, never on a
          // phone, where the keyboard would cover the board); it is always said.
          update({ announce: "Det er en luke på tavla. Skriv svaret ditt der." });
          const input = stage.current?.querySelector<HTMLInputElement>(`[data-gap="${CSS.escape(op.gap)}"] input`);
          const active = document.activeElement;
          const free = !active || active === document.body || (Boolean(stage.current?.contains(active)) && !editable(active));
          if (input && free && window.matchMedia("(pointer: fine)").matches) input.focus({ preventScroll: true });
        }
      }
      motionStore.set(null);
      return { rest: Promise.all(lasting).then(() => sleep(STEP_GAP_MS, signal)) };
    },
    [glow, update]
  );

  /** The stored board, drawn whole (no motion), with what each of its steps said; what it already holds is dropped. */
  const take = useCallback(
    (history: BoardHistory) => {
      const known = new Map(current.current.steps);
      for (const s of history.steps) known.set(s.version, s);
      queue.current = queue.current.filter((s) => s.version > history.version);
      // Which steps made the versions before it isn't known from a stored board: only the last one.
      shownIds.current = new Map(history.stepId ? [[history.version, history.stepId]] : []);
      update({ ...restored(history, known.values()), steps: known, loaded: true });
    },
    [update]
  );

  /** A stored board fetched while steps were shown, taken once they are done (and nothing waits in the queue). */
  const settleDeferred = useCallback(() => {
    const later = deferred.current;
    deferred.current = null;
    if (later && differs(later) && !queue.current.length) take(later);
  }, [take]);

  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    try {
      while (queue.current.length) {
        if (stale.current) {
          // A step of a dropped answer is on the board shown: the stored board, then the steps after it.
          stale.current = false;
          const history = await fetchNewest();
          if (history === "superseded") continue;
          if (!history) break;
          take(history);
          continue;
        }
        const step = queue.current[0];
        if (step.version <= current.current.played) {
          queue.current.shift();
          continue;
        }
        if (step.version !== current.current.played + 1) {
          // A step is missing (another device drew, or the board wasn't fetched yet): the stored board, not a guess.
          const history = await fetchNewest();
          if (history === "superseded") continue;
          if (!history || history.version < step.version - 1) break;
          take(history);
          continue;
        }
        // A new step waits until the one before has been read; a later part of the same step comes as it is written.
        if (!isContinuation(step) && !paid.current) {
          await owed.current;
          if (queue.current[0] !== step || step.version !== current.current.played + 1) continue;
        }
        if (stopsBefore(step) && !fast.current.signal.aborted) {
          update({ paused: true, pending: pendingNow(), announce: `Tavla venter. Trykk «Neste» for neste delmål: ${step.overskrift}.` });
          await new Promise<void>((resolve) => (proceed.current = resolve));
          proceed.current = null;
          update({ paused: false, announce: "" });
          // What waited behind the stop was dropped (drop), not let through.
          if (queue.current[0] !== step) continue;
        }
        queue.current.shift();
        const { rest } = await play(step);
        const debt = Promise.all([owed.current, rest]).then(() => {
          if (owed.current !== debt) return;
          paid.current = true;
          if (!running.current) settleDeferred();
        });
        owed.current = debt;
        paid.current = false;
      }
    } finally {
      running.current = false;
      if (paid.current) settleDeferred();
      update({ pending: pendingNow() });
    }
  }, [fetchNewest, play, settleDeferred, take, update]);

  /** A step from the stream: validated, queued in version order, and played when its turn comes. */
  const receive = useCallback(
    (raw: unknown) => {
      if (!enabled) return;
      const parsed = boardStepSchema.safeParse(raw);
      if (!parsed.success) return;
      const step = parsed.data;
      const queued = queue.current.find((s) => s.version === step.version);
      if (queued && (!step.id || queued.id === step.id)) return;
      if (step.version <= current.current.played) {
        // Shown already, unless another step made that version (the answer that drew it was dropped meanwhile).
        if (!step.id || shownIds.current.get(step.version) === step.id) return;
        stale.current = true;
      }
      queue.current = [...queue.current.filter((s) => s.version !== step.version), step].sort((a, b) => a.version - b.version);
      update({ pending: pendingNow(), steps: new Map(current.current.steps).set(step.version, summary(step)) });
      void run();
    },
    [enabled, run, update]
  );

  /** What the student pointed at, as the server found it: lit at once (2.4 s), as the tutor's glows are. */
  const light = useCallback((paths: readonly string[]) => paths.forEach((p) => glow(p)), [glow]);

  /** What the steps of a page of messages said (with the messages they go with): their sentences' colours. */
  const learn = useCallback(
    (steps: readonly StepSummary[] | undefined) => {
      const had = current.current.steps;
      const fresh = (steps ?? []).filter((s) => JSON.stringify(had.get(s.version)) !== JSON.stringify(s));
      if (!fresh.length) return;
      const known = new Map(had);
      for (const s of fresh) known.set(s.version, s);
      update({ steps: known });
    },
    [update]
  );

  /** «Neste»: on to the next sub-goal. */
  const next = useCallback(() => proceed.current?.(), []);

  /**
   * The student answered the task at a «Neste» stop: the steps waiting behind it led to that answer, and the server
   * took them away, so they are never drawn. The answer's step comes on top of the stored board, which is fetched.
   */
  const drop = useCallback(() => {
    queue.current = [];
    proceed.current?.();
    update({ paused: false, pending: [], announce: "" });
  }, [update]);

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

  /**
   * The board as stored: taken at once when nothing is playing, otherwise once the steps being shown are done, so it
   * never jumps under a step. What its steps said is known at once (the chat's sentences and colours).
   */
  const refresh = useCallback(async () => {
    if (!enabled) return;
    const history = await fetchNewest();
    if (history === "superseded") return;
    if (!history) return update({ loaded: true });
    const known = new Map(current.current.steps);
    for (const s of history.steps) known.set(s.version, s);
    // While steps are shown (or still being read), the stored board waits until they are done.
    if (running.current || !paid.current) {
      deferred.current = history;
      return update({ steps: known, loaded: true });
    }
    if (differs(history) || !current.current.loaded) take(history);
    else update({ steps: known, loaded: true });
    if (queue.current.length) void run();
  }, [enabled, fetchNewest, run, take, update]);

  // Restored with the conversation when the page had it; otherwise fetched now. At a stop, the rest waits in the queue.
  // The stop's steps are queued once: played, they are not queued again when the effect runs again.
  const resumed = useRef(false);
  useEffect(() => {
    if (!initial) void refresh();
    else if (stop && !resumed.current && !queue.current.length) {
      resumed.current = true;
      queue.current = [...stop.steps];
      void run();
    }
  }, [initial, refresh, stop, run]);

  // How far the student has seen the board, for a reload (seenOf).
  useEffect(() => {
    if (!enabled || !snap.loaded) return;
    try {
      window.localStorage.setItem(seenKey(conversationId), String(snap.played));
    } catch {
      // Private mode: a reload shows the board whole.
    }
  }, [conversationId, enabled, snap.loaded, snap.played]);

  useEffect(() => {
    const all = timers.current;
    const stop = fast;
    return () => {
      for (const t of all) clearTimeout(t);
      stop.current.abort();
      motionStore.set(null);
    };
  }, []);

  return useMemo(() => ({ snap, stage, receive, next, hurry, drop, refresh, learn, light }), [snap, receive, next, hurry, drop, refresh, learn, light]);
}

export type Player = ReturnType<typeof usePlayer>;
