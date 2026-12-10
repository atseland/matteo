"use client";

import { useTutorName } from "@/lib/client/tutor-name";
import Link from "next/link";
import { LogoMark } from "@/components/brand/Logo";
import { PhoneIcon } from "./phone/icons";
import { useConversationRegion } from "@/components/tavla/chat";

/** What the student sends when choosing a suggestion, and how it looks on the button (maths in the maths font). */
const EXAMPLE_PROMPTS: { text: string; label: React.ReactNode }[] = [
  {
    // Checking one's own work: the answer is wrong (the product rule gives 2x·eˣ + x²·eˣ).
    text: "Jeg deriverte x²·eˣ og fikk 2x·eˣ. Har jeg gjort det riktig?",
    label: (
      <>
        Jeg deriverte <M>
          <i>x</i>²·<i>e</i>
          <sup>
            <i>x</i>
          </sup>
        </M>{" "}
        og fikk <M>
          2<i>x</i>·<i>e</i>
          <sup>
            <i>x</i>
          </sup>
        </M>
        . Har jeg gjort det riktig?
      </>
    ),
  },
  { text: "Hva er kjerneregelen, og hvordan bruker jeg den?", label: "Hva er kjerneregelen, og hvordan bruker jeg den?" },
  {
    text: "Hvordan løser jeg likningen e²ˣ = 5?",
    label: (
      <>
        Hvordan løser jeg likningen <M>
          <i>e</i>
          <sup>
            2<i>x</i>
          </sup>{" "}
          = 5
        </M>
        ?
      </>
    ),
  },
  {
    text: "Hva er egentlig en grenseverdi? Jeg skjønner ikke lim.",
    label: "Hva er egentlig en grenseverdi? Jeg skjønner ikke lim.",
  },
];

/** Maths in running text, outside KaTeX. */
function M({ children }: { children: React.ReactNode }) {
  return <span className="font-math text-[1.125em] leading-none">{children}</span>;
}

type Props = {
  onPromptClick: (text: string) => void;
  needsConnection?: boolean;
  /** Show how to send a photo from the phone into this conversation. */
  onSendFromPhone: () => void;
  /**
   * A guest: their phone can't open this conversation, so the photo is added here; and the example conversations,
   * on a phone behind the menu, are pointed to.
   */
  guest?: boolean;
};

export function EmptyState({ onPromptClick, needsConnection, onSendFromPhone, guest = false }: Props) {
  const tutor = useTutorName();
  const region = useConversationRegion();
  if (needsConnection) {
    return (
      <div {...region} className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-4 py-10 sm:px-6">
        <div className="flex w-full max-w-[47.5rem] flex-col items-start gap-4">
          <LogoMark size={56} strokeWidth={2.2} />
          <h2 className="text-[2rem] font-semibold leading-tight tracking-tight sm:text-[2.5rem]">
            Koble til AI-kontoen din
          </h2>
          <p className="max-w-[60ch] text-[1.0625rem] text-[var(--text-secondary)]">
            {tutor} svarer med din egen AI-konto. Logg inn med ChatGPT eller OpenRouter, eller lim inn en API-nøkkel
            fra Google Gemini (gratis nivå), Anthropic eller OpenAI. Vi viser deg stegene.
          </p>
          <Link
            href="/settings#tilkoblinger"
            className="inline-flex min-h-[3.25rem] items-center rounded-full bg-[var(--accent)] px-6 text-[1.0625rem] font-semibold text-[var(--on-accent)] hover:bg-[var(--accent-hover)]"
          >
            Koble til
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div {...region} className="flex flex-1 flex-col items-center overflow-y-auto px-4 pb-6 pt-8 sm:px-6 sm:pt-10 md:justify-center">
      <div className="flex w-full max-w-[47.5rem] flex-col gap-7">
        <div className="flex flex-col gap-4">
          <LogoMark size={56} strokeWidth={2.2} />
          <h2 className="text-[2rem] font-semibold leading-[1.15] tracking-tight sm:text-[2.5rem]">
            Hva kan jeg hjelpe deg med?
          </h2>
          {/* Under the heading, so a guest on a phone sees it without scrolling. */}
          {guest && (
            <p className="text-[0.9375rem] text-[var(--text-secondary)]">
              Vil du se hvordan det fungerer først? Tre ferdige eksempelsamtaler ligger{" "}
              <span className="md:hidden">i menyen øverst til venstre.</span>
              <span className="hidden md:inline">i listen til venstre.</span>
            </p>
          )}
        </div>

        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2" aria-label="Forslag til spørsmål">
          {EXAMPLE_PROMPTS.map((prompt) => (
            <li key={prompt.text} className="flex">
              <button
                type="button"
                onClick={() => onPromptClick(prompt.text)}
                className="min-h-[4.75rem] w-full rounded-2xl border border-[var(--border-hover)] bg-[var(--surface)] px-[18px] py-3.5 text-left text-[var(--text-primary)] transition-colors hover:border-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
              >
                {prompt.label}
              </button>
            </li>
          ))}
        </ul>

        <div className="grid grid-cols-1 gap-3 text-[0.9375rem] sm:grid-cols-2">
          <div className="flex items-start gap-3 rounded-2xl bg-[var(--surface-secondary)] px-4 py-3.5">
            <svg width="24" height="24" viewBox="0 0 20 20" aria-hidden="true" className="shrink-0">
              <circle cx="10" cy="10" r="8" fill="none" stroke="var(--accent)" strokeWidth="2" />
              <circle cx="10" cy="10" r="3" fill="var(--accent)" />
            </svg>
            <p>
              <strong className="font-semibold">Pek på det du lurer på.</strong> Trykk på en formel eller et punkt på en
              graf i et svar, og spør om akkurat det.
            </p>
          </div>
          <div className="flex items-start gap-3 rounded-2xl bg-[var(--surface-secondary)] px-4 py-3.5">
            <PhoneIcon className="shrink-0 text-[var(--accent)]" />
            <p>
              <strong className="font-semibold">Regnet på papir?</strong>{" "}
              {/* On a phone there is nothing to send it from, and a guest's phone can't open the conversation: the
                  photo is added right here. */}
              <span className="md:hidden">Ta bilde av utregningen med + ved skrivefeltet.</span>
              {/* A guest on a laptop: + opens the files, not a camera. */}
              {guest && <span className="hidden md:inline">Legg ved et bilde av utregningen med + ved skrivefeltet.</span>}
              {!guest && (
                <span className="hidden md:inline">
                  Ta bilde med mobilen, så kommer det inn i samtalen her.{" "}
                  <button
                    type="button"
                    onClick={onSendFromPhone}
                    aria-haspopup="dialog"
                    className="-my-2.5 inline-flex min-h-11 items-center font-medium text-[var(--accent)] underline underline-offset-2"
                  >
                    Send bilde fra mobilen
                  </button>
                </span>
              )}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
