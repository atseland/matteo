"use client";

import { useTutorName } from "@/lib/client/tutor-name";
import Image from "next/image";
import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type Ref,
} from "react";
import { BoardTex } from "@/components/canvas/BoardTex";
import { MAX_MESSAGE_LENGTH } from "@/lib/chat-types";
import { withRestored } from "@/lib/client/held-question";
import { mathliveToCas } from "@/lib/math/mathlive-cas";
import type { Pointer } from "@/lib/ui-types";
import { ImageUpload } from "./ImageUpload";
import { MathInput, type MathInputHandle } from "./MathInput";
import { PointerChip } from "./PointerChip";
import { Ring } from "./Ring";

/** Show the character count from here on. */
const COUNTER_FROM = MAX_MESSAGE_LENGTH - 1000;

const COARSE = "(pointer: coarse)";

/** A touch screen: Enter makes a new line there (there is no Shift+Enter), and focusing would pop up the keyboard. */
function useCoarsePointer(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(COARSE);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia(COARSE).matches,
    () => false
  );
}

/** The student's choice of maths mode, kept in this browser. */
const MATH_MODE_KEY = "matteo:mattemodus";
const MATH_MODE_EVENT = "matteo-mattemodus";

function readMathMode(): boolean {
  try {
    return window.localStorage.getItem(MATH_MODE_KEY) === "1";
  } catch {
    return false;
  }
}

function useMathMode(): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(
    (onChange) => {
      window.addEventListener("storage", onChange);
      window.addEventListener(MATH_MODE_EVENT, onChange);
      return () => {
        window.removeEventListener("storage", onChange);
        window.removeEventListener(MATH_MODE_EVENT, onChange);
      };
    },
    readMathMode,
    () => false
  );
  const set = (value: boolean) => {
    try {
      window.localStorage.setItem(MATH_MODE_KEY, value ? "1" : "0");
    } catch {
      // Without storage the choice lasts as long as the page.
    }
    window.dispatchEvent(new Event(MATH_MODE_EVENT));
  };
  return [on, set];
}

export type ChatInputHandle = {
  /** Put text back in the input, e.g. a message the server turned down. */
  restore: (text: string) => void;
  /** Take the focus, e.g. when the student activates a gap's box on the board. */
  focus: () => void;
};

/** The gap the input answers now (board v2): its chip, and how what is typed reads as an answer. */
export type InputGap = {
  /** The line's number, as the box's name says it. */
  number: number;
  /** What the box expects, typeset: the gap's line with the box in it («f′(x) = □»); null if it can't be. */
  prompt: string | null;
  /** What is typed, typeset as it reads as an answer; null when it doesn't read as one (it goes as a message). */
  preview: string | null;
  /** ✕: what is typed goes to the tutor as an ordinary message. */
  onClear: () => void;
};

type Props = {
  /** `answer`: what is typed as CAS syntax (the maths mode's field read as the plain input reads), for a gap. */
  onSend: (message: string, answer: string | null) => void;
  /** What is typed, as CAS syntax, as it is typed: it fills the open gap's box on the board. */
  onDraftChange?: (answer: string) => void;
  /** The maths keyboard opened or closed, once the page has made room for it. */
  onMathKeyboard?: (open: boolean) => void;
  /** The gap the input answers, with its chip (board v2). */
  gap?: InputGap | null;
  /** Offer the maths mode (a MathLive field) beside the plain input (board v2). */
  mathMode?: boolean;
  /** Stop the answer being written. */
  onStop: () => void;
  onImageSelect: (file: File) => void;
  onImageClear: () => void;
  onImageError: (message: string) => void;
  /** Shrink photos in the browser, and make JPEG of HEIC where the browser reads it (the board v2). */
  prepareImages?: boolean;
  imagePreviewUrl: string | null;
  uploading?: boolean;
  /** What is said meanwhile, when it isn't an upload. */
  uploadingText?: string;
  uploadError?: string | null;
  /** Nothing works (no AI connected). */
  disabled?: boolean;
  /** The tutor is answering: the student can write on, but Send is Stopp. */
  answering?: boolean;
  /** Sending waits a moment (a stopped answer is being saved). */
  sendBlocked?: boolean;
  /** What the student points at in an answer, sent with the question. */
  pointer?: Pointer | null;
  onPointerClear?: () => void;
  ref?: Ref<ChatInputHandle>;
};

