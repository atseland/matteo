"use client";

/**
 * Free pointing on the board: wrap a `Canvas` in it. One pointer listener on the whole board finds what the student
 * means (hit.ts): a tap picks the smallest term under it, another tap on the same place widens the choice, a mouse
 * drag (or, on a touch screen, a drag after «Marker») takes what it goes round, a tap in a graph is a spot in the
 * plane, and a tap beside the maths says where. Under «Marker» taps tick one thing after another, confirmed with a
 * button, so several can be taken without dragging. The keyboard tree points at the same things. What was pointed at
 * is ringed at once and given to `onPoint` as a Tavlepeking (ids and relative places only); nothing is sent from here,
 * and hovering is never sent anywhere. The server resolves it against the stored board (lib/board/server/pointing.ts).
 * When the board takes away or rewrites what is pointed at, the pointing is dropped and `onPoint(null)` says so.
 */
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { BoardView } from "@/lib/board/content";
import { nodePhrase, pointingPhrase, spoken, type Phrase } from "@/lib/board/pointing/describe";
import { MAX_TARGETS, pathOf, targetOf, type Direction, type Tavlepeking } from "@/lib/board/pointing/schema";
import { chainOf, contentKey, graphKey, pointTree, type PointTree } from "@/lib/board/pointing/tree";
import type { Point, Rect } from "../geometry";
import { Chips, HereChips, PhraseText } from "./Chips";
import { hitScene, lassoScene, nearbyScene, nodeBox, readScene, type PointerKind } from "./hit";
import { KeyboardTree } from "./KeyboardTree";
import { markKeys, newMarkWords } from "./names";
import { PointLayer, useLayer, type Layered, type Place } from "./PointLayer";
import { snapped, spotAt, type Spot } from "./spot";
import "katex/dist/katex.min.css";
import "./pointing.css";

export type PointVia = "mus" | "berøring" | "penn" | "tastatur" | "brikke" | "lasso";

export type PointSelection = {
  /** What is sent (validated by tavlepekingSchema; the server looks every target up again). */
  pointing: Tavlepeking;
  /** «Peker på …»: pieces to typeset (PhraseText) and plain words, for the student's bubble. */
  phrase: Phrase;
  label: string;
  /** The targets' paths. */
  paths: string[];
  /** The smallest thing hit, before the choice was widened. */
  hit: string;
  via: PointVia;
};

export type PointingProps = {
  /** The board the canvas inside draws, and the step that made it: its version and id (BoardStep). */
  view: BoardView;
  version: number;
  stepId: string;
  /** Called each time the student points, changes the choice or closes it (null), and when the board drops it. */
  onPoint: (selection: PointSelection | null) => void;
  children: ReactNode;
  disabled?: boolean;
  /** Says new marks aloud (aria-live). Off if the caller says them itself. */
  announceMarks?: boolean;
  /** When it changes, what is pointed at is let go without a word (the caller has sent it with a question). */
  resetKey?: number;
  /**
   * Where the bar with «Marker», «Peker på …» and the chips stands: a place the caller keeps outside what scrolls the
   * board (null until it is there). Without one it stands under the board. It never lies over the board.
   */
  dock?: HTMLElement | null;
};

type Choice =
  | { kind: "node"; path: string; base: string; at?: Point; rel?: { fx: number; fy: number } }
  | { kind: "multi"; paths: string[] }
  | { kind: "empty"; paths: string[]; direction: Direction; rel: { fx: number; fy: number } }
  | { kind: "spot"; spot: Spot };

/** Something ticked before a pointing of several is confirmed; `was` is what it held when ticked. */
type Ticked = { path: string; was: string; spot?: Spot };

/** A tap is shorter than this and moves less than this; anything longer that moves is a drag. */
const TAP_MOVE = 10;
const TAP_MS = 500;
/** Two taps nearer than this on the same thing widen the choice. */
const SAME_PLACE = 24;
/** A drag along a line has next to no height: the lasso is at least this thick. */
const LASSO_MIN = 16;

