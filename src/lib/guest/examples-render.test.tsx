// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BoardContext } from "@/components/board/BoardContext";
import { boardsIn } from "@/components/board/BoardLayout";
import { BoardView } from "@/components/board/BoardView";
import { notableLines } from "@/components/board/labels";
import { MarkdownRenderer } from "@/components/chat/MarkdownRenderer";
import { PointerChip } from "@/components/chat/PointerChip";
import { toUIMessage } from "@/lib/client/conversations";
import type { StoredMessage } from "@/lib/repo/conversations";
import type { Board, Figure, Pointer, Video } from "@/lib/ui-types";
import { loadExampleConversations } from "./examples";

/** No KaTeX error, and no "$" left beside what KaTeX typeset (its source stays only in MathML annotations). */
function expectTypeset(container: HTMLElement, what: string) {
  expect(container.querySelector(".katex-error"), what).toBeNull();
  container.querySelectorAll(".katex").forEach((formula) => formula.remove());
  expect(container.textContent, what).not.toContain("$");
}

describe("the guests' example conversations on the page", () => {
  afterEach(cleanup);

  it("typeset every formula in the answers, with the board mentioned where the tutor wrote on it", async () => {
    for (const example of await loadExampleConversations()) {
      const boards = example.messages.flatMap((m) => (m.ui ?? []).filter((u): u is Board => u.kind === "board"));
      for (const message of example.messages.filter((m) => m.role === "assistant")) {
        const figures = new Map((message.ui ?? []).filter((u): u is Figure => u.kind === "figure").map((f) => [f.id, f]));
        const videos = new Map((message.ui ?? []).filter((u): u is Video => u.kind === "video").map((v) => [v.id, v]));
        const { container } = render(
          <BoardContext.Provider value={{ boards, show: vi.fn() }}>
            <MarkdownRenderer content={message.content} figures={figures} videos={videos} pointable yourTurn />
          </BoardContext.Provider>
        );
        for (const board of (message.ui ?? []).filter((u): u is Board => u.kind === "board")) {
          // «Vis på tavla: Linje …» for the lines the tutor marked or left to the student.
          expect(container).toHaveTextContent("Vis på tavla:");
          for (const n of notableLines(board)) expect(screen.getAllByRole("button", { name: `Linje ${n}` }).length).toBeGreaterThan(0);
        }
        expectTypeset(container, message.content);
        cleanup();
      }
    }
  });

  it("draw every board, its lines, marks, badges and graph", async () => {
    for (const board of (await loadExampleConversations()).flatMap((e) =>
      e.messages.flatMap((m) => (m.ui ?? []).filter((u): u is Board => u.kind === "board"))
    )) {
      const { container } = render(<BoardView board={board} zoom={1} pointer={null} flash={null} onPoint={vi.fn()} onAsk={vi.fn()} />);
      expect(container.querySelector(".katex-error"), board.id).toBeNull();
      expect(screen.queryAllByText("Riktig")).toHaveLength(board.lines.filter((l) => l.status === "riktig").length);
      if (board.graph) expect(container.querySelector("svg")).not.toBeNull();
      cleanup();
    }
  });

  it("open on the newest board, with the student's pointers and the photo as the chat stores them", async () => {
    for (const example of await loadExampleConversations()) {
      // The page reads the stored rows: what seeding wrote is what toUIMessage gets.
      const messages = example.messages.map((m, i) =>
        toUIMessage({
          id: `m${i}`,
          role: m.role,
          content: m.content,
          sources: m.sources ?? [],
          image_id: m.image ? "00000000-0000-4000-8000-000000000000" : null,
          model: m.model ?? null,
          cas_calls: m.casCalls ?? 0,
          ui: m.ui ?? [],
          created_at: new Date().toISOString(),
        } satisfies StoredMessage)
      );
      const boards = example.messages.flatMap((m) => (m.ui ?? []).filter((u): u is Board => u.kind === "board"));
      expect(boardsIn(messages).at(-1)).toEqual(boards.at(-1));
      expect(messages.some((m) => m.parts.some((p) => p.type === "data-image"))).toBe(Boolean(example.messages[0].image));

      for (const pointer of example.messages.flatMap((m) => (m.ui ?? []).filter((u): u is Pointer => u.kind === "pointer"))) {
        const { container } = render(<PointerChip pointer={pointer} />);
        expect(container.textContent).toMatch(/\S/);
        expect(container.querySelector(".katex-error")).toBeNull();
        if ("open" in pointer && pointer.open) expect(container.textContent).toContain("hull ved x = 2");
        cleanup();
      }
    }
  });
});
