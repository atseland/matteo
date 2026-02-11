"use client";

type Source = {
  id: string;
  chapter: string;
  topic: string;
  content_type: string;
};

export function SourceReferences({ sources }: { sources: Source[] }) {
  if (!sources || sources.length === 0) return null;

  return (
    <div className="mt-3 flex flex-wrap gap-1.5">
      {sources.map((source) => (
        <span
          key={source.id}
          className="inline-flex items-center rounded-lg px-2.5 py-1 text-xs font-medium"
          style={{
            background: "var(--surface-secondary)",
            color: "var(--text-secondary)",
          }}
        >
          {source.chapter}: {source.topic}
        </span>
      ))}
    </div>
  );
}
