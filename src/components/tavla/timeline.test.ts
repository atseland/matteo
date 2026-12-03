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
  // As the server says them: each sentence after the first with a blank line before it.
  const text = "Se på tavla.\n\nFørst $u'$.\n\nSå $v'$.\n\nHva blir summen?";
  const at = (sentence: string) => text.indexOf(sentence) - (text.indexOf(sentence) ? 2 : 0);
  const sentences = [
    { at: 0, version: null },
    { at: at("Først"), version: 11 },
    { at: at("Så"), version: 12 },
    { at: at("Hva"), version: 12 },
  ];

  it("cuts an answer where the server marked each sentence, with the step it goes with", () => {
    expect(chunksOf(text, sentences)).toEqual([
      { text: "Se på tavla.", version: null },
      { text: "Først $u'$.", version: 11 },
      { text: "Så $v'$.\n\nHva blir summen?", version: 12 },
    ]);
  });

  it("shows what comes before the first step not yet played", () => {
    const shown = (played: number) => shownChunks(chunksOf(text, sentences), played).map((c) => c.text).join("\n\n");
    expect(shown(12)).toBe(text);
    expect(shown(11)).toBe("Se på tavla.\n\nFørst $u'$.");
    expect(shown(10)).toBe("Se på tavla.");
  });

  it("doesn't look at the words: an opening said again by a later step stays where it was said", () => {
    const again = "Se på dette.\n\nMer tekst.\n\nSe på dette.";
    const marks = [
      { at: 0, version: null },
      { at: again.indexOf("Mer") - 2, version: 1 },
      { at: again.lastIndexOf("Se") - 2, version: 2 },
    ];
    expect(shownChunks(chunksOf(again, marks), 1).map((c) => c.text)).toEqual(["Se på dette.", "Mer tekst."]);
  });

  it("shows an answer without marks (from before the board v2) whole", () => {
    expect(chunksOf(text, [])).toEqual([{ text, version: null }]);
  });
});
