import type { MessageSource } from "@/lib/repo/conversations";

const chip =
  "inline-flex items-center rounded-lg bg-[var(--surface-secondary)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)]";

export function SourceReferences({ sources }: { sources: MessageSource[] }) {
  if (sources.length === 0) return null;

  return (
    <div className="mt-3 flex flex-wrap gap-1.5">
      {sources.map((source) =>
        source.url ? (
          <a
            key={source.id}
            href={source.url}
            target="_blank"
            rel="noopener noreferrer"
            title={`${source.kind} på NDLA`}
            className={`${chip} hover:text-[var(--text-primary)] hover:underline`}
          >
            {source.title}
          </a>
        ) : (
          <span key={source.id} title={source.kind} className={chip}>
            {source.title}
          </span>
        )
      )}
    </div>
  );
}
