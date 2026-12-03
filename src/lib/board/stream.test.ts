import { describe, expect, it } from "vitest";
import type { BoardView, FieldView } from "./content";
import { applyOps, boardOpSchema, diffViews, EMPTY_VIEW } from "./stream";

const note = (id: string, text: string): FieldView => ({ kind: "notat", id, column: "venstre", text });
const view = (fields: FieldView[], marks: BoardView["marks"] = []): BoardView => ({ fields, marks, legend: [] });

describe("board steps as operations", () => {
  it("turns one board into the next, keeping a replaced field in its place", () => {
    const a = view([note("a", "1"), note("b", "2")], [{ kind: "ring", id: "m1", target: "a", byCode: false }]);
    const b = view([note("a", "1 endret"), note("b", "2"), note("c", "3")]);
    const ops = diffViews(a, b);
    expect(ops).toEqual([
      { op: "fjern", id: "m1" },
      { op: "felt", field: note("a", "1 endret") },
      { op: "felt", field: note("c", "3") },
    ]);
    expect(applyOps(a, ops)).toEqual(b);
  });

  it("removes a field with the marks on it, and clears", () => {
    const a = view([note("a", "1"), note("b", "2")], [{ kind: "pil", id: "p", from: "a", to: "b" }]);
    const b = view([note("b", "2")]);
    expect(diffViews(a, b)).toEqual([{ op: "fjern", id: "a" }]);
    expect(applyOps(a, diffViews(a, b))).toEqual(b);
    expect(diffViews(a, EMPTY_VIEW)).toEqual([{ op: "tøm" }]);
    expect(applyOps(a, [{ op: "tøm" }])).toEqual(EMPTY_VIEW);
  });

  it("validates fields and effects with the board's own schemas", () => {
    expect(boardOpSchema.safeParse({ op: "felt", field: note("a", "x") }).success).toBe(true);
    expect(boardOpSchema.safeParse({ op: "felt", field: { kind: "notat", id: "a", column: "midt", text: "x" } }).success).toBe(false);
    expect(boardOpSchema.safeParse({ op: "vent", seconds: 10 }).success).toBe(false);
  });

  it("keeps the order of the fields when a field is removed and made again in the same step", () => {
    const a = view([note("a", "1"), note("b", "2")]);
    const b = view([note("b", "2"), note("a", "1")]);
    expect(applyOps(a, diffViews(a, b))).toEqual(b);
    const c = view([note("c", "3"), note("b", "2")]);
    expect(applyOps(a, diffViews(a, c))).toEqual(c);
  });
});
