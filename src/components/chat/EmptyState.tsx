"use client";

import { useTutorName } from "@/lib/client/tutor-name";
import Link from "next/link";

const EXAMPLE_PROMPTS = [
  {
    // Checking one's own work: the answer is wrong (the product rule gives 2x·eˣ + x²·eˣ).
    text: "Jeg deriverte x²·eˣ og fikk 2x·eˣ. Har jeg gjort det riktig?",
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M9 11l3 3 8-8" />
        <path d="M20 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
      </svg>
    ),
  },
  {
    text: "Hva er kjerneregelen, og hvordan bruker jeg den?",
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10" />
        <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
        <line x1="12" y1="17" x2="12.01" y2="17" />
      </svg>
    ),
  },
  {
    text: "Hvordan løser jeg likningen e²ˣ = 5?",
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
      </svg>
    ),
  },
  {
    text: "Hvordan finner jeg grenseverdien når x går mot 2 i (x² − 4)/(x − 2)?",
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <line x1="8" y1="6" x2="21" y2="6" />
        <line x1="8" y1="12" x2="21" y2="12" />
        <line x1="8" y1="18" x2="21" y2="18" />
        <line x1="3" y1="6" x2="3.01" y2="6" />
        <line x1="3" y1="12" x2="3.01" y2="12" />
        <line x1="3" y1="18" x2="3.01" y2="18" />
      </svg>
    ),
  },
];

type Props = {
  onPromptClick: (text: string) => void;
  needsConnection?: boolean;
};

export function EmptyState({ onPromptClick, needsConnection }: Props) {
  const tutor = useTutorName();
  if (needsConnection) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-4 text-center">
        <h2 className="text-2xl font-semibold tracking-tight">Koble til AI-kontoen din</h2>
        <p className="max-w-md text-sm leading-relaxed text-[var(--text-secondary)]">
          {tutor} bruker din egen AI-konto. Logg inn med ChatGPT, eller bruk en API-nøkkel
          fra Gemini (gratis nivå), Anthropic eller OpenRouter.
        </p>
        <Link
          href="/settings"
          className="rounded-xl bg-[var(--text-primary)] px-4 py-2.5 text-sm font-medium text-[var(--surface)] hover:opacity-90"
        >
          Koble til
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-8 px-4">
      <div className="text-center">
        <h2
          className="text-2xl font-semibold tracking-tight sm:text-3xl"
          style={{ color: "var(--text-primary)" }}
        >
          Hva kan jeg hjelpe deg med?
        </h2>
      </div>

      <div className="grid w-full max-w-2xl grid-cols-1 gap-2 sm:grid-cols-2">
        {EXAMPLE_PROMPTS.map((prompt) => (
          <button
            key={prompt.text}
            onClick={() => onPromptClick(prompt.text)}
            className="group flex items-start gap-3 rounded-2xl border px-4 py-3.5 text-left text-sm transition-all"
            style={{
              borderColor: "var(--border)",
              color: "var(--text-secondary)",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.borderColor = "var(--border-hover)";
              e.currentTarget.style.background = "var(--surface-secondary)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.borderColor = "var(--border)";
              e.currentTarget.style.background = "transparent";
            }}
          >
            <span
              className="mt-0.5 shrink-0"
              style={{ color: "var(--text-tertiary)" }}
            >
              {prompt.icon}
            </span>
            <span className="leading-relaxed">{prompt.text}</span>
          </button>
        ))}
      </div>

      <ul className="max-w-2xl space-y-1.5 text-center text-sm leading-relaxed text-[var(--text-secondary)]">
        <li>Lurer du på noe i et svar? Trykk på en formel eller et punkt på en graf for å spørre om akkurat det.</li>
        <li>Regner du på papir? Ta bilde av utregningen med mobilen og send det i samme samtale.</li>
      </ul>
    </div>
  );
}
