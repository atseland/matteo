// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EMPTY_VIEW } from "@/lib/board/stream";
import { TavlaBoard, type PracticeControls } from "./TavlaBoard";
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
      onGapAnswer={null}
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
      <TavlaBoard player={player({ valg, played: 3 })} busy={false} onGapAnswer={null} onChoose={noop} chosen={null} notice={null} conversationId="c" onPoint={null} pointReset={0} onReadingConfirm={null} valgOpen={false} />
    );
    expect(screen.queryByRole("group", { name: "Svarvalg" })).toBeNull();
    cleanup();
    render(
      <TavlaBoard player={player({ valg, played: 3 })} busy={false} onGapAnswer={null} onChoose={noop} chosen={null} notice={null} conversationId="c" onPoint={null} pointReset={0} onReadingConfirm={null} />
    );
    expect(screen.getByRole("group", { name: "Svarvalg" })).toBeInTheDocument();
  });
});