export function ChatInput({
  onSend,
  onDraftChange,
  onMathKeyboard,
  gap = null,
  mathMode: mathOffered = false,
  onStop,
  onImageSelect,
  onImageClear,
  onImageError,
  prepareImages,
  imagePreviewUrl,
  uploading,
  uploadingText,
  uploadError,
  disabled,
  answering,
  sendBlocked,
  pointer,
  onPointerClear,
  ref,
}: Props) {
  const tutor = useTutorName();
  const [input, setInput] = useState("");
  const [latex, setLatex] = useState("");
  // Maths answers the server turned down while the field held new work, and what the field held when one of them was
  // put back: kept beside it, never over it, until the student puts one in or throws it away.
  const [held, setHeld] = useState<HeldDraft[]>([]);
  const [focused, setFocused] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const mathRef = useRef<MathInputHandle>(null);
  const coarse = useCoarsePointer();
  const [mathChosen, setMathMode] = useMathMode();
  const math = mathOffered && mathChosen;
  const mathText = math ? latex.trim() : "";
  // What is typed as CAS syntax: the plain input as it is, the maths field read into it.
  const answer = math ? (mathText ? mathliveToCas(mathText) : null) : input.trim() || null;

  // The board's gap box follows what is typed.
  const draftOut = useRef(onDraftChange);
  useEffect(() => {
    draftOut.current = onDraftChange;
  });
  useEffect(() => {
    draftOut.current?.(answer ?? "");
  }, [answer]);

  useImperativeHandle(
    ref,
    () => ({
      restore: (text) => {
        // An answer written in maths mode comes back as $…$: into the field, unless the field holds new work, which
        // stays (the answer is offered beside it). The text input's draft is left as it is.
        const inMath = /^\$([\s\S]+)\$$/.exec(text);
        if (mathOffered && inMath) {
          const back = inMath[1];
          if (!math) setMathMode(true);
          if (latex.trim() && latex.trim() !== back.trim()) setHeld((list) => [...list, { id: nextHeldId(), latex: back, sent: true }]);
          else setLatex(back);
          return;
        }
        // Text comes back above what was written since; the field's draft is kept for when the student goes back.
        if (math) setMathMode(false);
        setInput((draft) => withRestored(draft, text));
      },
      focus: () => (math ? mathRef.current?.focus() : textareaRef.current?.focus()),
    }),
    [math, mathOffered, latex, setMathMode]
  );

  // On a laptop, a new or opened conversation is ready to type in. Not on a phone, where it would pop up the keyboard.
  useEffect(() => {
    if (!window.matchMedia(COARSE).matches) textareaRef.current?.focus();
  }, []);

  // Pointing at something starts a question about it, unless the pointing opened a popover of quick questions (on the
  // board), which has the focus then: [data-keeps-focus] marks it.
  useEffect(() => {
    if (!pointer || document.activeElement?.closest("[data-keeps-focus]")) return;
    textareaRef.current?.focus();
  }, [pointer]);

  // Grow with the text, also when it is cleared or put back.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [input]);

  // In maths mode the message is the maths, as $…$ the chat typesets with KaTeX.
  const trimmed = math ? (mathText ? `$${mathText}$` : "") : input.trim();
  const tooLong = trimmed.length > MAX_MESSAGE_LENGTH;
  const empty = !trimmed && !imagePreviewUrl;
  const canSend = !empty && !tooLong && !disabled && !uploading && !sendBlocked && !answering;
  const whyNot = tooLong
    ? `Meldingen er for lang. Kort den ned til ${MAX_MESSAGE_LENGTH} tegn.`
    : uploading
      ? (uploadingText ?? "Venter på at bildet lastes opp.")
      : empty
        ? "Skriv en melding eller legg ved et bilde."
        : undefined;

  function handleSubmit() {
    if (!canSend) return;
    onSend(trimmed, answer);
    if (math) {
      setLatex("");
      // The keyboard goes, so the board has the room for what comes back.
      mathRef.current?.sent();
    } else setInput("");
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // On a touch screen, Enter makes a new line and the button sends.
    if (e.key === "Enter" && !e.shiftKey && !coarse && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSubmit();
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-3 pt-2 pb-[max(0.625rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-5">
      {/* Image preview: the whole photo, so the student can see that the work is readable and the right way up. */}
      {imagePreviewUrl && (
        <div className="mb-3 inline-flex items-start">
          <div className="relative">
            <Image
              src={imagePreviewUrl}
              alt="Valgt bilde"
              width={192}
              height={160}
              unoptimized
              className="h-auto max-h-40 w-auto max-w-48 rounded-xl border border-[var(--border)] bg-[var(--surface-secondary)] object-contain"
            />
            <button
              type="button"
              onClick={onImageClear}
              aria-label="Fjern bilde"
              className="group absolute -top-4 -right-4 flex h-11 w-11 items-center justify-center"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--text-primary)] text-[var(--paper)] shadow-sm transition-colors group-hover:bg-[var(--text-secondary)]">
                <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </span>
            </button>
          </div>
        </div>
      )}

      {pointer && <PointerChip pointer={pointer} onClear={onPointerClear} />}

      {math && held.length > 0 && (
        <HeldDrafts
          held={held}
          onPut={(draft) => {
            // Swapped with what the field holds, so nothing is lost.
            const current = latex.trim();
            setLatex(draft.latex);
            setHeld((list) => [
              ...list.filter((d) => d.id !== draft.id),
              ...(current ? [{ id: nextHeldId(), latex: current, sent: false }] : []),
            ]);
          }}
          onDiscard={(draft) => setHeld((list) => list.filter((d) => d.id !== draft.id))}
        />
      )}

      {gap && !pointer && <GapChip gap={gap} typed={math ? Boolean(mathText) : Boolean(answer)} math={math} />}

      {uploading && (
        <p className="mb-2 text-sm text-[var(--text-secondary)]">
          {uploadingText ?? "Laster opp bilde …"}
        </p>
      )}

      {uploadError && (
        <p role="alert" className="mb-2 text-sm text-[var(--error)]">
          {uploadError}
        </p>
      )}

      {/* Input container. Its border thickens while the student types, since the textarea has no ring of its own. */}
      <div
        className="flex items-end gap-2 rounded-[28px] border bg-[var(--surface)] p-1.5 transition-shadow sm:p-2"
        style={{
          borderColor: focused ? "var(--text-primary)" : "var(--border-hover)",
          boxShadow: focused ? "0 0 0 1px var(--text-primary), var(--shadow-input-focus)" : "var(--shadow-input)",
        }}
      >
        <ImageUpload
          onFileSelect={onImageSelect}
          onError={(error) => onImageError(error.message)}
          disabled={disabled || uploading}
          prepare={prepareImages}
        />

        {math ? (
          <MathInput
            ref={mathRef}
            value={latex}
            onChange={setLatex}
            onEnter={handleSubmit}
            onFocusChange={setFocused}
            onKeyboard={onMathKeyboard}
            label={gap ? `Svar på luka i linje ${gap.number}, med matte-tastatur` : `Matte til ${tutor}`}
            disabled={disabled}
          />
        ) : (
        /* Textarea. 16px or more: iOS zooms in on inputs with smaller text. */
        <textarea
          ref={textareaRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={
            pointer
              ? "Hva lurer du på her?"
              : imagePreviewUrl
                ? "Hva vil du ha hjelp med?"
                : gap
                  ? "Skriv svaret ditt…"
                  : // Beside «Matte» the input is narrower: a short text, on one line.
                    mathOffered
                    ? "Spør om matte…"
                    : "Skriv et mattespørsmål…"
          }
          disabled={disabled}
          aria-label={`Melding til ${tutor}`}
          aria-describedby={trimmed.length > COUNTER_FROM ? "chat-input-count" : undefined}
          enterKeyHint={coarse ? "enter" : "send"}
          rows={1}
          className="textarea-clean min-h-11 min-w-0 flex-1 px-1 py-2.5 text-[max(16px,1rem)] leading-normal text-[var(--text-primary)]"
        />
        )}

        {mathOffered && (
          <button
            type="button"
            aria-pressed={math}
            onClick={() => {
              // Each editor keeps its own draft: switching never writes one over the other.
              setMathMode(!math);
              requestAnimationFrame(() => (math ? textareaRef.current?.focus() : mathRef.current?.focus()));
            }}
            title={math ? "Skriv som vanlig tekst" : "Skriv matte med matte-tastatur"}
            className={`flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-full px-3 text-[0.9375rem] max-sm:w-11 max-sm:px-0 font-medium transition-colors ${
              math
                ? "bg-[var(--accent-light)] text-[var(--text-primary)] ring-2 ring-[var(--accent)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
            }`}
          >
            <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 5h7M7.5 5v14M4 19h7M14 8l6 8M20 8l-6 8" />
            </svg>
            {/* On a phone the field needs the room: the button is the icon, and its name stays «Matte». */}
            <span className="max-sm:sr-only">Matte</span>
          </button>
        )}

        {answering ? (
          <button
            type="button"
            onClick={onStop}
            aria-label="Stopp svaret"
            title="Stopp svaret"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--text-primary)] text-[var(--paper)] transition-colors"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <rect x="4" y="4" width="16" height="16" rx="2" />
            </svg>
          </button>
        ) : (
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!canSend}
            aria-label="Send"
            title={whyNot}
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors ${
              canSend
                ? "cursor-pointer bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)]"
                : "cursor-default bg-[var(--surface-tertiary)] text-[var(--text-tertiary)]"
            }`}
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 19V5M6 11l6-6 6 6" />
            </svg>
          </button>
        )}
      </div>

      {trimmed.length > COUNTER_FROM && (
        <p
          id="chat-input-count"
          className={`mt-1.5 text-right text-sm tabular-nums ${tooLong ? "text-[var(--error)]" : "text-[var(--text-secondary)]"}`}
        >
          {tooLong && "For lang melding. "}
          {trimmed.length.toLocaleString("nb-NO")} / {MAX_MESSAGE_LENGTH.toLocaleString("nb-NO")} tegn
        </p>
      )}

      {/* Disclaimer */}
      <p className="chat-ansvar mt-2 text-center text-sm text-[var(--text-secondary)]">
        {tutor} kan gjøre feil. Dobbeltsjekk viktige svar.
      </p>
    </div>
  );
}

let heldIds = 0;
const nextHeldId = () => `kept-${++heldIds}`;

/** A maths draft kept beside the field: one the server turned down (`sent`), or what the field held before. */
type HeldDraft = { id: string; latex: string; sent: boolean };

/** «Hent tilbake (N)»: the drafts kept beside the field, each to put in (swapped with the field's) or throw away. */
function HeldDrafts({ held, onPut, onDiscard }: { held: HeldDraft[]; onPut: (d: HeldDraft) => void; onDiscard: (d: HeldDraft) => void }) {
  const [open, setOpen] = useState(false);
  const what = (d: HeldDraft) => (d.sent ? "svaret som ikke ble sendt" : "det du skrev");
  return (
    <div className="mb-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-11 items-center rounded-full border border-[var(--border-hover)] px-4 text-[0.9375rem] text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
      >
        Hent tilbake ({held.length})
      </button>
      {open && (
        <ul className="m-0 mt-1 flex list-none flex-col gap-1 p-0">
          {held.map((d) => (
            <li key={d.id} className="flex min-w-0 items-center gap-1">
              <button
                type="button"
                aria-label={`Sett inn ${what(d)}: ${d.latex}`}
                onClick={() => {
                  setOpen(false);
                  onPut(d);
                }}
                className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-xl px-3 text-left text-[0.9375rem] text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
              >
                <span className="shrink-0 text-[var(--text-secondary)]">{d.sent ? "Ikke sendt:" : "Du skrev:"}</span>
                <span className="min-w-0 truncate">
                  <BoardTex latex={d.latex} display={false} from="code" />
                </span>
              </button>
              <button
                type="button"
                aria-label={`Forkast ${what(d)}: ${d.latex}`}
                onClick={() => onDiscard(d)}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
              >
                <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** «Svar: f′(x) = □» above the input (what the box expects), with ✕, and how what is typed reads as the answer. */
function GapChip({ gap, typed, math }: { gap: InputGap; typed: boolean; math: boolean }) {
  return (
    <div className="mb-2 flex min-w-0 flex-col gap-1">
      <div className="flex w-fit max-w-full items-center gap-2 rounded-[22px] border-2 border-[var(--accent)] bg-[var(--accent-light)] py-1 pr-0.5 pl-3 text-[0.9375rem] font-medium text-[var(--text-primary)]">
        <Ring className="shrink-0" />
        {gap.prompt !== null ? (
          <span className="flex min-w-0 items-center gap-1.5">
            <span>Svar:</span>
            <span className="sr-only">luka i linje {gap.number},</span>
            <span className="min-w-0 text-base">
              <BoardTex latex={gap.prompt} display={false} from="code" />
            </span>
          </span>
        ) : (
          <span>Svar på luka i linje {gap.number}</span>
        )}
        <button
          type="button"
          onClick={gap.onClear}
          aria-label="Ikke svar på luka: send som vanlig melding"
          className="flex h-10 w-11 shrink-0 items-center justify-center rounded-full hit-44 hover:bg-[var(--surface)]"
        >
          <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
      {/* How it reads, also where the board's box is out of sight (a phone's keyboard). The field shows it in maths mode. */}
      {typed && (
        <p className="m-0 flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm text-[var(--text-secondary)]" aria-live="polite">
          {gap.preview !== null ? (
            !math && (
              <>
                <span>Slik leses svaret:</span>
                <span className="text-base text-[var(--text-primary)]">
                  <BoardTex latex={gap.preview} display={false} from="code" />
                </span>
              </>
            )
          ) : (
            <span>Dette leses ikke som matte, så det går som en vanlig melding.</span>
          )}
        </p>
      )}
    </div>
  );
}
