"use client";

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { MathfieldElement, VirtualKeyboardLayout } from "mathlive";

/**
 * The chat input's maths mode: a MathLive field, loaded only when the student turns the mode on (a dynamic import,
 * its own chunk). It edits maths; what is shown anywhere else is KaTeX. It reads its fonts from the KaTeX fonts the
 * page already has (same families, our own origin), so it loads none itself, and it makes no sound.
 */

export type MathInputHandle = {
  focus: () => void;
  /** Puts LaTeX in the field, e.g. an answer the server turned down. */
  setValue: (latex: string) => void;
};

type Props = {
  value: string;
  onChange: (latex: string) => void;
  /** Enter without Shift: send. */
  onEnter: () => void;
  onFocusChange: (focused: boolean) => void;
  label: string;
  disabled?: boolean;
  ref?: Ref<MathInputHandle>;
};

/** Keys for R1 on the virtual keyboard: numbers and operations, powers, roots, fractions, e, ln and trigonometry. */
const R1_LAYOUT: VirtualKeyboardLayout = {
  label: "R1",
  tooltip: "Matte",
  rows: [
    ["x", { latex: "e^{#0}", label: "eˣ" }, { latex: "#@^{#0}", label: "xⁿ" }, "#@^2", "\\sqrt{#0}", "[separator-5]", "[7]", "[8]", "[9]", { latex: "\\frac{#@}{#0}", label: "a/b" }],
    [
      ...["ln", "sin", "cos", "tan"].map((f) => ({ latex: `\\${f}(#0)`, label: f })),
      "[(]", "[)]", "[4]", "[5]", "[6]", { latex: "\\cdot", label: "·" }],
    [{ latex: "f^{\\prime}(x)", label: "f′(x)" }, "=", "\\pi", { latex: "\\left|#0\\right|", label: "|x|" }, { latex: "{,}", label: "," }, "[separator-5]", "[1]", "[2]", "[3]", "[-]"],
    // No «return»: the field sends with Enter on a keyboard, and with Send by the input on a phone.
    ["[left]", "[right]", "[backspace]", "[separator-5]", "[0]", "[+]", "[hide-keyboard]"],
  ],
};

/** The field's own words in Norwegian (MathLive has no Norwegian of its own); its menu is off. */
const NORWEGIAN = {
  "keyboard.tooltip.symbols": "Symboler",
  "keyboard.tooltip.greek": "Greske bokstaver",
  "keyboard.tooltip.numeric": "Tall",
  "keyboard.tooltip.alphabetic": "Bokstaver",
  "tooltip.copy to clipboard": "Kopier",
  "tooltip.cut to clipboard": "Klipp ut",
  "tooltip.paste from clipboard": "Lim inn",
  "tooltip.redo": "Gjør om",
  "tooltip.undo": "Angre",
  "tooltip.toggle virtual keyboard": "Vis eller skjul mattetastaturet",
  "tooltip.menu": "Meny",
};

let loading: Promise<typeof import("mathlive")> | null = null;

/** MathLive, set up once for this page: fonts, sounds, language, the decimal comma and the keyboard. */
function loadMathLive() {
  loading ??= import("mathlive").then((ml) => {
    const Field = ml.MathfieldElement;
    // The KaTeX fonts the page has already serve the field; it fetches nothing of its own.
    Field.fontsDirectory = null;
    Field.soundsDirectory = null;
    Field.keypressSound = null;
    Field.plonkSound = null;
    Field.strings = { nb: NORWEGIAN };
    Field.locale = "nb";
    Field.decimalSeparator = ",";
    const keyboard = window.mathVirtualKeyboard;
    keyboard.layouts = [R1_LAYOUT, "alphabetic"];
    // The keyboard lies over the page; the app shrinks by its height so the board and the input stay above it.
    keyboard.addEventListener("geometrychange", () => {
      const height = keyboard.visible ? Math.round(keyboard.boundingRect.height) : 0;
      document.documentElement.style.setProperty("--matte-tastatur", `${height}px`);
    });
    return ml;
  });
  return loading;
}

export function MathInput({ value, onChange, onEnter, onFocusChange, label, disabled, ref }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const field = useRef<MathfieldElement | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  // The latest handlers, for the field's own listeners (set up once).
  const handlers = useRef({ onChange, onEnter, onFocusChange });
  useEffect(() => {
    handlers.current = { onChange, onEnter, onFocusChange };
  });
  const initial = useRef(value);

  useImperativeHandle(ref, () => ({
    focus: () => field.current?.focus(),
    setValue: (latex) => {
      if (field.current) field.current.value = latex;
      handlers.current.onChange(latex);
    },
  }), []);

  useEffect(() => {
    let gone = false;
    loadMathLive()
      .then(({ MathfieldElement: Field }) => {
        if (gone || !host.current) return;
        const mf = new Field();
        mf.className = "chat-matte-felt";
        // Its options take once it is in the page.
        host.current.replaceChildren(mf);
        mf.mathVirtualKeyboardPolicy = "auto";
        mf.smartFence = true;
        mf.popoverPolicy = "off";
        mf.menuItems = [];
        mf.value = initial.current;
        mf.addEventListener("input", () => handlers.current.onChange(mf.value));
        mf.addEventListener("focus", () => handlers.current.onFocusChange(true));
        mf.addEventListener("blur", () => handlers.current.onFocusChange(false));
        mf.addEventListener(
          "keydown",
          (e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
              e.preventDefault();
              e.stopPropagation();
              handlers.current.onEnter();
            }
          },
          { capture: true }
        );
        field.current = mf;
        setReady(true);
        mf.focus();
      })
      .catch(() => {
        if (!gone) setFailed(true);
      });
    return () => {
      gone = true;
      window.mathVirtualKeyboard?.hide();
      document.documentElement.style.removeProperty("--matte-tastatur");
      field.current?.remove();
      field.current = null;
    };
  }, []);

  // The label and the state follow the props.
  useEffect(() => {
    const mf = field.current;
    if (!mf) return;
    mf.setAttribute("aria-label", label);
    mf.disabled = Boolean(disabled);
  }, [label, disabled, ready]);

  // A value set from outside (cleared after sending).
  useEffect(() => {
    const mf = field.current;
    if (mf && mf.value !== value) mf.value = value;
  }, [value, ready]);

  return (
    <div className="chat-matte">
      {/* The field lives here, outside React's own children. */}
      <div ref={host} className="contents" />
      {!ready && (
        <p role="status" className="m-0 px-1 py-2.5 text-[var(--text-secondary)]">
          {failed ? "Matte-feltet kunne ikke lastes. Slå av «Matte» og skriv som vanlig." : "Laster matte-feltet …"}
        </p>
      )}
    </div>
  );
}
