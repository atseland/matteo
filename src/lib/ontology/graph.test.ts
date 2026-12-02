import { describe, expect, it } from "vitest";
import { approvalFingerprint, prerequisites, validateOntology } from "./graph";
import { segmentDocument } from "./segment";
import { Node, type Annotation } from "./schema";

const node = (fields: Partial<Node> & Pick<Node, "id" | "kind">): Node =>
  Node.parse({ label: fields.id, broader: fields.kind === "topic" ? [] : ["t"], ...fields });

const base = [
  node({ id: "t", kind: "topic" }),
  node({ id: "function", kind: "concept", course: "10" }),
  node({ id: "derivative", kind: "concept", course: "1T", requires: ["function"] }),
  node({ id: "chain-rule", kind: "rule", requires: ["derivative"] }),
];
const goals = [{ code: "KM1", title: "mål", set: "KV1" }];

describe("validateOntology", () => {
  it("accepts a consistent graph", () => {
    const annotations: Annotation[] = [
      { unit: "doc#a", role: "exercise", targets: ["chain-rule"], uses: ["derivative"], misconceptions: [] },
    ];
    expect(validateOntology({ nodes: base, goals, annotations }, new Set(["doc#a"]))).toEqual([]);
  });

  it("finds unknown references, cycles, course order and missing units", () => {
    const nodes = [
      ...base.filter((n) => n.id !== "function"),
      node({ id: "function", kind: "concept", course: "10", requires: ["chain-rule"], goals: ["KM9"] }),
      node({ id: "orphan", kind: "method", broader: [], requires: ["nope"] }),
    ];
    const annotations: Annotation[] = [
      { unit: "doc#missing", role: "exam", targets: ["t"], uses: [], misconceptions: [] },
    ];
    const errors = validateOntology({ nodes, goals, annotations }, new Set());
    expect(errors).toEqual(
      expect.arrayContaining([
        "function: unknown goal KM9",
        "function (10) requires chain-rule, which is taught later (R1)",
        'orphan: requires refers to unknown node "nope"',
        "orphan: has no topic (broader)",
        expect.stringMatching(/^cycle in requires: /),
        "doc#missing: no such unit in the content",
        'doc#missing: targets "t" is a topic, expected concept or rule or method',
      ])
    );
  });

  it("allows each related pair once and no self-links", () => {
    const nodes = [
      ...base.filter((n) => n.id !== "derivative" && n.id !== "chain-rule"),
      node({ id: "derivative", kind: "concept", course: "1T", requires: ["function"], related: ["chain-rule", "derivative"] }),
      node({ id: "chain-rule", kind: "rule", requires: ["derivative"], related: ["derivative"] }),
    ];
    expect(validateOntology({ nodes, goals, annotations: [] })).toEqual([
      "derivative: related to itself",
      "related pair listed twice: chain-rule ~ derivative",
    ]);
  });

  it("gives each name one node, and keeps planned nodes from naming existing ones", () => {
    const nodes = [
      ...base.filter((n) => n.id !== "chain-rule"),
      node({ id: "chain-rule", kind: "rule", requires: ["derivative"], aliases: ["Derivative"] }),
    ];
    const planned = [
      { label: "chain-rule", broader: "t", course: "R1" as const },
      { label: "Kjerne", broader: "nope", course: "R1" as const },
    ];
    expect(validateOntology({ nodes, goals, annotations: [], planned })).toEqual([
      '"derivative" names both derivative and chain-rule',
      'planned "chain-rule" already exists: chain-rule',
      'planned "Kjerne": broader refers to unknown node "nope"',
    ]);
  });

  it("requires misconceptions to say what they are about", () => {
    expect(() => Node.parse({ id: "m", kind: "misconception", label: "feil", summary: "x" })).toThrow(/about/);
  });
});

describe("prerequisites", () => {
  it("returns what a node builds on, nearest first", () => {
    expect(prerequisites(base, ["chain-rule"]).map((n) => n.id)).toEqual(["derivative", "function"]);
  });
});

describe("approvalFingerprint", () => {
  const units = (body: string) => {
    const { units } = segmentDocument(`---\nid: "ndla-1"\ntitle: "T"\n---\n${body}`);
    return new Map(units.map((u) => [u.id, u]));
  };
  const annotation: Annotation = { unit: "ndla-1#oppgave-1/a", role: "exam", targets: ["chain-rule"], uses: ["derivative"], misconceptions: [] };
  const print = (a: Annotation, byId: Map<string, ReturnType<typeof units> extends Map<string, infer U> ? U : never>) =>
    approvalFingerprint(a, byId.get(a.unit)!, byId);
  const original = units("## Oppgave 1\nTall: 3.\na) Regn.\nb) Igjen.");

  it("changes when the content changes", () => {
    expect(print(annotation, original)).not.toBe(print(annotation, units("## Oppgave 1\nTall: 4.\na) Regn.\nb) Igjen.")));
  });

  it("changes when the annotation changes, but not when its lists are reordered", () => {
    expect(print(annotation, original)).not.toBe(print({ ...annotation, targets: ["product-rule"] }, original));
    const two = { ...annotation, uses: ["derivative", "function"] };
    expect(print(two, original)).toBe(print({ ...two, uses: ["function", "derivative"] }, original));
  });

  it("changes when a hint changes", () => {
    const withHint = (hint: string) => units(`## Oppgave 1\nTall: 3.\n[[details: Tips]]\n${hint}\n[[/details]]\na) Regn.`);
    expect(print(annotation, withHint("Se på kvartal 1."))).not.toBe(print(annotation, withHint("Se på kvartal 4.")));
  });

  it("differs between subtasks of the same task", () => {
    expect(print(annotation, original)).not.toBe(print({ ...annotation, unit: "ndla-1#oppgave-1/b" }, original));
  });
});
