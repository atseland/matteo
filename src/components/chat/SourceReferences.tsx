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
    <div className="mt-2 flex flex-wrap gap-1">
      {sources.map((source) => (
        <span
          key={source.id}
          className="inline-flex items-center rounded-full bg-blue-50 px-2 py-0.5 text-xs text-blue-700"
        >
          {source.chapter}: {source.topic}
        </span>
      ))}
    </div>
  );
}
