"use client";

/**
 * Free pointing on the board: wrap a `Canvas` in it. One pointer listener on the whole board finds what the student
 * means (hit.ts): a tap picks the smallest term under it, another tap on the same place widens the choice, a mouse
 * drag (or, on a touch screen, a drag after «Marker») takes what it goes round, a tap in a graph is a spot in the
 * plane, and a tap beside the maths says where. The keyboard tree points at the same things. What was pointed at is
 * ringed at once and given to `onPoint` as a Tavlepeking (ids and relative places only); nothing is sent from here,
 * and hovering is never sent anywhere. The server resolves it against the stored board (lib/board/server/pointing.ts).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { BoardView } from "@/lib/board/content";
import { nodePhrase, pointingPhrase, spoken, type Phrase } from "@/lib/board/pointing/describe";
import { picksAt, curveAt, type GraphView } from "@/lib/board/pointing/graph";
import { pathOf, targetOf, type Direction, type Tavlepeking } from "@/lib/board/pointing/schema";
import { chainOf, pointTree, type PointTree } from "@/lib/board/pointing/tree";
import type { Point, Rect } from "../geometry";
import { Chips, PhraseText } from "./Chips";
import { hitScene, lassoScene, nodeBox, readScene, type PointerKind } from "./hit";
import { KeyboardTree, type Spot } from "./KeyboardTree";
import { markKeys, newMarkWords } from "./names";
import { planeOf } from "./plot";
import { PointLayer, useLayer, type Layered, type Place } from "./PointLayer";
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
  /** The board the canvas inside draws, and its version (BoardStep.version). */
  view: BoardView;
  version: number;
  /** Called each time the student points, changes the choice or closes it (null). */
  onPoint: (selection: PointSelection | null) => void;
  children: ReactNode;
  disabled?: boolean;
  /** Says new marks aloud (aria-live). Off if the caller says them itself. */
  announceMarks?: boolean;
};

type Choice =
  | { kind: "node"; path: string; base: string; at?: Point; rel?: { fx: number; fy: number } }
  | { kind: "multi"; paths: string[] }
  | { kind: "empty"; paths: string[]; direction: Direction; rel: { fx: number; fy: number } }
  | { kind: "spot"; spot: Spot };

/** A tap is shorter than this and moves less than this; anything longer that moves is a drag. */
const TAP_MOVE = 10;
const TAP_MS = 500;
/** Two taps nearer than this on the same thing widen the choice. */
const SAME_PLACE = 24;
/** A drag along a line has next to no height: the lasso is at least this thick. */
const LASSO_MIN = 16;

const CONTROLS = "input, textarea, select, button, a[href], label, form, summary, [data-nopoint]";
const isControl = (target: EventTarget | null) => target instanceof Element && target.closest(CONTROLS) !== null;

const round = (v: number, digits = 3) => Number(v.toFixed(digits));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const kindOf = (pointerType: string): PointerKind => (pointerType === "touch" || pointerType === "pen" ? pointerType : "mouse");
const VIA: Record<PointerKind, PointVia> = { mouse: "mus", touch: "berøring", pen: "penn" };

