import { describe, expect, it } from "vitest";
import type { BoardView, LineView } from "@/lib/board/content";
import type { BoardOp } from "@/lib/board/stream";
import { revealTarget } from "./reveal";

const line = (id: string, source: string): LineView => ({
  id,
  kind: "tex",
  role: "steg",
  align: { lhs: null, rest: source },
  terms: [],
  speech: null,
  source: "",
  check: null,
});
const calc = (lines: LineView[]) => ({ kind: "utregning" as const, id: "u", column: "venstre" as const, lines });
const before: BoardView = { fields: [calc([line("u.1", "a"), line("u.2", "b")])], marks: [], legend: [] };

describe("what the board shows the student after a step", () => {
  it("is the newest line of a calculation that grew, not the field's top", () => {
    const ops: BoardOp[] = [{ op: "felt", field: calc([line("u.1", "a"), line("u.2", "b"), line("u.3", "c")]) }];
    expect(revealTarget(before, ops)).toBe("u.3");
  });

  it("is a new field, or what a mark or a glow points at when that comes last", () => {
    const task = { kind: "oppgave" as const, id: "o", column: "høyre" as const, text: "Deriver." };
    expect(revealTarget(before, [{ op: "felt", field: task }])).toBe("o");
    expect(revealTarget(before, [{ op: "felt", field: task }, { op: "merke", mark: { kind: "ring", id: "m1", target: "u.2", byCode: false } }])).toBe("u.2");
    expect(revealTarget(before, [{ op: "uthev", target: "u.1" }])).toBe("u.1");
    expect(revealTarget(before, [{ op: "merke", mark: { kind: "pil", id: "m2", from: "u.1", to: "u.2" } }])).toBe("u.2");
  });

  it("is nothing for a step that only waits", () => {
    expect(revealTarget(before, [{ op: "vent", seconds: 1 }])).toBeNull();
  });
});
