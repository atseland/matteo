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
  /**
   * An answer was sent: the keyboard closes, so the board has the room again, and on a phone the field lets go of the
   * focus, so a tap on it opens the keyboard again.
   */
  sent: () => void;
};

type Props = {
  value: string;
  onChange: (latex: string) => void;
  /** Enter without Shift: send. */
  onEnter: () => void;
  onFocusChange: (focused: boolean) => void;
  /** The virtual keyboard opened or closed (after the page has made room for it). */
  onKeyboard?: (open: boolean) => void;
  label: string;
  disabled?: boolean;
  ref?: Ref<MathInputHandle>;
};

type Key = string | { latex: string; label: string };

// The keys, by what they are, so the narrow and the wide layouts hold the same ones.
const K = {
  x: "x",
  ex: { latex: "e^{#0}", label: "eˣ" },
  pow: { latex: "#@^{#0}", label: "xⁿ" },
  sq: "#@^2",
  frac: { latex: "\\frac{#@}{#0}", label: "a/b" },
  sqrt: "\\sqrt{#0}",
  dot: { latex: "\\cdot", label: "·" },
  prime: { latex: "f^{\\prime}(x)", label: "f′(x)" },
  comma: { latex: "{,}", label: "," },
  ln: { latex: "\\ln(#0)", label: "ln" },
  abs: { latex: "\\left|#0\\right|", label: "|x|" },
  root: { latex: "\\sqrt[#0]{#?}", label: "ⁿ√" },
  fact: { latex: "#@!", label: "n!" },
  lim: { latex: "\\lim_{x\\to#0}", label: "lim" },
  sub: { latex: "#@_{#0}", label: "x₁" },
} satisfies Record<string, Key>;
const fn = (f: string): Key => ({ latex: `\\${f}(#0)`, label: f });
const NAV = ["[left]", "[right]", "[backspace]", "[hide-keyboard]"];
const letters = (rows: string[]) => rows.map((row) => row.split(""));

/**
 * The virtual keyboard: «R1» has what an R1 answer needs most, «Mer» the rest, «abc» the letters. A key is 44 px or
 * more wide (globals.css sizes them): eight in a row from 390 px, seven on a narrower phone (at 320 px a key is about
 * 41 px). No «return»: the field sends with Enter on a keyboard, and with Send by the input on a phone.
 */
export function keyboardLayouts(width: number): VirtualKeyboardLayout[] {
  const narrow = width < 390;
  const layout = (label: string, tooltip: string, rows: Key[][]): VirtualKeyboardLayout => ({ label, tooltip, rows });
  if (!narrow) {
    return [
      layout("R1", "Matte", [
        [K.x, K.ex, K.pow, K.sq, "[7]", "[8]", "[9]", K.frac],
        [K.sqrt, "[(]", "[)]", K.dot, "[4]", "[5]", "[6]", "[-]"],
        [K.prime, "=", "\\pi", K.comma, "[1]", "[2]", "[3]", "[+]"],
        [K.ln, K.abs, "[left]", "[right]", "[0]", "[backspace]", "[hide-keyboard]"],
      ]),
      layout("Mer", "Flere tegn", [
        [fn("sin"), fn("cos"), fn("tan"), fn("lg"), K.root, K.fact, "\\infty", K.lim],
        ["<", ">", "\\le", "\\ge", "\\ne", K.sub, "[left]", "[right]"],
        ["[backspace]", "[hide-keyboard]"],
      ]),
      layout("abc", "Bokstaver", [...letters(["abcdefgh", "ijklmnop", "qrstuvwx"]), ["y", "z", ...NAV]]),
    ];
  }
  return [
    layout("R1", "Matte", [
      [K.x, K.ex, K.pow, K.sq, "[7]", "[8]", "[9]"],
      [K.sqrt, "[(]", "[)]", K.frac, "[4]", "[5]", "[6]"],
      [K.prime, "=", "\\pi", K.dot, "[1]", "[2]", "[3]"],
      [K.ln, K.abs, K.comma, "[-]", "[0]", "[+]", "[backspace]"],
      ["[left]", "[right]", "[hide-keyboard]"],
    ]),
    layout("Mer", "Flere tegn", [
      [fn("sin"), fn("cos"), fn("tan"), fn("lg"), K.root, K.fact, "\\infty"],
      [K.lim, "<", ">", "\\le", "\\ge", "\\ne", K.sub],
      NAV,
    ]),
    layout("abc", "Bokstaver", [...letters(["abcdefg", "hijklmn", "opqrstu", "vwxyz"]), NAV]),
  ];
}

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

