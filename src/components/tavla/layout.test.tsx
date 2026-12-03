// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useContext, useState } from "react";
import { createPortal } from "react-dom";
import { afterEach, describe, expect, it } from "vitest";
import { ConversationHiddenContext } from "./chat";
import { BoardDockContext } from "./dock";
import { TavlaLayout } from "./TavlaLayout";

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "matchMedia");
});

/** The window as a phone (one column) or a laptop, and a way to turn it into the other. */
function screenIs(initial: "phone" | "laptop") {
  let wide = initial === "laptop";
  const listeners = new Set<() => void>();
  window.matchMedia = (() => ({
    get matches() {
      return wide;
    },
    addEventListener: (_: string, f: () => void) => listeners.add(f),
    removeEventListener: (_: string, f: () => void) => listeners.delete(f),
  })) as never;
  return (to: "phone" | "laptop") =>
    act(() => {
      wide = to === "laptop";
      listeners.forEach((f) => f());
    });
}

describe("the board's layout", () => {
  it("gives the board a dock of its own below what scrolls, inside the board's part of the page", () => {
    const seen: (HTMLElement | null | undefined)[] = [];
    function Board() {
      seen.push(useContext(BoardDockContext));
      return <p>tavle</p>;
    }
    const { container } = render(
      <TavlaLayout empty={false} board={<Board />}>
        <p>samtale</p>
        <p>felt</p>
      </TavlaLayout>,
    );
    const dock = container.querySelector(".tavla2-dokk");
    expect(seen.at(-1)).toBe(dock);
    expect(dock?.previousElementSibling?.className).toBe("tavla2-innhold");
    expect(dock?.parentElement?.className).toBe("tavla2-tavle");
  });
});

function List() {
  const hidden = useContext(ConversationHiddenContext);
  const [kept] = useState(() => Math.random());
  return (
    <p data-kept={kept} data-told-hidden={String(hidden)}>
      hele samtalen
    </p>
  );
}

/** «Neste» as the board puts it in the dock: through a portal. */
function Board() {
  const dock = useContext(BoardDockContext);
  const [pressed, setPressed] = useState(0);
  return (
    <>
      <p>tavle {pressed}</p>
      {dock &&
        createPortal(
          <div className="tavla2-styring">
            <button type="button" onClick={() => setPressed((n) => n + 1)}>
              Neste
            </button>
          </div>,
          dock,
        )}
    </>
  );
}

type Props = { empty?: boolean; sending?: boolean; more?: boolean };
const layout = ({ empty = false, sending = false, more }: Props = {}) => (
  <TavlaLayout empty={empty} sending={sending} count={4} more={more} caption={<p>teksting</p>} board={<Board />}>
    <List />
    <p role="alert">en feil</p>
    <textarea aria-label="Melding" />
  </TavlaLayout>
);
const history = () => screen.getByRole("button", { name: /Samtalen|Tilbake til tavla/ });
const list = () => screen.getByText("hele samtalen");

describe("the board's layout on a phone", () => {
  it("shows captions under the board and keeps the conversation closed, with errors and the input in view", () => {
    screenIs("phone");
    const { container } = render(layout());
    expect(screen.getByText("teksting")).toBeVisible();
    expect(list()).not.toBeVisible();
    expect(list()).toHaveAttribute("data-told-hidden", "true");
    expect(screen.getByRole("alert")).toBeVisible();
    expect(screen.getByRole("textbox")).toBeVisible();
    expect(history()).toHaveTextContent("Samtalen (4)");
    expect(history()).toHaveAttribute("aria-expanded", "false");
    // Directly under the board, above its controls.
    const caption = container.querySelector(".tavla2-tekst");
    expect(caption?.previousElementSibling?.className).toBe("tavla2-innhold");
    expect(caption?.nextElementSibling?.className).toBe("tavla2-dokk");
    // Nothing to tab to where there is nothing to scroll.
    expect(screen.queryByRole("region", { name: "Samtalen" })).toBeNull();
  });

  it("says there are older messages than those counted", () => {
    screenIs("phone");
    render(layout({ more: true }));
    expect(history()).toHaveTextContent("Samtalen (4+)");
  });

  it("opens the conversation and closes it again, by the button and by Escape, without remounting it", () => {
    screenIs("phone");
    const { container } = render(layout());
    const kept = list().dataset.kept;
    const input = screen.getByRole("textbox");
    fireEvent.click(history());
    expect(history()).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById(history().getAttribute("aria-controls")!)).toContainElement(list());
    expect(list()).toBeVisible();
    expect(list()).toHaveAttribute("data-told-hidden", "false");
    expect(container.querySelector(".tavla2")).toHaveAttribute("data-historikk");
    expect(screen.queryByRole("button", { name: "Skjul tavla" })).toBeNull();
    fireEvent.keyDown(screen.getByRole("region", { name: "Samtalen" }), { key: "Escape" });
    expect(list()).not.toBeVisible();
    expect(history()).toHaveFocus();
    fireEvent.click(history());
    fireEvent.click(history());
    expect(list()).not.toBeVisible();
    expect(list().dataset.kept).toBe(kept);
    expect(screen.getByRole("textbox")).toBe(input);
  });

  it("closes the conversation when the student sends something, and never opens it itself", () => {
    screenIs("phone");
    const { rerender } = render(layout());
    fireEvent.click(history());
    rerender(layout({ sending: true }));
    expect(list()).not.toBeVisible();
    rerender(layout({ sending: false }));
    expect(list()).not.toBeVisible();
    // Open while an answer is being written: it stays open.
    rerender(layout({ sending: true }));
    fireEvent.click(history());
    rerender(layout({ sending: true }));
    expect(list()).toBeVisible();
    // The board cleared and drawn again: closed.
    rerender(layout({ empty: true }));
    rerender(layout());
    expect(list()).not.toBeVisible();
  });

  it("goes back to the board when «Neste» is pressed with the conversation open, and the press counts", () => {
    screenIs("phone");
    render(layout());
    fireEvent.click(history());
    fireEvent.click(screen.getByRole("button", { name: "Neste" }));
    expect(screen.getByText("tavle 1")).toBeInTheDocument();
    expect(history()).toHaveAttribute("aria-expanded", "false");
  });

  it("shows the conversation as before while the board is empty or folded away", () => {
    screenIs("phone");
    const { rerender } = render(layout({ empty: true }));
    expect(list()).toBeVisible();
    expect(screen.queryByText("teksting")).toBeNull();
    expect(screen.queryByRole("button", { name: /Samtalen/ })).toBeNull();
    rerender(layout());
    fireEvent.click(screen.getByRole("button", { name: "Skjul tavla" }));
    expect(list()).toBeVisible();
    expect(list()).toHaveAttribute("data-told-hidden", "false");
    expect(screen.queryByRole("button", { name: /Samtalen/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Vis tavla" }));
    expect(list()).not.toBeVisible();
  });

  it("leaves a laptop as it was, and follows a window that changes width", () => {
    const turn = screenIs("laptop");
    const { container } = render(layout());
    expect(screen.queryByText("teksting")).toBeNull();
    expect(screen.queryByRole("button", { name: /Samtalen/ })).toBeNull();
    expect(list()).toBeVisible();
    expect(container.querySelector(".tavla2")).not.toHaveAttribute("data-teksting");
    const kept = list().dataset.kept;
    turn("phone");
    expect(screen.getByText("teksting")).toBeInTheDocument();
    expect(list()).not.toBeVisible();
    turn("laptop");
    expect(list()).toBeVisible();
    expect(list().dataset.kept).toBe(kept);
  });
});