const CONTROLS = "input, textarea, select, button, a[href], label, form, summary, [data-nopoint]";
const isControl = (target: EventTarget | null) => target instanceof Element && target.closest(CONTROLS) !== null;

const round = (v: number) => Number(v.toFixed(3));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const kindOf = (pointerType: string): PointerKind => (pointerType === "touch" || pointerType === "pen" ? pointerType : "mouse");
const VIA: Record<PointerKind, PointVia> = { mouse: "mus", touch: "berøring", pen: "penn" };

/** A spot as it is kept and sent, without what else lay within its reach. */
const bare = ({ graf, x, y, sti, flate }: Spot): Spot => ({ graf, x, y, ...(sti ? { sti } : {}), ...(flate ? { flate } : {}) });
/** A tapped spot as a pointing at one of the objects within its reach. */
const spotFor = (spot: Spot, sti: string) => bare({ ...spot, sti });

function pointingFor(choice: Choice, versjon: number, steg: string): Tavlepeking {
  const base = { kind: "pointer", target: "tavle2", versjon, steg } as const;
  switch (choice.kind) {
    case "node":
      return { ...base, mål: [targetOf(choice.path)], ...(choice.rel ? { rel: choice.rel } : {}) };
    case "multi":
      return { ...base, mål: choice.paths.map(targetOf) };
    case "empty":
      return { ...base, mål: choice.paths.map(targetOf), retning: choice.direction, rel: choice.rel };
    case "spot": {
      const { graf, x, y, sti, flate } = choice.spot;
      return { ...base, mål: [sti ? targetOf(sti) : { id: graf }], plan: { graf, x, y, ...(flate ? { flate } : {}) } };
    }
  }
}

const pathsOf = (choice: Choice) => (choice.kind === "node" ? [choice.path] : choice.kind === "spot" ? [choice.spot.sti ?? choice.spot.graf] : choice.paths);

function placesOf(choice: Choice | null): Place[] {
  if (!choice) return [];
  if (choice.kind === "spot") return [choice.spot];
  if (choice.kind === "empty") return [{ field: choice.paths[0].split(".")[0], ...choice.rel }];
  return pathsOf(choice).map((path) => ({ path }));
}

/** What a choice holds, as the board shows it; null when part of it is gone. */
function holds(tree: PointTree, choice: Choice): string | null {
  const keys = pathsOf(choice).map((p) => contentKey(tree, p));
  if (choice.kind === "spot") keys.push(graphKey(tree, choice.spot.graf));
  return keys.includes(null) ? null : keys.join("\n");
}

/** The line, row or field that a tap in the empty space beside a node is placed against. */
function anchorOf(tree: PointTree, path: string): string {
  const node = tree.nodes.get(path)!;
  if (node.line) return node.line.view.id;
  return node.kind === "celle" || node.kind === "fortegn" ? node.parent! : node.kind === "grafobjekt" ? node.field : path;
}

/** Where beside a box (px away) the keyboard's empty space is taken to be, and where that is by default in a field. */
const BESIDE = 16;
const SIDE_REL: Record<Direction, { fx: number; fy: number }> = { over: { fx: 0.5, fy: 0 }, under: { fx: 0.5, fy: 1 }, venstre: { fx: 0, fy: 0.5 }, høyre: { fx: 1, fy: 0.5 } };
const besideBox = (r: Rect, side: Direction): Point =>
  side === "over" || side === "under"
    ? { x: r.x + r.w / 2, y: side === "over" ? r.y - BESIDE : r.y + r.h + BESIDE }
    : { x: side === "venstre" ? r.x - BESIDE : r.x + r.w + BESIDE, y: r.y + r.h / 2 };

/** Scrolls a part of the board into view if it is out of it: the room the bar takes may have pushed it out. */
function reveal(el: Element | null) {
  if (!(el instanceof HTMLElement) && !(el instanceof SVGElement)) return;
  if (typeof el.scrollIntoView !== "function") return;
  // Clear of a row of the board's own controls at the bottom («Neste»).
  el.style.scrollMarginBlock = "48px 72px";
  el.scrollIntoView({ block: "nearest", inline: "nearest" });
  el.style.scrollMarginBlock = "";
}

