import { describe, expect, it } from "vitest";
import { readingPreview } from "@/components/canvas/ReadingReview";
import type { BoardView, FieldView } from "@/lib/board/content";
import { fitWithin } from "@/lib/client/prepare-image";
import { openSheet, unreadableLines, withDraft } from "./useReadingReview";

const line = (id: string, source: string, check: "ok" | "feil" | null) => ({
  id,
  kind: "uttrykk" as const,
  role: "elev" as const,
  align: { lhs: null, rest: source },
  terms: [],
  speech: null,
  source,
  check,
});

const sheet = (confirmed: boolean, check: "ok" | "feil" | null = "feil"): FieldView => ({
  kind: "elevarbeid",
  id: "ark",
  column: "venstre",
  source: "bilde",
  confirmed,
  lines: [line("ark.1", "f(x)=x^2", null), line("ark.2", "f'(x)=x", check)],
});

const board = (field: FieldView): BoardView => ({
  fields: [field],
  marks: [{ kind: "ring", id: "kode-ark", target: "ark.2", byCode: true }],
  legend: [],
});

describe("approving a photo's reading", () => {
  it("finds the sheet that waits for the student, and only that", () => {
    expect(openSheet(board(sheet(false)))?.id).toBe("ark");
    expect(openSheet(board(sheet(true)))).toBeNull();
  });

  it("draws the student's draft on the board without any verdict, and leaves the rest of the board as it is", () => {
    const stored = board(sheet(false, null));
    const view = withDraft(stored, sheet(false, null) as Extract<FieldView, { kind: "elevarbeid" }>, ["f(x)=x^2", "f'(x)=2*x", "f'(x)=2*x)("]);
    const field = view.fields[0];
    if (field.kind !== "elevarbeid") throw new Error();
    expect(field.lines.map((l) => [l.kind, l.check])).toEqual([
      ["uttrykk", null],
      ["uttrykk", null],
      ["tex", null],
    ]);
    expect(field.lines[2].source).toBe("f'(x)=2*x)(");
    expect(view.marks).toBe(stored.marks);
  });

  it("names the lines that can't be read yet, and not the empty ones", () => {
    expect(unreadableLines(["f(x)=x^2", "2*)x", "", "x^2+1"])).toEqual([2]);
    expect(unreadableLines(["f(x)=x^2"])).toEqual([]);
  });

  it("typesets what the student types, CAS syntax and keyboard notation alike, and says nothing it can't read", () => {
    expect(readingPreview("f'(x)=2*x*e^x")).toContain("e^{x}");
    expect(readingPreview("x² + 1")).toContain("x^{2}");
    expect(readingPreview("= 2*x")).toMatch(/^= /);
    expect(readingPreview("2*)x")).toBeNull();
  });
});

describe("a photo made ready for upload", () => {
  it("keeps the longest side within 1600 px and never enlarges", () => {
    expect(fitWithin(4032, 3024)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3024, 4032)).toEqual({ width: 1200, height: 1600 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
  });
});
