// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MarkdownRenderer } from "@/components/chat/MarkdownRenderer";
import type { Figure, Video } from "@/lib/ui-types";
import { loadExampleConversations } from "./examples";

describe("the guests' example conversations on the page", () => {
  afterEach(cleanup);

  it("typeset every formula, with no KaTeX errors or stray dollar signs", async () => {
    const messages = (await loadExampleConversations()).flatMap((e) => e.messages).filter((m) => m.role === "assistant");
    for (const message of messages) {
      const figures = new Map((message.ui ?? []).filter((u): u is Figure => u.kind === "figure").map((f) => [f.id, f]));
      const videos = new Map((message.ui ?? []).filter((u): u is Video => u.kind === "video").map((v) => [v.id, v]));
      const { container } = render(<MarkdownRenderer content={message.content} figures={figures} videos={videos} />);
      expect(container.querySelector(".katex-error"), message.content).toBeNull();
      // What KaTeX typeset keeps its source in MathML annotations; the text beside it must hold no leftover "$".
      container.querySelectorAll(".katex").forEach((formula) => formula.remove());
      expect(container.textContent).not.toContain("$");
      cleanup();
    }
  });
});
