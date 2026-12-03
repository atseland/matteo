import { describe, expect, it } from "vitest";
import type { BoardStep } from "@/lib/board/stream";
import { chunksOf, motionMs, readMs, shownChunks, stepMs, stopsBefore } from "./timeline";

const step = (n: number, si: string, extra: Partial<BoardStep> = {}): BoardStep => ({ version: n, n, si, colours: [], ops: [], ...extra });

describe("the player's timing", () => {
  it("holds a sentence long enough to read it", () => {
    expect(readMs("Kort.")).toBe(900);
    expect(readMs("x".repeat(100))).toBe(3500);
    expect(stepMs(step(1, ""), false)).toBe(0);
  });

  it("counts a step's motion, and drops it with reduced motion (but keeps the glow and the pauses)", () => {
    const s = step(1, "", {
      ops: [
        { op: "uthev", target: "e.1" },
        { op: "animer", graph: "g", parameter: "h", from: 1, to: 0.01, seconds: 3, stops: [0.5, 0.1] },
        { op: "vent", seconds: 1 },
      ],
    });
    expect(motionMs(s, false)).toBe(4000);
    expect(motionMs(s, true)).toBe(900 * 3 + 1000);
    expect(motionMs(step(1, "", { ops: [{ op: "uthev", target: "e.1" }] }), true)).toBe(2400);
  });

  it("stops for «Neste» before a new sub-goal, but not where an answer starts", () => {
    expect(stopsBefore(step(1, "", { overskrift: "Finn u′" }))).toBe(false);
    expect(stopsBefore(step(2, "", { overskrift: "Sett sammen" }))).toBe(true);
    expect(stopsBefore(step(2, ""))).toBe(false);
  });
});

describe("the chat in step with the board", () => {
  const text = "Se på tavla.\n\nFørst $u'$.\n\nSå $v'$.\n\nHva blir summen?";
  const one = step(11, "Først $u'$.", { colours: [{ math: "u'", slot: "1d" }] });
  const two = step(12, "Så $v'$.", { colours: [{ math: "v'", slot: "2d" }] });

  it("gives each sentence to its own step, in order, and a sentence after a step to that step", () => {
    expect(chunksOf(text, [one, two])).toEqual([
      { text: "Se på tavla.", version: null },
      { text: "Først $u'$.", version: 11 },
      { text: "Så $v'$.\n\nHva blir summen?", version: 12 },
    ]);
  });

  it("shows what comes before the first step not yet played", () => {
    const shown = (played: number) => shownChunks(chunksOf(text, [one, two]), played).map((c) => c.text).join("\n\n");
    expect(shown(12)).toBe(text);
    expect(shown(11)).toBe("Se på tavla.\n\nFørst $u'$.");
    expect(shown(10)).toBe("Se på tavla.");
  });

  it("is not fooled by a sentence said twice: the step already shown keeps its own", () => {
    const again = "Se på dette.\n\nSe på dette.\n\nFerdig.";
    const first = step(1, "Se på dette.");
    const second = step(2, "Se på dette.");
    const chunks = chunksOf(again, [first, second]);
    expect(chunks.map((c) => c.version)).toEqual([1, 2]);
    expect(shownChunks(chunks, 1).map((c) => c.text)).toEqual(["Se på dette."]);
  });

  it("holds nothing back for a step that says nothing, or a sentence that isn't in the text", () => {
    expect(chunksOf(text, [step(1, "")])).toEqual([{ text, version: null }]);
    expect(chunksOf("Se på tavla.", [one])).toEqual([{ text: "Se på tavla.", version: null }]);
  });
});
