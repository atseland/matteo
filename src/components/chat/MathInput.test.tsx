// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MathInputHandle } from "./MathInput";

/** MathLive's keyboard: shown and hidden, and telling when it is. */
class FakeKeyboard extends EventTarget {
  visible = false;
  layouts: unknown = [];
  boundingRect = { height: 0 };
  show = vi.fn(() => this.set(true));
  hide = vi.fn(() => this.set(false));
  set(visible: boolean) {
    this.visible = visible;
    this.boundingRect = { height: visible ? 300 : 0 };
    this.dispatchEvent(new Event("virtual-keyboard-toggle"));
    this.dispatchEvent(new Event("geometrychange"));
  }
}

vi.mock("mathlive", () => {
  class MathfieldElement extends HTMLElement {
    static fontsDirectory: unknown;
    static soundsDirectory: unknown;
    static keypressSound: unknown;
    static plonkSound: unknown;
    static strings: unknown;
    static locale: unknown;
    static decimalSeparator: unknown;
    value = "";
    mathVirtualKeyboardPolicy = "auto";
    smartFence = false;
    popoverPolicy = "auto";
    menuItems: unknown[] = [];
    disabled = false;
    constructor() {
      super();
      this.tabIndex = 0;
    }
  }
  customElements.define("math-field", MathfieldElement);
  return { MathfieldElement };
});

let keyboard: FakeKeyboard;
beforeEach(() => {
  keyboard = new FakeKeyboard();
  Object.defineProperty(window, "mathVirtualKeyboard", { value: keyboard, configurable: true });
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as never;
});
afterEach(cleanup);

async function field(props: { ref?: React.Ref<MathInputHandle>; onKeyboard?: (open: boolean) => void } = {}) {
  const { MathInput } = await import("./MathInput");
  render(<MathInput value="" onChange={() => {}} onEnter={() => {}} onFocusChange={() => {}} label="Matte til Matteo" {...props} />);
  return screen.findByRole("button", { name: /^(Vis|Skjul) mattetastaturet$/ });
}

describe("the maths field's keyboard", () => {
  it("opens and closes from a button the keyboard can reach, which says whether it is open", async () => {
    const open = await field();
    expect(open.tagName).toBe("BUTTON");
    expect(open).toHaveAttribute("aria-expanded", "false");
    await act(async () => fireEvent.click(open));
    expect(keyboard.show).toHaveBeenCalled();
    const close = screen.getByRole("button", { name: "Skjul mattetastaturet" });
    expect(close).toHaveAttribute("aria-expanded", "true");
    await act(async () => fireEvent.click(close));
    expect(keyboard.hide).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Vis mattetastaturet" })).toHaveAttribute("aria-expanded", "false");
  });

  it("stays open as the focus goes from the field to its button, and closes when it goes on", async () => {
    const open = await field();
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const mf = document.querySelector("math-field") as HTMLElement;
      await act(async () => fireEvent.click(open));
      const close = screen.getByRole("button", { name: "Skjul mattetastaturet" });
      act(() => {
        close.focus();
        mf.dispatchEvent(new Event("blur"));
        vi.runAllTimers();
      });
      expect(keyboard.hide).not.toHaveBeenCalled();
      const elsewhere = document.body.appendChild(document.createElement("button"));
      act(() => {
        elsewhere.focus();
        vi.runAllTimers();
      });
      expect(keyboard.hide).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("is shown and hidden only by the page: the field's own policy is manual", async () => {
    await field();
    const mf = document.querySelector("math-field") as HTMLElement & { mathVirtualKeyboardPolicy: string };
    expect(mf.mathVirtualKeyboardPolicy).toBe("manual");
  });

  it("has keys a finger can hit on a phone: at most eight in a row, seven below 390 px, so a key is 44 px or more", async () => {
    const { keyboardLayouts } = await import("./MathInput");
    const widest = (width: number) =>
      Math.max(
        ...keyboardLayouts(width).flatMap((layout) => {
          if (!("rows" in layout) || !layout.rows) throw new Error("a layout without rows");
          return layout.rows.map((row) => row.length);
        })
      );
    expect(widest(390)).toBeLessThanOrEqual(8);
    expect(widest(360)).toBeLessThanOrEqual(7);
    expect(widest(320)).toBeLessThanOrEqual(7);
    // Every key of the wide layouts is in the narrow ones too.
    const keys = (width: number) =>
      keyboardLayouts(width).map((layout) => ("rows" in layout && layout.rows ? layout.rows.flat().map((k) => JSON.stringify(k)).sort() : []));
    expect(keys(360)).toEqual(keys(390));
  });

  it("tells, in Norwegian, that maths can be typed on the keyboard as well", async () => {
    await field();
    const mf = document.querySelector("math-field")!;
    const said = mf.getAttribute("aria-description") ?? "";
    expect(said).toMatch(/tastatur/);
    for (const key of ["/", "^", "sqrt"]) expect(said).toContain(key);
  });

  it("closes after an answer is sent, and on a phone lets go of the focus, so a tap opens it again", async () => {
    window.matchMedia = ((query: string) => ({ matches: query === "(pointer: coarse)", media: query, addEventListener() {}, removeEventListener() {} })) as never;
    const ref = createRef<MathInputHandle>();
    await field({ ref });
    const mf = document.querySelector("math-field") as HTMLElement;
    act(() => mf.focus());
    expect(keyboard.show).toHaveBeenCalled();
    act(() => ref.current!.sent());
    expect(keyboard.hide).toHaveBeenCalled();
    expect(document.activeElement).not.toBe(mf);
  });

  it("says when it opens, so the page can bring the gap into view above it", async () => {
    const onKeyboard = vi.fn();
    const open = await field({ onKeyboard });
    await act(async () => fireEvent.click(open));
    expect(onKeyboard).toHaveBeenLastCalledWith(true);
  });
});
