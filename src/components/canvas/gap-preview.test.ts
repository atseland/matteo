import { describe, expect, it } from "vitest";
import type { OpenGap } from "@/lib/board/gap-reading";
import { GAP_TEX } from "@/lib/board/terms";
import { gapPrompt } from "./gap-preview";

const gap = (source: string, lhs: string | null = null): OpenGap => ({ gap: "l", key: "k", number: 2, source, lhs, variables: ["x"] });

describe("what the gap's chip says the box expects", () => {
  it("is the gap's own line, with the box where the answer goes", () => {
    expect(gapPrompt(gap("f'(x)=□"))).toBe(`f'(x) = ${GAP_TEX}`);
    expect(gapPrompt(gap("f'(x)=e^(3*x^2)*□"))).toBe(`f'(x) = e^{3 x^{2}}\\cdot ${GAP_TEX}`);
  });

  it("starts with the left side a line goes on from", () => {
    expect(gapPrompt(gap("=2*x+□", "f'(x)"))).toBe(`f'(x) = 2 x+${GAP_TEX}`);
    expect(gapPrompt(gap("=□"))).toBe(`= ${GAP_TEX}`);
  });

  it("reads the board's roles as names", () => {
    expect(gapPrompt(gap("(u*v)'=u'*v+□"), ["u", "v"])).toContain("u'");
  });
});
