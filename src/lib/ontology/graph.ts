import type { Annotation, Goal, Node, PlannedNode } from "./schema";
import { shortHash, withContext, type Unit } from "./segment";

const COURSE_ORDER = { "10": 0, "1T": 1, R1: 2 } as const;

export type Ontology = { nodes: Node[]; goals: Goal[]; annotations: Annotation[]; planned?: PlannedNode[] };

/**
 * Structural checks the schema can't express. `unitIds`, when given, is every
 * unit id in the content; annotations must point at one of them.
 */
export function validateOntology(
  { nodes, goals, annotations, planned = [] }: Ontology,
  unitIds?: Set<string>
): string[] {
  const errors: string[] = [];
  const byId = new Map<string, Node>();
  for (const node of nodes) {
    if (byId.has(node.id)) errors.push(`duplicate node id: ${node.id}`);
    byId.set(node.id, node);
  }
  const goalCodes = new Set(goals.map((g) => g.code));

  const ref = (from: string, field: string, id: string, allowed?: Node["kind"][]): Node | undefined => {
    const target = byId.get(id);
    if (!target) errors.push(`${from}: ${field} refers to unknown node "${id}"`);
    else if (allowed && !allowed.includes(target.kind))
      errors.push(`${from}: ${field} "${id}" is a ${target.kind}, expected ${allowed.join(" or ")}`);
    return target;
  };
  const LEARNABLE: Node["kind"][] = ["concept", "rule", "method"];

  for (const node of nodes) {
    for (const code of node.goals) if (!goalCodes.has(code)) errors.push(`${node.id}: unknown goal ${code}`);
    for (const id of node.requires) {
      const target = ref(node.id, "requires", id, LEARNABLE);
      if (target && COURSE_ORDER[target.course] > COURSE_ORDER[node.course])
        errors.push(`${node.id} (${node.course}) requires ${id}, which is taught later (${target.course})`);
    }
    for (const id of node.broader) ref(node.id, "broader", id, ["topic", ...LEARNABLE]);
    for (const id of node.related) ref(node.id, "related", id);
    for (const id of node.about) ref(node.id, "about", id, LEARNABLE);
    if (LEARNABLE.includes(node.kind) && node.broader.length === 0)
      errors.push(`${node.id}: has no topic (broader)`);
    if (node.kind === "topic" && node.requires.length) errors.push(`${node.id}: topics don't have prerequisites`);
  }

  // `related` is symmetric: one entry per pair, no self-links.
  const pairs = new Set<string>();
  for (const node of nodes) {
    for (const id of node.related) {
      if (id === node.id) errors.push(`${node.id}: related to itself`);
      const pair = [node.id, id].sort().join(" ~ ");
      if (pairs.has(pair)) errors.push(`related pair listed twice: ${pair}`);
      pairs.add(pair);
    }
  }

  // A name (label or alias) points at one node, or text that uses it can't be told apart.
  const named = new Map<string, string>();
  for (const node of nodes) {
    for (const name of new Set([node.label, ...node.aliases].map((n) => n.toLowerCase()))) {
      const other = named.get(name);
      if (other && other !== node.id) errors.push(`"${name}" names both ${other} and ${node.id}`);
      named.set(name, node.id);
    }
  }
  for (const p of planned) {
    const existing = named.get(p.label.toLowerCase());
    if (existing) errors.push(`planned "${p.label}" already exists: ${existing}`);
    if (!byId.has(p.broader)) errors.push(`planned "${p.label}": broader refers to unknown node "${p.broader}"`);
  }

  for (const field of ["requires", "broader"] as const) {
    const cycle = findCycle(nodes, (n) => n[field]);
    if (cycle) errors.push(`cycle in ${field}: ${cycle.join(" -> ")}`);
  }

  const seenUnits = new Set<string>();
  for (const a of annotations) {
    if (seenUnits.has(a.unit)) errors.push(`duplicate annotation for ${a.unit}`);
    seenUnits.add(a.unit);
    if (unitIds && !unitIds.has(a.unit)) errors.push(`${a.unit}: no such unit in the content`);
    for (const id of a.targets) ref(a.unit, "targets", id, LEARNABLE);
    for (const id of a.uses) ref(a.unit, "uses", id, LEARNABLE);
    for (const id of a.misconceptions) ref(a.unit, "misconceptions", id, ["misconception"]);
    const overlap = a.targets.filter((id) => a.uses.includes(id));
    if (overlap.length) errors.push(`${a.unit}: ${overlap.join(", ")} is both a target and used`);
  }
  return errors;
}

function findCycle(nodes: Node[], edges: (n: Node) => string[]): string[] | null {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const state = new Map<string, "visiting" | "done">();
  const path: string[] = [];
  const visit = (id: string): string[] | null => {
    if (state.get(id) === "done") return null;
    if (state.get(id) === "visiting") return [...path.slice(path.indexOf(id)), id];
    const node = byId.get(id);
    if (!node) return null;
    state.set(id, "visiting");
    path.push(id);
    for (const next of edges(node)) {
      const cycle = visit(next);
      if (cycle) return cycle;
    }
    path.pop();
    state.set(id, "done");
    return null;
  };
  for (const node of nodes) {
    const cycle = visit(node.id);
    if (cycle) return cycle;
  }
  return null;
}

/**
 * Everything `ids` builds on, nearest first: the order a tutor checks when a
 * student is stuck (is it the rule itself, or something underneath?).
 */
export function prerequisites(nodes: Node[], ids: string[]): Node[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const seen = new Set(ids);
  const out: Node[] = [];
  let frontier = ids;
  while (frontier.length) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const req of byId.get(id)?.requires ?? []) {
        if (seen.has(req)) continue;
        seen.add(req);
        const node = byId.get(req);
        if (node) out.push(node);
        next.push(req);
      }
    }
    frontier = next;
  }
  return out;
}

/**
 * What a teacher's approval of an annotation covers: the unit, what the student
 * sees for it (text, focus and hints, in the order given), and the annotation itself. Changing any of them (re-fetched
 * content, or a model changing the targets) makes the approval stale.
 */
export function approvalFingerprint(a: Annotation, unit: Unit, byId: Map<string, Unit>): string {
  const { text, focus, hints } = withContext(unit, byId);
  const sorted = (ids: string[]) => [...ids].sort();
  return shortHash({
    unit: a.unit,
    text,
    focus,
    hints,
    role: a.role,
    targets: sorted(a.targets),
    uses: sorted(a.uses),
    misconceptions: sorted(a.misconceptions),
  });
}
