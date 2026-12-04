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

/**
 * The virtual keyboard: at most eight keys in a row, so a key is 44 px or more wide on a 390 px phone (globals.css
 * sizes them). «R1» has what an R1 answer needs most; «Mer» the rest. No «return»: the field sends with Enter on a
 * keyboard, and with Send by the input on a phone.
 */
export const KEYBOARD_LAYOUTS: VirtualKeyboardLayout[] = [
  {
    label: "R1",
    tooltip: "Matte",
    rows: [
      ["x", { latex: "e^{#0}", label: "eˣ" }, { latex: "#@^{#0}", label: "xⁿ" }, "#@^2", "[7]", "[8]", "[9]", { latex: "\\frac{#@}{#0}", label: "a/b" }],
      ["\\sqrt{#0}", "[(]", "[)]", { latex: "\\cdot", label: "·" }, "[4]", "[5]", "[6]", "[-]"],
      [{ latex: "f^{\\prime}(x)", label: "f′(x)" }, "=", "\\pi", { latex: "{,}", label: "," }, "[1]", "[2]", "[3]", "[+]"],
      [{ latex: "\\ln(#0)", label: "ln" }, { latex: "\\left|#0\\right|", label: "|x|" }, "[left]", "[right]", "[0]", "[backspace]", "[hide-keyboard]"],
    ],
  },
  {
    label: "Mer",
    tooltip: "Flere tegn",
    rows: [
      [
        ...["sin", "cos", "tan", "lg"].map((f) => ({ latex: `\\${f}(#0)`, label: f })),
        { latex: "\\sqrt[#0]{#?}", label: "ⁿ√" },
        { latex: "#@!", label: "n!" },
        "\\infty",
        { latex: "\\lim_{x\\to#0}", label: "lim" },
      ],
      ["<", ">", "\\le", "\\ge", "\\ne", { latex: "#@_{#0}", label: "x₁" }, "[left]", "[right]"],
      ["[backspace]", "[hide-keyboard]"],
    ],
  },
  {
    label: "abc",
    tooltip: "Bokstaver",
    rows: [
      ..."abcdefgh ijklmnop qrstuvwx".split(" ").map((row) => row.split("")),
      ["y", "z", "[left]", "[right]", "[backspace]", "[hide-keyboard]"],
    ],
  },
];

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
    keyboard.layouts = KEYBOARD_LAYOUTS;
    // The keyboard lies over the page; the app shrinks by its height so the board and the input stay above it.
    keyboard.addEventListener("geometrychange", () => {
      const height = keyboard.visible ? Math.round(keyboard.boundingRect.height) : 0;
      document.documentElement.style.setProperty("--matte-tastatur", `${height}px`);
    });
    return ml;
  });
  return loading;
}

/** A touch screen: the keyboard opens with the field there. */
const touch = () => window.matchMedia?.("(pointer: coarse)").matches ?? false;

export function MathInput({ value, onChange, onEnter, onFocusChange, label, disabled, ref }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const field = useRef<MathfieldElement | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  // Whether the virtual keyboard is open (MathLive's own state, followed).
  const [open, setOpen] = useState(false);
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
    let unfollow = () => {};
    loadMathLive()
      .then(({ MathfieldElement: Field }) => {
        if (gone || !host.current) return;
        const mf = new Field();
        mf.className = "chat-matte-felt";
        // Its options take once it is in the page.
        host.current.replaceChildren(mf);
        // The page opens and closes the keyboard (the button beside the field, and the field's focus on a phone).
        mf.mathVirtualKeyboardPolicy = "manual";
        mf.smartFence = true;
        mf.popoverPolicy = "off";
        mf.menuItems = [];
        mf.value = initial.current;
        mf.addEventListener("input", () => handlers.current.onChange(mf.value));
        mf.addEventListener("focus", () => {
          handlers.current.onFocusChange(true);
          if (touch()) window.mathVirtualKeyboard.show();
        });
        mf.addEventListener("blur", () => {
          handlers.current.onFocusChange(false);
          // To the keyboard's own button the keyboard stays (it closes it from there); anywhere else it closes. The
          // field's blur doesn't say where the focus went, so where it is once it has moved decides.
          setTimeout(() => {
            const now = document.activeElement;
            if (now !== toggle.current && now !== mf) window.mathVirtualKeyboard.hide();
          });
        });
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
        const keyboard = window.mathVirtualKeyboard;
        const follow = () => setOpen(keyboard.visible);
        keyboard.addEventListener("virtual-keyboard-toggle", follow);
        unfollow = () => keyboard.removeEventListener("virtual-keyboard-toggle", follow);
        setReady(true);
        mf.focus();
      })
      .catch(() => {
        if (!gone) setFailed(true);
      });
    return () => {
      gone = true;
      unfollow();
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
      {ready && (
        // MathLive's own opener takes only a pointer; this one is a button for every way of using the page.
        <button
          ref={toggle}
          type="button"
          aria-expanded={open}
          aria-label={open ? "Skjul mattetastaturet" : "Vis mattetastaturet"}
          title={open ? "Skjul mattetastaturet" : "Vis mattetastaturet"}
          disabled={disabled}
          // A pointer leaves the focus in the field.
          onPointerDown={(e) => e.preventDefault()}
          // From the button on to anything but the field, the keyboard closes, as it does from the field.
          onBlur={() =>
            setTimeout(() => {
              if (document.activeElement !== field.current && document.activeElement !== toggle.current) window.mathVirtualKeyboard.hide();
            })
          }
          onClick={() => {
            const keyboard = window.mathVirtualKeyboard;
            if (keyboard.visible) return keyboard.hide();
            keyboard.show();
            field.current?.focus();
          }}
          className="chat-matte-tastatur flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
        >
          <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="6" width="18" height="12" rx="2" />
            <path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10" />
          </svg>
        </button>
      )}
      {!ready && (
        <p role="status" className="m-0 px-1 py-2.5 text-[var(--text-secondary)]">
          {failed ? "Matte-feltet kunne ikke lastes. Slå av «Matte» og skriv som vanlig." : "Laster matte-feltet …"}
        </p>
      )}
    </div>
  );
}
