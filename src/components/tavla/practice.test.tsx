// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EMPTY_VIEW } from "@/lib/board/stream";
import { TavlaBoard, type PracticeControls } from "./TavlaBoard";
import { TavlaLayout } from "./TavlaLayout";
import type { Player, PlayerSnapshot } from "./usePlayer";

afterEach(cleanup);

const snap: PlayerSnapshot = {
  view: EMPTY_VIEW,
  played: 0,
  stepId: null,
  reveal: null,
  paused: false,
  heading: null,
  highlights: [],
  valg: null,
  pending: [],
  steps: new Map(),
  loaded: true,
  announce: "",
};
const noop = () => {};
const player = (patch: Partial<PlayerSnapshot> = {}) =>
  ({ snap: { ...snap, ...patch }, stage: createRef<HTMLDivElement>(), receive: noop, next: noop, hurry: noop, refresh: noop, learn: noop, light: noop }) as unknown as Player;

function show(practice: PracticeControls | null, patch: Partial<PlayerSnapshot> = {}, busy = false) {
  return render(
    <TavlaBoard
      player={player(patch)}
      busy={busy}
      onGapActivate={null}
      onChoose={null}
      chosen={null}
      notice={null}
      conversationId="c"
      onPoint={null}
      pointReset={0}
      onReadingConfirm={null}
      practice={practice}
    />
  );
}

describe("practice after a finished task", () => {
  it("offers «Prøv en lignende» and «Ferdig», and «Litt vanskeligere» only when code offers it", () => {
    const onChoose = vi.fn();
    const onDone = vi.fn();
    show({ options: ["lignende"], onChoose, onDone });
    const group = screen.getByRole("group", { name: "Øv mer" });
    expect([...group.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Prøv en lignende", "Ferdig"]);
    fireEvent.click(screen.getByRole("button", { name: "Prøv en lignende" }));
    expect(onChoose).toHaveBeenCalledWith("lignende");
    fireEvent.click(screen.getByRole("button", { name: "Ferdig" }));
    expect(onDone).toHaveBeenCalled();
    cleanup();
    show({ options: ["lignende", "vanskeligere"], onChoose, onDone });
    fireEvent.click(screen.getByRole("button", { name: "Litt vanskeligere" }));
    expect(onChoose).toHaveBeenLastCalledWith("vanskeligere");
  });

  it("waits while an answer is written, and is not shown at a «Neste» stop", () => {
    show({ options: ["lignende"], onChoose: noop, onDone: noop }, {}, true);
    expect(screen.getByRole("button", { name: "Prøv en lignende" })).toBeDisabled();
    cleanup();
    show({ options: ["lignende"], onChoose: noop, onDone: noop }, { paused: true });
    expect(screen.queryByRole("group", { name: "Øv mer" })).toBeNull();
    expect(screen.getByRole("button", { name: /Neste/ })).toBeInTheDocument();
  });

  it("shows nothing when nothing is offered", () => {
    show(null);
    expect(screen.queryByRole("group", { name: "Øv mer" })).toBeNull();
  });
});

describe("the answer buttons", () => {
  it("are hidden once something answered them (valgOpen false), and shown while they wait", () => {
    const valg = { version: 3, options: ["Ja", "Nei"] };
    render(
      <TavlaBoard player={player({ valg, played: 3 })} busy={false} onGapActivate={null} onChoose={noop} chosen={null} notice={null} conversationId="c" onPoint={null} pointReset={0} onReadingConfirm={null} valgOpen={false} />
    );
    expect(screen.queryByRole("group", { name: "Svarvalg" })).toBeNull();
    cleanup();
    render(
      <TavlaBoard player={player({ valg, played: 3 })} busy={false} onGapActivate={null} onChoose={noop} chosen={null} notice={null} conversationId="c" onPoint={null} pointReset={0} onReadingConfirm={null} />
    );
    expect(screen.getByRole("group", { name: "Svarvalg" })).toBeInTheDocument();
  });
});

describe("«Ferdig» on a phone", () => {
  /** A phone: one column, the board with a caption under it. */
  function phone() {
    window.matchMedia = (() => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })) as never;
    const board = (
      <TavlaBoard
        player={player({ played: 2, stepId: "s" })}
        busy={false}
        onGapActivate={null}
        onChoose={null}
        chosen={null}
        notice={null}
        conversationId="c"
        onPoint={null}
        pointReset={0}
        onReadingConfirm={null}
        practice={{ options: ["lignende"], onChoose: noop, onDone: noop }}
      />
    );
    return render(
      <TavlaLayout empty={false} board={board} caption={<p>Riktig!</p>} count={4}>
        <p>samtalen</p>
        <p>inndata</p>
      </TavlaLayout>
    );
  }
  afterEach(() => Reflect.deleteProperty(window, "matchMedia"));

  it("leaves the focus on «Vis tavla» when the board is folded away", () => {
    phone();
    fireEvent.click(screen.getByRole("button", { name: "Skjul tavla" }));
    const done = screen.getByRole("button", { name: "Ferdig" });
    done.focus();
    fireEvent.click(done);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Vis tavla" }));
  });

  it("focuses the board, not the hidden toggle, when the page grew to a desktop with the board folded", async () => {
    phone();
    fireEvent.click(screen.getByRole("button", { name: "Skjul tavla" }));
    // Desktop CSS hides the fold toggle; the folded state is left from the phone.
    const unfold = screen.getByRole("button", { name: "Vis tavla" });
    unfold.checkVisibility = () => false;
    const done = screen.getByRole("button", { name: "Ferdig" });
    done.focus();
    fireEvent.click(done);
    await waitFor(() => expect(document.activeElement?.className).toBe("tavla2-scene"));
  });

  it("brings the board back from the conversation, with the focus on it", async () => {
    phone();
    fireEvent.click(screen.getByRole("button", { name: /Samtalen/ }));
    const done = screen.getByRole("button", { name: "Ferdig" });
    done.focus();
    fireEvent.click(done);
    await waitFor(() => expect(document.activeElement?.className).toBe("tavla2-scene"));
    expect(document.querySelector(".tavla2")?.hasAttribute("data-historikk")).toBe(false);
  });
});
