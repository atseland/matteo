import { describe, expect, it } from "vitest";
import type { BoardStep } from "@/lib/board/stream";
import { colourMap, motionMs, readMs, shownText, stepMs, stopsBefore } from "./timeline";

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

  it("shows what comes before the first step not yet played", () => {
    expect(shownText(text, [])).toBe(text);
    expect(shownText(text, [step(2, "Så $v'$.")])).toBe("Se på tavla.\n\nFørst $u'$.");
    expect(shownText(text, [step(1, "Først $u'$."), step(2, "Så $v'$.")])).toBe("Se på tavla.");
    // A step that says nothing (code's own) holds nothing back.
    expect(shownText(text, [step(1, "")])).toBe(text);
    // A sentence not in the text yet: what is there is shown.
    expect(shownText("Se på tavla.", [step(1, "Først $u'$.")])).toBe("Se på tavla.");
  });

  it("colours the maths of the sentences by role", () => {
    const colours = colourMap([step(1, "", { colours: [{ math: "u'", slot: "1d" }] }), step(2, "", { colours: [{ math: " v ", slot: "2" }] })]);
    expect(colours.get("u'")).toBe("1d");
    expect(colours.get("v")).toBe("2");
  });
});
