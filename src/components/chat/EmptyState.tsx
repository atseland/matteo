"use client";

const EXAMPLE_PROMPTS = [
  "Forklar den deriverte til en funksjon",
  "Hva er kjerneregelen, og hvordan bruker jeg den?",
  "Hvordan løser jeg integralet $\\int x^2 \\, dx$?",
  "Forklar forskjellen mellom bestemt og ubestemt integral",
];

type Props = {
  onPromptClick: (text: string) => void;
};

export function EmptyState({ onPromptClick }: Props) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-6 px-4">
      <div className="text-center">
        <h2 className="text-2xl font-semibold text-gray-800">
          Velkommen til Mattelæreren
        </h2>
        <p className="mt-2 max-w-md text-gray-500">
          Jeg er din AI-tutor for R1-matte. Still meg et spørsmål om derivasjon,
          integrasjon, vektorer, eller last opp et bilde av arbeidet ditt.
        </p>
      </div>

      <div className="grid w-full max-w-lg gap-2">
        {EXAMPLE_PROMPTS.map((prompt) => (
          <button
            key={prompt}
            onClick={() => onPromptClick(prompt)}
            className="rounded-lg border bg-white px-4 py-3 text-left text-sm text-gray-700 transition-colors hover:border-blue-300 hover:bg-blue-50"
          >
            {prompt}
          </button>
        ))}
      </div>
    </div>
  );
}
