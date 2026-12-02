/**
 * The curriculum ontology: what a student must understand, how the pieces
 * depend on each other, and which content explains or trains each piece.
 *
 * The model follows SKOS (prefLabel/altLabel/broader/related) with two
 * additions a tutor needs: `requires` (prerequisites, used to search for the
 * piece a stuck student is missing) and misconceptions (typical errors, used
 * to recognise mistakes in a photo of the student's work).
 *
 * Scope is the syllabus as it is taught and examined, which is broader than
 * the wording of the competency goals: textbooks and teachers read the goals
 * broadly, and earlier years' material is tested again. A link to a goal is
 * therefore optional information, never a requirement, and nodes from earlier
 * courses are part of the graph as prerequisites.
 *
 * Data lives in ontology/<subject>/*.yaml; scripts/ontology/check.ts validates it.
 */
import { z } from "zod";
import { UNIT_ID } from "./segment";

/** Lowercase English kebab-case. Labels and aliases carry the Norwegian names. */
export const NodeId = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "id must be kebab-case");

/** Where the material is first taught. "10" is lower secondary school. */
export const Course = z.enum(["10", "1T", "R1"]);

export const NodeKind = z.enum([
  "topic", // a chapter-level area of the syllabus; groups the others via `broader`
  "concept", // something to understand: the derivative, a vector, the natural logarithm
  "rule", // a statement or formula: the chain rule, the logarithm laws
  "method", // a procedure: solving exponential equations, finding extrema
  "misconception", // a typical error, tied to what it is an error about
]);

export const Node = z
  .object({
    id: NodeId,
    kind: NodeKind,
    /** Norwegian name shown to the student (SKOS prefLabel). */
    label: z.string().min(1),
    /** Other names a student or a textbook uses (SKOS altLabel). Used for search. */
    aliases: z.array(z.string().min(1)).default([]),
    /** One or two sentences in Norwegian, LaTeX allowed. For misconceptions: the error and why it is wrong. */
    summary: z.string().min(1).optional(),
    course: Course.default("R1"),
    /** Competency goal codes (KM…) the node supports, read broadly. Optional. */
    goals: z.array(z.string().regex(/^KM\d+$/)).default([]),
    /** Must be understood first. Directed, acyclic. */
    requires: z.array(NodeId).default([]),
    /** Parent topic or more general node (SKOS broader). */
    broader: z.array(NodeId).default([]),
    /** Closely connected, no order (SKOS related). Symmetric: list each pair once, on either side. */
    related: z.array(NodeId).default([]),
    /** For misconceptions: the nodes the error is about. */
    about: z.array(NodeId).default([]),
    /**
     * The one meaning everything about the node is traced back to, often a picture or a question: the derivative is
     * the slope of the tangent, a logarithm asks "what must the base be raised to". From the teacher's framework
     * (data/pedagogy/r1/rammeverk.md, principle 2). Norwegian.
     */
    anchor: z.string().min(1).optional(),
    /** The distinction a student must keep, where the meaning is easily lost (principle 6). Norwegian. */
    key_distinction: z.string().min(1).optional(),
    /**
     * What it is worth (principle 8): must know, nice to know, look up when needed, or know that it exists. Tells the
     * tutor how much weight to give it, and a weak student what to leave for later.
     */
    status: z.enum(["must", "nice", "lookup", "aware"]).optional(),
  })
  .strict()
  .superRefine((node, ctx) => {
    const isMisconception = node.kind === "misconception";
    if (isMisconception !== node.about.length > 0) {
      ctx.addIssue({
        code: "custom",
        message: isMisconception ? "a misconception needs `about`" : "only misconceptions have `about`",
        path: ["about"],
      });
    }
    if (isMisconception && !node.summary) {
      ctx.addIssue({ code: "custom", message: "a misconception needs a `summary`", path: ["summary"] });
    }
  });
export type Node = z.infer<typeof Node>;

export const Goal = z
  .object({
    code: z.string().regex(/^KM\d+$/),
    title: z.string().min(1),
    set: z.string(),
  })
  .strict();
export type Goal = z.infer<typeof Goal>;

/**
 * How a piece of content relates to the nodes. A unit is a section, a task or
 * a subtask of a document (see segment.ts for the ids).
 */
export const UnitRole = z.enum([
  "explains", // theory: introduces or explains the targets
  "example", // a worked example of the targets
  "exercise", // practice task with a solution
  "exam", // exam task
]);
export type UnitRole = z.infer<typeof UnitRole>;

export const Annotation = z
  .object({
    /** `<document id>#<unit path>`, e.g. `ndla-32147#oppgave-1/a` or `udir-r1-v24#del-1/oppgave-4/b`. */
    unit: z.string().regex(UNIT_ID, "not a unit id (see segment.ts)"),
    /**
     * Set when the teacher approves the annotation: a hash of the unit, what the student sees for it, and the
     * annotation itself (see `approvalFingerprint`). The check fails when any of them has changed since, so neither a
     * re-fetch nor a model can silently change an approved annotation. Set with `npm run ontology:check -- --stamp`.
     */
    fingerprint: z.string().regex(/^[0-9a-f]{12}$/).optional(),
    role: UnitRole,
    /** What the unit is about or trains. A student who fails here lacks one of these. */
    targets: z.array(NodeId).min(1),
    /** Needed along the way but not the point: where a stuck student often really is stuck. */
    uses: z.array(NodeId).default([]),
    /** Errors this unit tends to provoke. */
    misconceptions: z.array(NodeId).default([]),
  })
  .strict();
export type Annotation = z.infer<typeof Annotation>;

/** A node R1 needs that hasn't been written yet: a work list, checked so it doesn't name a node that exists. */
export const PlannedNode = z
  .object({ label: z.string().min(1), broader: NodeId, course: Course.default("R1") })
  .strict();
export type PlannedNode = z.infer<typeof PlannedNode>;

export const NodesFile = z.object({ nodes: z.array(Node), planned: z.array(PlannedNode).default([]) }).strict();
export const GoalsFile = z.object({ source: z.string(), license: z.string(), goals: z.array(Goal) }).strict();
export const AnnotationsFile = z.object({ annotations: z.array(Annotation) }).strict();
export const SourcesFile = z
  .object({ exclude: z.array(z.object({ doc: z.string(), reason: z.string() }).strict()) })
  .strict();
