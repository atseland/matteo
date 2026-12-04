/**
 * A pointing at the board v2, resolved against the student's own stored board. The client's choice is only a hint:
 * the board as the named step left it is loaded (limited to conversations the session user owns), every target must be
 * on it, a spot in a graph is judged again against the stored objects, and everything the tutor reads is written here
 * from that board. A gap's answer is never read (BoardSecrets is not used).
 */
import { z } from "zod";
import { numberLine } from "@/components/canvas/number-line";
import { query } from "@/lib/db";
import { POINTER_TAG } from "@/lib/ui-types";
import type { FieldView, LineView, MarkView } from "../content";
import { chipFace, fieldName, fieldOf, intervalEnds, latexWords, pointingPhrase, signPlace, spoken, type Phrase } from "../pointing/describe";
import { NOMINAL_PLOT, approx, curveAt, holeNear, picksAt, plottable, scaleOf, type GraphView } from "../pointing/graph";
import { pathOf, tavlepekingSchema, targetOf, type Direction, type Tavlepeking } from "../pointing/schema";
import { pointTree, signColumns, type PointNode, type PointTree } from "../pointing/tree";
import { plainLatex } from "../terms";
import { boardView, rolesOf, type BoardState } from "./state";
import { loadBoard } from "./store";

export type ResolvedPointing = {
  /** The pointing as checked: only targets that are on the stored board; in a graph, the object found here. */
  pointing: Tavlepeking;
  /** «Peker på …» for the student's own message: pieces to typeset, and plain words. */
  phrase: Phrase;
  label: string;
  /** What the tutor reads, written from the stored board. */
  text: string;
  /** `text` as a data block of its own after the student's message (as describePointer does for the old board). */
  block: string;
  /** The targets' paths, for what code does at once (a glow on what was pointed at). */
  paths: string[];
};

/**
 * The board of a conversation as the step `stepId` left it. Null when the user has no such step (it isn't theirs, it
 * was dropped with a lost answer) or it isn't the step of `version`: the client then saw another board.
 */
export async function boardAtStep(userId: string, conversationId: string, stepId: string, version: number): Promise<BoardState | null> {
  if (!z.uuid().safeParse(conversationId).success || !z.uuid().safeParse(stepId).success) return null;
  // First the steps of an answer that was lost are dropped (loadBoard, limited to the user's own conversations).
  await loadBoard(userId, conversationId);
  const rows = await query<{ state: BoardState }>(
    `SELECT s.state
     FROM board_steps s
     JOIN conversations c ON c.id = s.conversation_id
     WHERE s.conversation_id = $1 AND c.user_id = $2 AND s.id = $3 AND s.version = $4`,
    [conversationId, userId, stepId, version]
  );
  return rows[0] ? { ...rows[0].state, version } : null;
}

/** Reads what the client sent against the user's own board; null when it is malformed or names nothing there. */
export async function resolveBoardPointing(userId: string, conversationId: string, sent: unknown): Promise<ResolvedPointing | null> {
  const parsed = tavlepekingSchema.safeParse(sent);
  if (!parsed.success) return null;
  const state = await boardAtStep(userId, conversationId, parsed.data.steg, parsed.data.versjon);
  return state ? resolveOnBoard(state, parsed.data) : null;
}

/**
 * A spot in a graph, judged again with the client's own measure (the same distances, on a plot of the same size): the
 * claimed object if it is within reach, else what is found here, else the plane.
 */
function judgeSpot(graph: GraphView, p: Tavlepeking): Tavlepeking | null {
  const plan = p.plan!;
  // Only rounding may put a spot outside the window: the plot's numbers and margins are not spots in it.
  const inside = (v: number, r: readonly [number, number]) => {
    const margin = Math.abs(r[1] - r[0]) * 1e-3;
    return v >= Math.min(...r) - margin && v <= Math.max(...r) + margin;
  };
  if (!inside(plan.x, graph.x) || !inside(plan.y, graph.y)) return null;
  const near = picksAt(graph, plan, scaleOf(graph, plan.flate ? { width: plan.flate.b, height: plan.flate.h } : NOMINAL_PLOT));
  const found = near.find((c) => c.path === p.mål[0].sti) ?? near[0];
  return { ...p, rel: undefined, mål: [found ? targetOf(found.path) : { id: graph.id }] };
}

