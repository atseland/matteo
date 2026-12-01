import type { MessageSource } from "@/lib/repo/conversations";

const TYPE_LABELS: Record<string, string> = {
  theory: "Teori",
  rule: "Regel",
  example: "Eksempel",
  exercise: "Oppgave",
  exam_question: "Eksamensoppgave",
  solution: "Løsning",
};

export function SourceReferences({ sources }: { sources: MessageSource[] }) {
  if (sources.length === 0) return null;

  return (
    <div className="mt-3 flex flex-wrap gap-1.5">
      {sources.map((source) => (
        <span
          key={source.id}
          title={TYPE_LABELS[source.content_type] ?? source.content_type}
          className="inline-flex items-center rounded-lg bg-[var(--surface-secondary)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)]"
        >
          {source.chapter}: {source.topic}
        </span>
      ))}
    </div>
  );
}
