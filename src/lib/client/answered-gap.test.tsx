// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { OpenGap } from "@/lib/board/gap-reading";
import { useAnsweredGap } from "./answered-gap";

const gap = (key: string, number: number): OpenGap => ({ gap: key, key, number, source: "f'(x)=□", lhs: null, variables: ["x"] });

function setup(initial: OpenGap[]) {
  return renderHook(({ gaps }) => useAnsweredGap(gaps), { initialProps: { gaps: initial } });
}

describe("the gap the chat input answers", () => {
  it("is the last open gap, or the one the student picked, until ✕", () => {
    const a = gap("a", 2);
    const b = gap("b", 4);
    const { result } = setup([a, b]);
    expect(result.current.inputGap?.key).toBe("b");
    act(() => result.current.choose("a"));
    expect(result.current.inputGap?.key).toBe("a");
    act(() => result.current.dismiss("a"));
    expect(result.current.inputGap).toBeNull();
  });

  it("follows a new gap while nothing is typed", () => {
    const { result, rerender } = setup([gap("a", 2)]);
    rerender({ gaps: [gap("b", 3)] });
    expect(result.current.inputGap?.key).toBe("b");
  });

  it("stays the gap a draft was started in: when it closes, the chip goes and the draft is a message", () => {
    const { result, rerender } = setup([gap("a", 2)]);
    act(() => result.current.setDraft("2x"));
    // Another device answers the gap, and the tutor opens the next one.
    rerender({ gaps: [gap("b", 3)] });
    expect(result.current.inputGap).toBeNull();
    // Typing on doesn't move the draft to it either.
    act(() => result.current.setDraft("2x+1"));
    expect(result.current.inputGap).toBeNull();
  });

  it("goes to the new gap when the student picks it, and is free again once the draft is gone", () => {
    const { result, rerender } = setup([gap("a", 2)]);
    act(() => result.current.setDraft("2x"));
    rerender({ gaps: [gap("b", 3)] });
    act(() => result.current.choose("b"));
    expect(result.current.inputGap?.key).toBe("b");
    act(() => result.current.setDraft(""));
    rerender({ gaps: [gap("c", 4)] });
    expect(result.current.inputGap?.key).toBe("c");
  });

  it("stays without a gap for a draft started after ✕, also when a new gap opens", () => {
    const { result, rerender } = setup([gap("a", 2)]);
    act(() => result.current.dismiss("a"));
    act(() => result.current.setDraft("hva betyr dette?"));
    rerender({ gaps: [gap("a", 2), gap("b", 3)] });
    expect(result.current.inputGap).toBeNull();
  });
});
