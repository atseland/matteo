import { describe, expect, it } from "vitest";
import { readingPreview } from "@/components/canvas/ReadingReview";
import type { BoardView, FieldView } from "@/lib/board/content";
import { fitWithin } from "@/lib/client/prepare-image";
import { openSheet, withPreview } from "./useReadingReview";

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

  it("shows the corrected lines and code's new ring in place of the stored ones", () => {
    const corrected = sheet(false, "ok");
    const view = withPreview(board(sheet(false)), { field: corrected, marks: [] });
    expect(view.fields[0]).toBe(corrected);
    expect(view.marks).toEqual([]);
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
