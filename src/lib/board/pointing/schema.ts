/**
 * What free pointing on the board v2 sends. It holds ids, a place relative to the target's own box (the board is laid
 * out differently on a phone and a laptop, so canvas pixels would mean different things) and, in a graph, the spot in
 * the plane. Nothing in it is text the tutor reads: the server looks every target up in the student's own stored board
 * (src/lib/board/server/pointing.ts) and writes that itself.
 *
 * Pure: shared by the canvas (src/components/canvas/pointing/) and the server.
 */
import { z } from "zod";
import { TERM_PATH } from "@/lib/math/katex";
import { TARGET_PATH } from "../content";
import { FIELD_ID } from "../lang";

/** At most this many targets in one pointing (a lasso, or several marked with the keyboard). */
export const MAX_TARGETS = 8;

/** Graph coordinates beyond this are no board's. */
export const MAX_PLANE = 1e7;

const fieldId = z.string().regex(FIELD_ID);
const path = z
  .string()
  .max(64)
  .refine((s) => TERM_PATH.test(s) || TARGET_PATH.test(s), "not a board path");

const targetSchema = z
  .strictObject({
    /** The field. */
    id: fieldId,
    /** What in the field: a line, a term, a cell, a graph object. Without it, the field as a whole. */
    sti: path.optional(),
  })
  .refine((t) => t.sti === undefined || t.sti === t.id || t.sti.startsWith(`${t.id}.`), "the path is not in the field");

const fraction = z.number().min(0).max(1);
const coordinate = z.number().min(-MAX_PLANE).max(MAX_PLANE);

/** Bounds a plot's size must keep: nearness is judged in pixels of it. */
export const PLOT_SIZE = { b: [80, 4000], h: [60, 4000] } as const;
const plotSize = z.strictObject({ b: z.number().min(PLOT_SIZE.b[0]).max(PLOT_SIZE.b[1]), h: z.number().min(PLOT_SIZE.h[0]).max(PLOT_SIZE.h[1]) });

export const DIRECTIONS = ["over", "under", "venstre", "høyre"] as const;
export type Direction = (typeof DIRECTIONS)[number];

export const tavlepekingSchema = z
  .strictObject({
    kind: z.literal("pointer"),
    target: z.literal("tavle2"),
    /** The version of the board the client showed (BoardStep.version). */
    versjon: z.number().int().min(1).max(1_000_000),
    /** The id of the step that made it (BoardStep.id): a version can come to mean another step, an id can't. */
    steg: z.uuid(),
    /** What was hit, smallest first; a lasso gives several. */
    mål: z.array(targetSchema).min(1).max(MAX_TARGETS),
    /** Where in the box of mål[0]; for empty space, in the box of its field (clamped to it). */
    rel: z.strictObject({ fx: fraction, fy: fraction }).optional(),
    /** Only for empty space: on which side of mål[0] the student tapped. */
    retning: z.enum(DIRECTIONS).optional(),
    /** Only in a graph: the spot in the plane, and the size (px) of the plot it was seen on, which is what nearness
     * is measured against, there and on the server. Without it (the keyboard), the nominal plot. */
    plan: z.strictObject({ graf: fieldId, x: coordinate, y: coordinate, flate: plotSize.optional() }).optional(),
  })
  .refine((p) => !p.plan || (p.mål.length === 1 && p.mål[0].id === p.plan.graf && !p.retning), "a spot in a graph points at that graph alone")
  .refine((p) => !p.retning || p.mål.length <= 2, "empty space has a nearest target and at most one on its other side");

export type Tavlepeking = z.infer<typeof tavlepekingSchema>;
export type PointTarget = Tavlepeking["mål"][number];

/** The target for a path: its field, and the path when it names something inside the field. */
export function targetOf(sti: string): PointTarget {
  const id = sti.split(".")[0];
  return sti === id ? { id } : { id, sti };
}

/** The path a target names. */
export const pathOf = (t: PointTarget) => t.sti ?? t.id;