export function Pointing({ view, version, stepId, onPoint, children, disabled = false, announceMarks = true, resetKey = 0, dock }: PointingProps) {
  const tree = useMemo(() => pointTree(view), [view]);
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  // A chip pressed with the keyboard may move to another row; the focus goes with it.
  const refocus = useRef<string | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [chosen, setChosen] = useState<{ choice: Choice; was: string } | null>(null);
  const [ticked, setTicked] = useState<Ticked[]>([]);
  // What lay where the last tap under «Marker» landed.
  const [here, setHere] = useState<{ paths: string[]; spot?: Spot & { near: string[] } } | null>(null);
  const [hover, setHover] = useState<Place | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [placed, setPlaced] = useState<{ spot: Spot; was: string } | null>(null);
  const [marking, setMarking] = useState(false);
  const [lasso, setLasso] = useState<Rect | null>(null);
  const [said, setSaid] = useState({ n: 0, text: "" });
  const say = useCallback((text: string) => setSaid((s) => ({ n: s.n + 1, text })), []);

  // Sent with a question: the caller lets it go.
  const [reset, setReset] = useState(resetKey);
  if (reset !== resetKey) {
    setReset(resetKey);
    setChosen(null);
    setTicked([]);
    setHere(null);
    setPlaced(null);
  }

  // What the board has taken away or rewritten is not what was pointed at: it is dropped for good (the same path may
  // come to hold something else), and the caller is told.
  const [lost, setLost] = useState(0);
  if (chosen && holds(tree, chosen.choice) !== chosen.was) {
    setChosen(null);
    setHere(null);
    setLost(lost + 1);
    say("Det du pekte på, er endret på tavla.");
  }
  if (ticked.some((m) => contentKey(tree, m.path) !== m.was)) {
    setTicked(ticked.filter((m) => contentKey(tree, m.path) === m.was));
    setHere(null);
  }
  if (placed && graphKey(tree, placed.spot.graf) !== placed.was) setPlaced(null);
  const tellLost = useEffectEvent(() => onPoint(null));
  useEffect(() => {
    if (lost) tellLost();
  }, [lost]);

  const [marks, setMarks] = useState(() => ({ view, seen: markKeys(view), n: 0, text: "" }));
  if (marks.view !== view) {
    const text = newMarkWords(view, marks.seen);
    // A redraw without new marks leaves what was said standing.
    setMarks({ view, seen: markKeys(view), n: text ? marks.n + 1 : marks.n, text: text || marks.text });
  }

  const choice = chosen && holds(tree, chosen.choice) === chosen.was ? chosen.choice : null;
  const basket = ticked.filter((m) => contentKey(tree, m.path) === m.was);
  const kept = basket.map((m) => m.path);
  const marker = placed && graphKey(tree, placed.spot.graf) === placed.was ? placed.spot : null;
  // «Her» belongs to the marking, or to a spot where a graph's objects crowd.
  const offered = here && (marking || (here.spot && chosen)) ? here.paths.filter((p) => tree.nodes.has(p)) : [];
  // How the ticked things were ticked.
  const tickedBy = useRef<PointVia>("mus");

  const drag = useRef<{ id: number; x: number; y: number; t: number; kind: PointerKind; lasso: boolean; moved: boolean; dragging: boolean; box: [number, number, number, number] } | null>(null);
  const hovering = useRef(0);
  useEffect(() => () => cancelAnimationFrame(hovering.current), []);

  const layered: Layered = {
    selected: placesOf(choice?.kind === "spot" ? { kind: "spot", spot: snapped(tree, choice.spot) } : choice),
    hover,
    focus: marker ?? (focus && tree.nodes.has(focus) ? { path: focus } : null),
    marked: kept.map((path) => ({ path })),
  };
  const drawn = useLayer(stage, tree, layered);

  const choose = (next: Choice, via: PointVia) => {
    const pointing = pointingFor(next, version, stepId);
    const phrase = pointingPhrase(tree, pointing);
    const label = spoken(phrase);
    setChosen({ choice: next, was: holds(tree, next)! });
    setTicked([]);
    setHere(null);
    setHover(null);
    say(`Du peker på ${label}.`);
    const paths = pointing.mål.map(pathOf);
    onPoint({ pointing, phrase, label, paths, hit: next.kind === "node" ? next.base : paths[0], via });
  };

  /** A focus in the bar goes back to the keyboard's place on the board when what it stood on goes away. */
  const leaveBar = () => {
    if (bar.current?.contains(document.activeElement)) root.current?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]')?.focus({ preventScroll: true });
  };

  const clear = () => {
    if (!choice) return;
    leaveBar();
    setChosen(null);
    setHere(null);
    say("Du peker ikke på noe lenger.");
    onPoint(null);
  };

  const setMarkMode = (on: boolean) => {
    setMarking(on);
    setTicked([]);
    setHere(null);
    say(on ? "Marker er på: trykk på det du vil ha med, ett om gangen, eller dra rundt det." : "Marker er av.");
  };

  /** Ticks a thing, or takes the tick off it. */
  const tick = (path: string, via: PointVia, spot?: Spot) => {
    const has = basket.some((m) => m.path === path);
    if (!has && basket.length >= MAX_TARGETS) return say(`Du kan merke høyst ${MAX_TARGETS}.`);
    const next = has ? basket.filter((m) => m.path !== path) : [...basket, { path, was: contentKey(tree, path)!, ...(spot ? { spot } : {}) }];
    tickedBy.current = via;
    setTicked(next);
    say(`${has ? "Ikke merket" : "Merket"}: ${spoken(nodePhrase(tree, path))}. ${next.length} merket.`);
  };

  /** Points at what is ticked. */
  const confirm = () => {
    if (!basket.length) return;
    const [one] = basket;
    const next: Choice = basket.length > 1 ? { kind: "multi", paths: basket.map((m) => m.path) } : one.spot ? { kind: "spot", spot: one.spot } : { kind: "node", path: one.path, base: one.path };
    if (bar.current?.contains(document.activeElement)) refocus.current = one.path;
    setMarking(false);
    choose(next, tickedBy.current);
  };

  useEffect(() => {
    const path = refocus.current;
    refocus.current = null;
    if (!path) return;
    const chip = bar.current?.querySelector<HTMLElement>(`[data-chip="${path}"]`) ?? bar.current?.querySelector<HTMLElement>(".peking-lukk");
    chip?.focus({ preventScroll: true });
  }, [chosen]);

  // A new choice mustn't be pushed out of sight by the bar that comes with it.
  const first = kept.at(-1) ?? (choice ? pathsOf(choice)[0] : null);
  useEffect(() => {
    if (!first || !stage.current) return;
    reveal(stage.current.querySelector(`[data-t="${first}"], [data-obj="${first}"]`));
  }, [first]);
  useEffect(() => {
    if (!focus || !stage.current) return;
    reveal(stage.current.querySelector(`[data-t="${focus}"], [data-obj="${focus}"]`));
  }, [focus]);

  const origin = () => {
    const r = stage.current!.getBoundingClientRect();
    return { left: r.left, top: r.top };
  };

  const hitAt = (clientX: number, clientY: number, kind: PointerKind) => {
    const o = origin();
    const p = { x: clientX - o.left, y: clientY - o.top };
    return { p, o, hit: hitScene(readScene(stage.current!, tree, o), p, kind) };
  };

  /** A tap under «Marker»: ticks what it hits, and offers what lies close to it. */
  const markTap = (clientX: number, clientY: number, kind: PointerKind) => {
    const spot = spotAt(stage.current!, tree, clientX, clientY);
    if (spot) {
      const path = spot.sti ?? spot.graf;
      setHere({ paths: [...new Set([path, ...spot.near, spot.graf])].slice(0, 6), spot });
      return tick(path, VIA[kind], bare(spot));
    }
    const o = origin();
    const p = { x: clientX - o.left, y: clientY - o.top };
    const scene = readScene(stage.current!, tree, o);
    const hit = hitScene(scene, p, kind);
    if (hit?.kind !== "target") {
      setHere(null);
      return say("Det er ingenting å merke der.");
    }
    setHere({ paths: nearbyScene(scene, p, hit.path) });
    tick(hit.path, VIA[kind]);
  };

  /** The next wider thing than the one chosen, when the same place is tapped again. */
  const widened = (path: string, p: Point) => {
    if (choice?.kind !== "node" || choice.base !== path || !choice.at || Math.hypot(choice.at.x - p.x, choice.at.y - p.y) > SAME_PLACE) return path;
    const chain = chainOf(tree, path);
    return chain[(chain.indexOf(choice.path) + 1) % chain.length];
  };

  const tap = (clientX: number, clientY: number, kind: PointerKind) => {
    if (marking) return markTap(clientX, clientY, kind);
    const spot = spotAt(stage.current!, tree, clientX, clientY);
    if (spot) {
      // Where a graph's objects crowd, each of them is also a choice of its own.
      choose({ kind: "spot", spot: bare(spot) }, VIA[kind]);
      // The graph as a whole is one more of those choices, in the same row.
      return setHere(spot.near.length > 1 ? { paths: [...spot.near.slice(0, 5), spot.graf], spot } : null);
    }
    const { p, o, hit } = hitAt(clientX, clientY, kind);
    if (!hit) return;
    if (hit.kind === "empty") return choose({ kind: "empty", paths: hit.paths, direction: hit.direction, rel: hit.rel }, VIA[kind]);
    const path = widened(hit.path, p);
    const box = nodeBox(stage.current!, tree, path, o);
    const rel = box ? { fx: round(clamp((p.x - box.x) / (box.w || 1), 0, 1)), fy: round(clamp((p.y - box.y) / (box.h || 1), 0, 1)) } : undefined;
    choose({ kind: "node", path, base: hit.path, at: p, rel }, VIA[kind]);
  };

  /** What a click would choose, under a mouse. Only drawn. */
  const hoverAt = (clientX: number, clientY: number) => {
    cancelAnimationFrame(hovering.current);
    hovering.current = requestAnimationFrame(() => {
      if (!stage.current) return;
      const spot = spotAt(stage.current, tree, clientX, clientY);
      if (spot) return setHover(spot.sti ? snapped(tree, spot) : null);
      const { p, hit } = hitAt(clientX, clientY, "mouse");
      setHover(hit?.kind === "target" ? { path: marking ? hit.path : widened(hit.path, p) } : null);
    });
  };

  const lassoRect = ([x0, y0, x1, y1]: [number, number, number, number]): Rect => {
    const o = origin();
    const w = Math.max(x1 - x0, LASSO_MIN);
    const h = Math.max(y1 - y0, LASSO_MIN);
    return { x: (x0 + x1) / 2 - w / 2 - o.left, y: (y0 + y1) / 2 - h / 2 - o.top, w, h };
  };

  const end = () => {
    drag.current = null;
    setLasso(null);
  };

  const handlers = {
    onPointerDown: (e: ReactPointerEvent) => {
      end();
      if (!e.isPrimary || e.button !== 0 || isControl(e.target)) return;
      const kind = kindOf(e.pointerType);
      cancelAnimationFrame(hovering.current);
      setHover(null);
      // A finger's drag is a lasso only under «Marker», and only until taps have begun to mark: then it scrolls.
      const lassoes = kind === "mouse" || (marking && !basket.length);
      drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, kind, lasso: lassoes, moved: false, dragging: false, box: [e.clientX, e.clientY, e.clientX, e.clientY] };
    },
    onPointerMove: (e: ReactPointerEvent) => {
      const d = drag.current;
      if (!d) {
        if (e.pointerType === "mouse" && !e.buttons && !isControl(e.target)) hoverAt(e.clientX, e.clientY);
        return;
      }
      if (d.id !== e.pointerId) return;
      d.box = [Math.min(d.box[0], e.clientX), Math.min(d.box[1], e.clientY), Math.max(d.box[2], e.clientX), Math.max(d.box[3], e.clientY)];
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > TAP_MOVE) d.moved = true;
      if (!d.moved || !d.lasso) return;
      if (!d.dragging) {
        d.dragging = true;
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }
      e.preventDefault();
      setLasso(lassoRect(d.box));
    },
    onPointerUp: (e: ReactPointerEvent) => {
      const d = drag.current;
      if (!d || d.id !== e.pointerId) return;
      end();
      if (d.dragging) {
        const paths = lassoScene(readScene(stage.current!, tree, origin()), tree, lassoRect(d.box));
        if (marking && basket.length) {
          // With things ticked already, a ring adds to them.
          const added = paths.filter((p) => !kept.includes(p)).slice(0, MAX_TARGETS - basket.length);
          tickedBy.current = "lasso";
          setTicked([...basket, ...added.map((path) => ({ path, was: contentKey(tree, path)! }))]);
          setHere(null);
          return say(`${basket.length + added.length} merket.`);
        }
        // One lasso at a time: the finger scrolls the board again afterwards.
        setMarking(false);
        if (paths.length === 1) choose({ kind: "node", path: paths[0], base: paths[0] }, "lasso");
        else if (paths.length) choose({ kind: "multi", paths }, "lasso");
        else say("Ringen traff ingenting.");
      } else if (!d.moved && e.timeStamp - d.t <= TAP_MS && !isControl(e.target)) tap(e.clientX, e.clientY, d.kind);
    },
    // A touch that turned into scrolling.
    onPointerCancel: end,
    onPointerLeave: () => {
      cancelAnimationFrame(hovering.current);
      setHover(null);
    },
  };

  /** Empty space on a side of a node, for the keyboard: as a tap just beyond that side of its line. */
  const beside = (path: string, direction: Direction) => {
    const anchor = anchorOf(tree, path);
    let rel = SIDE_REL[direction];
    if (stage.current) {
      const o = origin();
      const box = nodeBox(stage.current, tree, anchor, o);
      const field = nodeBox(stage.current, tree, anchor.split(".")[0], o);
      if (box && field) {
        const p = besideBox(box, direction);
        rel = { fx: round(clamp((p.x - field.x) / (field.w || 1), 0, 1)), fy: round(clamp((p.y - field.y) / (field.h || 1), 0, 1)) };
      }
    }
    choose({ kind: "empty", paths: [anchor], direction, rel }, "tastatur");
  };

  /** A chip under «Her»: another of the things where the tap landed. */
  const offer = (path: string) => {
    const spot = here?.spot?.near.includes(path) ? spotFor(here.spot, path) : undefined;
    if (marking) return tick(path, "brikke", spot);
    if (bar.current?.contains(document.activeElement)) refocus.current = path;
    const kept = here;
    choose(spot ? { kind: "spot", spot } : { kind: "node", path, base: path }, "brikke");
    setHere(kept);
  };

  const pick = (path: string, base: string) => {
    if (bar.current?.contains(document.activeElement)) refocus.current = path;
    choose({ kind: "node", path, base: chainOf(tree, base).includes(path) ? base : path }, "brikke");
  };
  const chips =
    choice?.kind === "node"
      ? { selected: choice.path, base: choice.base, current: true }
      : choice?.kind === "empty"
        ? { selected: choice.paths[0], base: choice.paths[0], current: false }
        : choice?.kind === "spot" && choice.spot.sti
          ? { selected: choice.spot.sti, base: choice.spot.sti, current: false }
          : null;

  /** The bar: under the board, or in the caller's dock. */
  const lines = !disabled && (
    <div ref={bar} className="peking-linje lerret-farger" data-open={choice || focus || marking || basket.length ? "" : undefined}>
      <div className="peking-topp">
        <button type="button" className="peking-brikke peking-marker" aria-pressed={marking} onClick={() => setMarkMode(!marking)}>
          <MarkerIcon />
          Marker
        </button>
        <p className="peking-hva">
          {marker && Number.isFinite(marker.y) ? (
            <>
              Markøren: <PhraseText phrase={pointingPhrase(tree, pointingFor({ kind: "spot", spot: marker }, version, stepId))} />. Enter peker.
            </>
          ) : basket.length ? (
            `${basket.length} merket.`
          ) : marking ? (
            "Trykk på det du vil ha med, eller dra rundt det."
          ) : choice ? (
            <>
              Peker på <PhraseText phrase={pointingPhrase(tree, pointingFor(choice, version, stepId))} />
            </>
          ) : null}
          {!marker && focus && tree.nodes.has(focus) && !(choice && pathsOf(choice).includes(focus)) && (
            <span className="peking-hint">
              Enter peker på <PhraseText phrase={nodePhrase(tree, focus)} />. Mellomrom merker flere, Shift og pil peker ved siden av.
            </span>
          )}
        </p>
        {choice && !marking && (
          <button type="button" className="peking-brikke peking-lukk" aria-label="Slutt å peke" onClick={clear}>
            <span aria-hidden="true">×</span>
          </button>
        )}
      </div>
      {basket.length > 0 && (
        <div className="peking-rad">
          <button type="button" className="peking-brikke peking-bekreft" onClick={confirm}>
            {basket.length === 1 ? "Pek på den merkede" : `Pek på de ${basket.length} merkede`}
          </button>
        </div>
      )}
      {offered.length > 0 && <HereChips tree={tree} paths={offered} chosen={marking ? kept : choice ? pathsOf(choice) : []} onPick={offer} />}
      {chips && !marking && <Chips tree={tree} {...chips} offered={offered} onPick={(path) => pick(path, chips.base)} />}
    </div>
  );

  return (
    <div
      ref={root}
      className="peking"
      data-marking={(!disabled && marking) || undefined}
      data-basket={(!disabled && marking && basket.length > 0) || undefined}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented || (e.target instanceof Element && e.target.matches("input, textarea"))) return;
        if (marking || basket.length) {
          leaveBar();
          setMarkMode(false);
        } else clear();
      }}
    >
      {/* The canvas keeps its place in the document whether pointing is on or off, so nothing in it is made anew. */}
      {!disabled && (
        <KeyboardTree
          tree={tree}
          selected={choice ? pathsOf(choice) : []}
          marked={kept}
          onMarked={(paths) => {
            tickedBy.current = "tastatur";
            setTicked(paths.map((path) => basket.find((m) => m.path === path) ?? { path, was: contentKey(tree, path)! }));
          }}
          onPoint={(paths) => choose(paths.length === 1 ? { kind: "node", path: paths[0], base: paths[0] } : { kind: "multi", paths }, "tastatur")}
          onSpot={(spot) => choose({ kind: "spot", spot }, "tastatur")}
          onBeside={beside}
          onFocusNode={setFocus}
          onMarker={(spot) => setPlaced(spot ? { spot, was: graphKey(tree, spot.graf)! } : null)}
          onEscape={clear}
          say={say}
        />
      )}
      <div ref={stage} className="peking-scene" data-over={!disabled && hover ? "" : undefined} {...(disabled ? {} : handlers)}>
        {children}
        {!disabled && <PointLayer drawn={drawn} lasso={lasso} />}
      </div>
      {dock === undefined ? lines : dock && lines && createPortal(lines, dock)}
      <p className="sr-only" aria-live="polite" data-testid="peking-sagt">
        <span key={said.n}>{said.text}</span>
      </p>
      {announceMarks && (
        <p className="sr-only" aria-live="polite" data-testid="peking-merker">
          <span key={marks.n}>{marks.text}</span>
        </p>
      )}
    </div>
  );
}

function MarkerIcon() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray="4 3">
      <ellipse cx="12" cy="12" rx="10" ry="8" />
    </svg>
  );
}