/**
 * What a screen reader says about the field besides its name: maths can be typed on any keyboard, the virtual keyboard
 * is only an aid for a pointer.
 */
export const TYPING_HINT =
  "Du kan skrive matte rett fra tastaturet: / gir brøk, ^ gir eksponent, sqrt gir kvadratrot, og piltastene flytter deg ut av en brøk eller eksponent.";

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
    // Seven or eight keys in a row by the width, set again when the phone turns.
    let narrow: boolean | null = null;
    const fit = () => {
      if (narrow === window.innerWidth < 390) return;
      narrow = window.innerWidth < 390;
      keyboard.layouts = keyboardLayouts(window.innerWidth);
    };
    fit();
    window.addEventListener("resize", fit);
    // The keyboard lies over the page; the app shrinks by its height so the board and the input stay above it.
    keyboard.addEventListener("geometrychange", () => {
      const height = keyboard.visible ? Math.round(keyboard.boundingRect.height) : 0;
      document.documentElement.style.setProperty("--matte-tastatur", `${height}px`);
      // While it is open, a short screen gives the input the room (globals.css).
      document.documentElement.toggleAttribute("data-matte-tastatur", height > 0);
    });
    return ml;
  });
  return loading;
}

/** A touch screen: the keyboard opens with the field there. */
const touch = () => window.matchMedia?.("(pointer: coarse)").matches ?? false;

export function MathInput({ value, onChange, onEnter, onFocusChange, onKeyboard, label, disabled, ref }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const field = useRef<MathfieldElement | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  // Whether the virtual keyboard is open (MathLive's own state, followed).
  const [open, setOpen] = useState(false);
  // The latest handlers, for the field's own listeners (set up once).
  const handlers = useRef({ onChange, onEnter, onFocusChange, onKeyboard });
  useEffect(() => {
    handlers.current = { onChange, onEnter, onFocusChange, onKeyboard };
  });
  const initial = useRef(value);

  useImperativeHandle(ref, () => ({
    focus: () => field.current?.focus(),
    setValue: (latex) => {
      if (field.current) field.current.value = latex;
      handlers.current.onChange(latex);
    },
    sent: () => {
      window.mathVirtualKeyboard?.hide();
      if (touch()) field.current?.blur();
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
        // After the page has taken the keyboard's height (loadMathLive's own listener comes first).
        const resized = () => handlers.current.onKeyboard?.(keyboard.visible);
        keyboard.addEventListener("virtual-keyboard-toggle", follow);
        keyboard.addEventListener("geometrychange", resized);
        unfollow = () => {
          keyboard.removeEventListener("virtual-keyboard-toggle", follow);
          keyboard.removeEventListener("geometrychange", resized);
        };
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
      document.documentElement.removeAttribute("data-matte-tastatur");
      field.current?.remove();
      field.current = null;
    };
  }, []);

  // The label and the state follow the props.
  useEffect(() => {
    const mf = field.current;
    if (!mf) return;
    mf.setAttribute("aria-label", label);
    // On the field, and on the box inside it that takes the focus (MathLive passes on only the name).
    mf.setAttribute("aria-description", TYPING_HINT);
    mf.shadowRoot?.querySelector('[role="textbox"]')?.setAttribute("aria-description", TYPING_HINT);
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
