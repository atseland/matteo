// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MarkdownRenderer } from "./MarkdownRenderer";

function answer(content: string) {
  const { container } = render(<MarkdownRenderer content={content} yourTurn />);
  const callouts = container.querySelectorAll("section.din-tur");
  return { container, callouts, callout: callouts[0] };
}

describe("«Din tur»", () => {
  it("puts the last «Din tur» paragraph, and what follows it, in a block of its own", () => {
    const { container, callouts, callout } = answer(
      "**Din tur:** Først denne.\n\nSe på grafen.\n\n**Din tur:** Hvilken $y$-verdi nærmer du deg?\n\n$$f(1{,}9)$$"
    );
    expect(callouts).toHaveLength(1);
    expect(callout.querySelector("h2")?.textContent).toBe("Din tur");
    expect(callout.getAttribute("aria-labelledby")).toBe(callout.querySelector("h2")?.id);
    expect(callout.querySelector("p")?.textContent).toMatch(/^Hvilken /);
    expect(callout.querySelector(".katex-display")).not.toBeNull();
    expect(callout.textContent).not.toContain("Se på grafen.");
    expect(container.textContent).toContain("Først denne.");
  });

  it("accepts the colon outside the bold, and an answer that is only the task", () => {
    const { callout } = answer("**Din tur**: Deriver uttrykket.");
    expect(callout.querySelector("p")?.textContent).toBe("Deriver uttrykket.");
  });

  it("leaves answers without the lead-in alone, also when the words come in the middle of a paragraph", () => {
    expect(answer("Bra! Nå er det din tur.").callouts).toHaveLength(0);
    expect(answer("Først **Din tur:** midt i.").callouts).toHaveLength(0);
  });

  it("hides a lead-in that has streamed in before its text", () => {
    const { container, callouts } = answer("Se på grafen.\n\n**Din tur:** ");
    expect(callouts).toHaveLength(0);
    expect(container.textContent).toBe("Se på grafen.");
  });

  it("keeps the heading when a graph or video comes right after the lead-in", () => {
    expect(answer("**Din tur:**\n\n[[figur:g1]]").callouts).toHaveLength(1);
  });

  it("leaves a code block that quotes the lead-in as code", () => {
    const { container, callouts } = answer("Slik skriver du:\n\n```\nfør\n\n**Din tur:** i kode\n```\n\nEtterpå.");
    expect(callouts).toHaveLength(0);
    expect(container.querySelector("pre")?.textContent).toContain("**Din tur:** i kode");
    expect(container.textContent).toContain("Etterpå.");
  });

  it("resolves reference links across the block's edge", () => {
    const { container, callout } = answer(
      "Les [teksten][a].\n\n**Din tur:** Se [oppgaven][b].\n\n[a]: https://ndla.no/a\n[b]: https://ndla.no/b"
    );
    expect(container.querySelector('a[href="https://ndla.no/a"]')?.textContent).toBe("teksten");
    expect(callout.querySelector('a[href="https://ndla.no/b"]')?.textContent).toBe("oppgaven");
  });
});
