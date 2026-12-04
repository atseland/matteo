// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardStep } from "@/lib/board/stream";
import { TavlaBoard } from "./TavlaBoard";
import { TavlaLayout } from "./TavlaLayout";
import { boardIsEmpty, usePlayer, type Player } from "./usePlayer";

const task = (id: string, text: string) => ({ op: "felt" as const, field: { kind: "oppgave" as const, id, column: "venstre" as const, text } });
const step = (version: number, n: number, extra: Partial<BoardStep> = {}): BoardStep => ({
  version,
  n,
  si: `Steg ${version}.`,
  colours: [],
  ops: [task(`o${version}`, `Oppgave ${version}`)],
  ...extra,
});
const EMPTY = { version: 0, view: { fields: [], marks: [], legend: [] }, steps: [], stepId: null };

beforeEach(() => {
  vi.useFakeTimers();
  window.matchMedia = ((query: string) => ({ matches: query.includes("reduce"), addEventListener() {}, removeEventListener() {} })) as never;
  Element.prototype.scrollIntoView = () => {};
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const settle = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

describe("the board's «Neste»", () => {
  it("hands the focus to the new sub-goal, also when its first part clears the board", async () => {
    let player: Player | null = null;
    function Page() {
      const p = usePlayer("c", true, EMPTY);
      player = p;
      return (
        <TavlaLayout
          empty={boardIsEmpty(p.snap)}
          board={
            <TavlaBoard
              player={p}
              busy={false}
              onGapActivate={null}
              onChoose={null}
              chosen={null}
              notice={null}
              conversationId="c"
              onPoint={null}
              pointReset={0}
              onReadingConfirm={null}
            />
          }
        >
          <p>samtale</p>
        </TavlaLayout>
      );
    }
    const { container } = render(<Page />);
    act(() => {
      player!.receive(step(1, 1));
      player!.receive(step(2, 2, { overskrift: "Nytt delmål", part: 1, ops: [{ op: "tøm" }] }));
    });
    await settle(8000);
    const next = screen.getByRole("button", { name: /Neste/ });
    next.focus();
    fireEvent.click(next);
    await settle(10);
    // The board's part of the page stays, with the sub-goal focused, though nothing is drawn yet.
    expect(container.querySelector(".tavla2[data-empty]")).toBeNull();
    expect(document.activeElement?.textContent).toContain("Nytt delmål");
    act(() => player!.receive(step(3, 2, { si: "", part: 2 })));
    await settle(10);
    expect(document.activeElement?.textContent).toContain("Nytt delmål");
  });
});