function pointingFor(choice: Choice, versjon: number): Tavlepeking {
  const base = { kind: "pointer", target: "tavle2", versjon } as const;
  switch (choice.kind) {
    case "node":
      return { ...base, mål: [targetOf(choice.path)], ...(choice.rel ? { rel: choice.rel } : {}) };
    case "multi":
      return { ...base, mål: choice.paths.map(targetOf) };
    case "empty":
      return { ...base, mål: choice.paths.map(targetOf), retning: choice.direction, rel: choice.rel };
    case "spot": {
      const { graf, x, y, sti } = choice.spot;
      return { ...base, mål: [sti ? targetOf(sti) : { id: graf }], plan: { graf, x: round(x, 4), y: round(y, 4) } };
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

/** What a tap or a hovering mouse at a point of the screen is in a graph, if it is in one's plot. */
function spotAt(stage: Element, tree: PointTree, clientX: number, clientY: number): Spot | null {
  for (const svg of stage.querySelectorAll(".lerret svg[data-plot]")) {
    const graph = tree.view.fields.find((f): f is GraphView => f.kind === "graf" && f.id === svg.getAttribute("data-plot"));
    const box = svg.getBoundingClientRect();
    if (!graph || clientX < box.left || clientX > box.right || clientY < box.top || clientY > box.bottom) continue;
    const plane = planeOf(svg, graph);
    if (!plane) continue;
    const raw = plane.toPlane(clientX, clientY);
    const at = { x: clamp(raw.x, Math.min(...graph.x), Math.max(...graph.x)), y: clamp(raw.y, Math.min(...graph.y), Math.max(...graph.y)) };
    const pick = picksAt(graph, at, plane.scale)[0];
    return { graf: graph.id, ...at, ...(pick ? { sti: pick.path } : {}) };
  }
  return null;
}

/** Where a spot's ring is drawn: on the point or curve it is on. */
function snapped(tree: PointTree, spot: Spot): Spot {
  const graph = tree.view.fields.find((f): f is GraphView => f.id === spot.graf && f.kind === "graf");
  const node = spot.sti ? tree.nodes.get(spot.sti) : undefined;
  if (!graph || node?.kind !== "grafobjekt") return spot;
  const o = graph.objects[node.col!];
  if (o.kind === "punkt" || o.kind === "hull") return { ...spot, x: o.x, y: o.y };
  const on = o.kind === "kurve" ? curveAt(graph, o.id, spot.x) : null;
  return on ? { ...spot, y: on.y } : spot;
}

/** Scrolls a part of the board into view if it is out of it, or under the bar at the bottom. */
function reveal(el: Element | null, below: number) {
  if (!(el instanceof HTMLElement) && !(el instanceof SVGElement)) return;
  if (typeof el.scrollIntoView !== "function") return;
  el.style.scrollMarginBlock = `64px ${below + 16}px`;
  el.scrollIntoView({ block: "nearest", inline: "nearest" });
  el.style.scrollMarginBlock = "";
}

export function Pointing({ view, version, onPoint, children, disabled = false, announceMarks = true }: PointingProps) {
  const tree = useMemo(() => pointTree(view), [view]);
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  // A chip pressed with the keyboard may move to another row; the focus goes with it.
  const refocus = useRef<string | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [chosen, setChosen] = useState<Choice | null>(null);
  const [marked, setMarked] = useState<string[]>([]);
  const [hover, setHover] = useState<Place | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [marker, setMarker] = useState<Spot | null>(null);
  const [marking, setMarking] = useState(false);
  const [lasso, setLasso] = useState<Rect | null>(null);
  const [said, setSaid] = useState({ n: 0, text: "" });
  const [marks, setMarks] = useState(() => ({ view, seen: markKeys(view), n: 0, text: "" }));
  if (marks.view !== view) {
    const text = newMarkWords(view, marks.seen);
    // A redraw without new marks leaves what was said standing.
    setMarks({ view, seen: markKeys(view), n: text ? marks.n + 1 : marks.n, text: text || marks.text });
  }

  // A choice whose target has left the board is gone with it.
  const choice = chosen && pathsOf(chosen).every((p) => tree.nodes.has(p)) ? chosen : null;
  const kept = marked.filter((p) => tree.nodes.has(p));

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

  const say = useCallback((text: string) => setSaid((s) => ({ n: s.n + 1, text })), []);

  const choose = (next: Choice, via: PointVia) => {
    const pointing = pointingFor(next, version);
    const phrase = pointingPhrase(tree, pointing);
    const label = spoken(phrase);
    setChosen(next);
    setMarked([]);
    setHover(null);
    say(`Du peker på ${label}.`);
    const paths = pointing.mål.map(pathOf);
    onPoint({ pointing, phrase, label, paths, hit: next.kind === "node" ? next.base : paths[0], via });
  };

  const clear = () => {
    if (!choice) return;
    // The bar goes away: a focus in it goes back to the keyboard's place on the board.
    if (bar.current?.contains(document.activeElement)) root.current?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]')?.focus({ preventScroll: true });
    setChosen(null);
    say("Du peker ikke på noe lenger.");
    onPoint(null);
  };

  useEffect(() => {
    const path = refocus.current;
    refocus.current = null;
    if (path) bar.current?.querySelector<HTMLElement>(`[data-chip="${path}"]`)?.focus({ preventScroll: true });
  }, [chosen]);

  // A new choice mustn't end up under the bar that comes with it.
  const first = choice ? pathsOf(choice)[0] : null;
  useEffect(() => {
    if (!first || !stage.current) return;
    reveal(stage.current.querySelector(`[data-t="${first}"], [data-obj="${first}"]`), bar.current?.offsetHeight ?? 0);
  }, [first]);
  useEffect(() => {
    if (!focus || !stage.current) return;
    reveal(stage.current.querySelector(`[data-t="${focus}"], [data-obj="${focus}"]`), bar.current?.offsetHeight ?? 0);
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

  /** The next wider thing than the one chosen, when the same place is tapped again. */
  const widened = (path: string, p: Point) => {
    if (choice?.kind !== "node" || choice.base !== path || !choice.at || Math.hypot(choice.at.x - p.x, choice.at.y - p.y) > SAME_PLACE) return path;
    const chain = chainOf(tree, path);
    return chain[(chain.indexOf(choice.path) + 1) % chain.length];
  };

  const tap = (clientX: number, clientY: number, kind: PointerKind) => {
    const spot = spotAt(stage.current!, tree, clientX, clientY);
    if (spot) return choose({ kind: "spot", spot }, VIA[kind]);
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
      setHover(hit?.kind === "target" ? { path: widened(hit.path, p) } : null);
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
      drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, kind, lasso: kind === "mouse" || marking, moved: false, dragging: false, box: [e.clientX, e.clientY, e.clientX, e.clientY] };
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

  return (
    <div
      ref={root}
      className="peking"
      data-marking={(!disabled && marking) || undefined}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented && !(e.target instanceof Element && e.target.matches("input, textarea"))) clear();
      }}
    >
      {/* The canvas keeps its place in the document whether pointing is on or off, so nothing in it is made anew. */}
      {!disabled && (
        <KeyboardTree
          tree={tree}
          selected={choice ? pathsOf(choice) : []}
          marked={kept}
          onMarked={setMarked}
          onPoint={(paths) => choose(paths.length === 1 ? { kind: "node", path: paths[0], base: paths[0] } : { kind: "multi", paths }, "tastatur")}
          onSpot={(spot) => choose({ kind: "spot", spot }, "tastatur")}
          onFocusNode={setFocus}
          onMarker={setMarker}
          onEscape={clear}
          say={say}
        />
      )}
      <div ref={stage} className="peking-scene" data-over={!disabled && hover ? "" : undefined} {...(disabled ? {} : handlers)}>
        {children}
        {!disabled && <PointLayer drawn={drawn} lasso={lasso} />}
      </div>
      {!disabled && (
        <div ref={bar} className="peking-linje" data-open={choice || focus || marking ? "" : undefined}>
          <div className="peking-topp">
            <button
              type="button"
              className="peking-brikke peking-marker"
              aria-pressed={marking}
              onClick={() => {
                setMarking(!marking);
                say(marking ? "Marker er av." : "Marker er på: dra rundt det du lurer på.");
              }}
            >
              <MarkerIcon />
              Marker
            </button>
            <p className="peking-hva">
              {marking ? (
                "Dra rundt det du lurer på."
              ) : marker && Number.isFinite(marker.y) ? (
                <>
                  Markøren: <PhraseText phrase={pointingPhrase(tree, pointingFor({ kind: "spot", spot: marker }, version))} />. Enter peker.
                </>
              ) : focus && tree.nodes.has(focus) && !(choice && pathsOf(choice).includes(focus)) ? (
                <>
                  Enter peker på <PhraseText phrase={nodePhrase(tree, focus)} />. Mellomrom merker flere.
                </>
              ) : choice ? (
                <>
                  Peker på <PhraseText phrase={pointingPhrase(tree, pointingFor(choice, version))} />
                </>
              ) : null}
            </p>
            {choice && (
              <button type="button" className="peking-brikke peking-lukk" aria-label="Slutt å peke" onClick={clear}>
                <span aria-hidden="true">×</span>
              </button>
            )}
          </div>
          {chips && <Chips tree={tree} {...chips} onPick={(path) => pick(path, chips.base)} />}
        </div>
      )}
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