/** Pure part of the resolving: a parsed pointing against one board. */
export function resolveOnBoard(state: BoardState, sent: Tavlepeking): ResolvedPointing | null {
  const view = boardView(state);
  const tree = pointTree(view);
  let pointing = sent;
  if (sent.plan) {
    const graph = view.fields.find((f): f is GraphView => f.id === sent.plan!.graf && f.kind === "graf");
    const judged = graph && judgeSpot(graph, sent);
    if (!judged) return null;
    pointing = judged;
  }
  const paths = [...new Set(pointing.mål.map(pathOf))];
  if (paths.some((p) => !tree.nodes.has(p))) return null;
  pointing = { ...pointing, mål: paths.map(targetOf) };
  // Without undefined keys, as it is stored.
  pointing = JSON.parse(JSON.stringify(pointing)) as Tavlepeking;

  const phrase = pointingPhrase(tree, pointing);
  const text = tutorText(state, tree, pointing);
  const data = JSON.stringify({ target: "tavle2", versjon: pointing.versjon, mål: paths, tekst: text }).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
  return { pointing, phrase, label: spoken(phrase), text, block: `<${POINTER_TAG}>${data}</${POINTER_TAG}>`, paths };
}

/* ── What the tutor reads ───────────────────────────────── */

const CHECK: Record<string, string> = { ok: "holder (CAS)", feil: "holder ikke (CAS)", uavklart: "CAS kunne ikke avgjøre" };
const MAX_TEXT = 1600;
const MAX_MARKS = 4;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
const plain = (latex: string) => plainLatex(latex).replace(/\{,\}/g, ",");

const lineSource = (line: LineView) => clip(line.source || `tex: ${plain(line.align.rest)}`, 300);

function fieldTitle(field: FieldView): string {
  switch (field.kind) {
    case "elevarbeid":
      return `elevens arbeid ${field.id} (${field.source === "bilde" ? `avlest fra bildet, ${field.confirmed ? "avlesningen er bekreftet" : "avlesningen er ikke bekreftet"}` : "fra teksten"})`;
    case "utregning":
      return `${fieldName(field).name} ${field.id}`;
    default:
      return `${fieldName(field).name} ${field.id}`;
  }
}

/** A path as the tutor addresses it: a term quoted in its line (`e.2[2*x]`). */
function address(tree: PointTree, path: string): string {
  const node = tree.nodes.get(path);
  if (node?.kind === "ledd" && !node.term!.gap && node.term!.giac) return `${node.line!.view.id}[${node.term!.giac}]`;
  if (node?.kind === "ledd") return node.line!.view.id;
  return path;
}

function lineSummary(line: LineView): string {
  const check = line.check ? ` – ${CHECK[line.check]}` : "";
  const gap = line.gap ? ` (har luka ${line.gap})` : line.missing ? ` (koden har tegnet en tom boks: ${line.missing.label})` : "";
  const role = line.role === "regel" ? " (regel)" : line.role === "gitt" ? " (gitt)" : "";
  return `Linje ${line.id}${role}: ${lineSource(line)}${check}${gap}`;
}

/** The marks that touch a line or a field: what stands by what was pointed at. */
function marksBy(tree: PointTree, scope: string): string {
  const touches = (p: string) => p === scope || p.startsWith(`${scope}.`);
  const words = (m: MarkView) => {
    const text = "text" in m && m.text ? ` «${clip(m.text, 80)}»` : "";
    if (m.kind === "pil") return `pil fra ${address(tree, m.from)} til ${address(tree, m.to)}${text}`;
    return `${m.kind} på ${address(tree, m.target)}${m.kind !== "lapp" && m.byCode ? " (satt av koden)" : ""}${text}`;
  };
  const marks = tree.view.marks.filter((m) => (m.kind === "pil" ? touches(m.from) || touches(m.to) : touches(m.target)));
  if (!marks.length) return "";
  return `Merker der: ${marks.slice(0, MAX_MARKS).map(words).join("; ")}.`;
}

