// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { bringGapIntoView } from "./gap-in-view";

const rect = (top: number, height: number) => ({ top, bottom: top + height, height, left: 0, right: 300, width: 300, x: 0, y: top, toJSON() {} }) as DOMRect;

function board(gapTop: number) {
  document.body.innerHTML = `<div class="tavla2-innhold"><div style="height:900px"></div><div data-gap="l"><input /></div></div>`;
  const pane = document.querySelector<HTMLElement>(".tavla2-innhold")!;
  const box = document.querySelector<HTMLElement>('[data-gap="l"]')!;
  // The board's part is 100–300 on the screen (the keyboard took the rest); the gap is where it is scrolled to.
  pane.getBoundingClientRect = () => rect(100, 200);
  box.getBoundingClientRect = () => rect(gapTop - pane.scrollTop, 40);
  return pane;
}

afterEach(() => (document.body.innerHTML = ""));

describe("the open gap, as the maths keyboard opens", () => {
  it("is scrolled into the middle of what is left of the board", () => {
    const pane = board(520);
    bringGapIntoView("l");
    // 520 − 100 − (200 − 40) / 2 = 340: the gap's top at 180, in the middle of 100–300.
    expect(pane.scrollTop).toBe(340);
  });

  it("is left where it is when it can be seen", () => {
    const pane = board(150);
    bringGapIntoView("l");
    expect(pane.scrollTop).toBe(0);
  });

  it("does nothing for a gap that isn't on the board", () => {
    const pane = board(520);
    bringGapIntoView("x");
    expect(pane.scrollTop).toBe(0);
  });
});