/** One target, as a sentence's object and the lines of context under it. */
function target(state: BoardState, tree: PointTree, node: PointNode): { what: string; context: string[]; scope: string } {
  const field = fieldOf(tree, node.field);
  const scope = node.line?.view.id ?? node.path;
  switch (node.kind) {
    case "felt": {
      if (field.kind === "oppgave" || field.kind === "notat") return { what: `${fieldTitle(field)}: «${clip(field.text, 300)}»`, context: [], scope };
      return { what: `hele ${fieldTitle(field)}`, context: field.kind === "graf" ? [curveList(field)] : [], scope };
    }
    case "linje":
      return { what: `hele linje ${node.path} i ${fieldTitle(field)}`, context: [lineSummary(node.line!.view)], scope };
    case "ledd": {
      const term = node.term!;
      const roles = rolesOf(state);
      const bound = term.roles.map((name) => {
        const role = roles.find((r) => r.name === name);
        return role ? `${name} = ${role.expr}` : name;
      });
      const name = term.gap ? "luka" : `${clip(term.giac, 200)}`;
      const facts = [`adresse ${address(tree, node.path)}`, term.speech ? `lest «${clip(term.speech, 200)}»` : null, bound.length ? `rolle ${bound.join(" og ")}` : null];
      return {
        what: `${name} (${facts.filter(Boolean).join("; ")}) i linje ${node.line!.view.id} i ${fieldTitle(field)}`,
        context: [lineSummary(node.line!.view)],
        scope,
      };
    }
    case "rad": {
      if (field.kind === "tabell") {
        const row = field.rows[node.row!];
        const cells = row.cells.map((c, i) => `${plain(field.header[i + 1] ?? "")} = ${plain(c)}`).join(", ");
        return { what: `rad ${node.row! + 1} i tabellen ${field.id}: ${plain(field.header[0] ?? "x")} = ${plain(row.x)}, ${cells}`, context: [], scope };
      }
      if (field.kind === "fortegnslinje") {
        const row = field.rows[node.row!];
        return { what: `raden ${plain(row.label)} på fortegnslinja ${field.id}`, context: [signRow(field, node.row!)], scope };
      }
      break;
    }
    case "celle": {
      if (field.kind !== "tabell") break;
      const row = field.rows[node.row!];
      const cell = node.col === 0 ? row.x : row.cells[node.col! - 1];
      return {
        what: `cellen ${node.path} i tabellen ${field.id}: ${plain(field.header[node.col!] ?? "x")} = ${plain(cell)} i raden der ${plain(field.header[0] ?? "x")} = ${plain(row.x)}`,
        context: [],
        scope,
      };
    }
    case "fortegn": {
      if (field.kind !== "fortegnslinje") break;
      const row = field.rows[node.row!];
      const column = signColumns(field.points.length)[node.col!];
      const sign = column.point !== undefined ? { "0": "null", "×": "ikke definert", "": "" }[row.at[column.point] ?? ""] : row.signs[column.interval!] === "+" ? "positiv" : "negativ";
      return { what: `fortegnet til ${plain(row.label)} ${spoken(signPlace(field, node.col!))} (${node.path})${sign ? `: ${sign}` : ""}`, context: [], scope };
    }
    case "tallpunkt": {
      if (field.kind !== "tallinje") break;
      const point = field.points[node.col!];
      // The dot as it is drawn: filled when the number is in the set, also through a stretch that ends there.
      const open = numberLine(field).marks.find((m) => m.x === point.x)?.open ?? point.open;
      return { what: `punktet ${latexWords(point.label)} på tallinja ${field.id} (${open ? "åpent" : "fylt"})`, context: [], scope };
    }
    case "intervall": {
      if (field.kind !== "tallinje") break;
      const i = field.intervals[node.col!];
      const ends = `${i.from === null ? "" : i.openFrom ? "venstre ende ikke med" : "venstre ende med"}${i.from !== null && i.to !== null ? ", " : ""}${i.to === null ? "" : i.openTo ? "høyre ende ikke med" : "høyre ende med"}`;
      return { what: `intervallet ${spoken(intervalEnds(field, node.col!))} på tallinja ${field.id}${ends ? ` (${ends})` : ""}`, context: [], scope };
    }
    case "grafobjekt": {
      if (field.kind !== "graf") break;
      return { what: `${graphObject(field, node.col!)} i grafen ${field.id}`, context: [], scope };
    }
  }
  return { what: spoken(chipFace(tree, node.path)), context: [], scope };
}

function signRow(field: Extract<FieldView, { kind: "fortegnslinje" }>, r: number): string {
  const row = field.rows[r];
  const parts = signColumns(field.points.length).flatMap((c, i) => {
    if (c.interval !== undefined) return [`${spoken(signPlace(field, i))}: ${row.signs[c.interval] === "+" ? "positiv" : "negativ"}`];
    const at = row.at[c.point!];
    return at ? [`${spoken(signPlace(field, i))}: ${at === "0" ? "null" : "ikke definert"}`] : [];
  });
  return `Fortegn: ${parts.join("; ")}`;
}

const pair = (x: number, y: number) => `(${approx(x)}; ${approx(y)})`;

function graphObject(graph: GraphView, index: number): string {
  const o = graph.objects[index];
  switch (o.kind) {
    case "kurve":
      return `grafen til ${o.id}(x) = ${clip(o.giac, 200)}`;
    case "punkt":
      return `punktet ${o.id} ${pair(o.x, o.y)}${o.on ? ` på ${o.on}` : ""}`;
    // A hole's height is never given.
    case "hull":
      return `hullet ${o.id} i grafen til ${o.curve} ved x = ${approx(o.x)}`;
    case "linje":
    case "tangent":
      return `${o.kind === "linje" ? "linja" : "tangenten"} ${o.id} gjennom ${pair(...o.through)}${o.slope === null ? " (loddrett)" : `, stigning ${approx(o.slope)}`}`;
    case "segment":
    case "vektor":
      return `${o.kind === "vektor" ? "vektoren" : "linjestykket"} ${o.id} fra ${pair(...o.from)} til ${pair(...o.to)}`;
    case "område":
      return `området ${o.id} under ${o.curve} fra ${approx(o.from)} til ${approx(o.to)}${o.against ? ` mot ${o.against}` : ""}`;
    case "intervall":
      return `intervallet ${o.id} fra ${approx(o.from)} til ${approx(o.to)}`;
    case "asymptote":
      return `asymptoten ${o.id}: ${o.x !== undefined ? `x = ${approx(o.x)}` : `y = ${approx(o.y ?? 0)}`}`;
    case "verdi":
      return `verdien ${plain(o.name)} = ${plain(o.value)}`;
  }
}

function curveList(graph: GraphView): string {
  const curves = graph.objects.flatMap((o) => (o.kind === "kurve" ? [`${o.id}(x) = ${clip(o.giac, 200)}`] : []));
  return curves.length ? `Kurver: ${curves.join(", ")}.` : "";
}

/** A curve's value and slope at x, or that there is a hole there. */
function curveFacts(graph: GraphView, id: string, x: number): string {
  const hole = holeNear(graph, id, x);
  if (hole) return `${id} ved x = ${approx(hole.x)}: et hull (høyden skrives ikke)`;
  if (!plottable(graph, id)) return `${id}: koden kan ikke regne ut verdier for denne kurven her`;
  const at = curveAt(graph, id, x);
  if (!at) return `${id} ved x ≈ ${approx(x)}: ikke definert`;
  return `${id} ved x ≈ ${approx(x)}: ${id}(x) ≈ ${approx(at.y)}${at.slope === null ? "" : `, ${id}'(x) ≈ ${approx(at.slope)}`}`;
}

function spotText(tree: PointTree, p: Tavlepeking): string {
  const plan = p.plan!;
  const graph = fieldOf(tree, plan.graf) as GraphView;
  const node = p.mål[0].sti ? tree.nodes.get(p.mål[0].sti) : undefined;
  if (node?.kind === "grafobjekt") {
    const o = graph.objects[node.col!];
    const what = `${graphObject(graph, node.col!)} i grafen ${graph.id}`;
    return o.kind === "kurve" ? `Eleven pekte på ${what}. ${curveFacts(graph, o.id, plan.x)} (tall regnet numerisk av koden).` : `Eleven pekte på ${what}.`;
  }
  const curves = graph.objects.flatMap((o) => (o.kind === "kurve" ? [curveFacts(graph, o.id, plan.x)] : []));
  return `Eleven pekte i planet i grafen ${graph.id}, ved (x ≈ ${approx(plan.x)}; y ≈ ${approx(plan.y)}), ikke på noe objekt.${curves.length ? ` Der: ${curves.join("; ")}.` : ""}`;
}

const DIRECTION_WORDS: Record<Direction, string> = { over: "over", under: "under", venstre: "til venstre for", høyre: "til høyre for" };

function tutorText(state: BoardState, tree: PointTree, p: Tavlepeking): string {
  if (p.plan) return clip(spotText(tree, p), MAX_TEXT);
  const nodes = p.mål.map((m) => tree.nodes.get(pathOf(m))!);
  if (p.retning) {
    const near = target(state, tree, nodes[0]);
    const other = nodes[1] ? ` mot ${target(state, tree, nodes[1]).what}` : "";
    const at = p.rel ? ` (${Math.round(p.rel.fx * 100)} % bortover og ${Math.round(p.rel.fy * 100)} % nedover i feltet ${nodes[0].field})` : "";
    return clip([`Eleven pekte på tom plass ${DIRECTION_WORDS[p.retning]} ${near.what}${other}${at}.`, ...near.context, marksBy(tree, near.scope)].filter(Boolean).join("\n"), MAX_TEXT);
  }
  const targets = nodes.map((n) => target(state, tree, n));
  const head = targets.length === 1 ? `Eleven pekte på ${targets[0].what}.` : `Eleven markerte ${targets.length} ting: ${targets.map((x, i) => `${i + 1}) ${x.what}`).join(" ")}.`;
  const context = [...new Set(targets.flatMap((x) => x.context))];
  const marks = [...new Set(targets.map((x) => marksBy(tree, x.scope)))];
  return clip([head, ...context, ...marks].filter(Boolean).join("\n"), MAX_TEXT);
}
