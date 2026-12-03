import type { MessageSource } from "@/lib/repo/conversations";

/** How many sources an answer shows: the best ones, so the list doesn't push the answer off a phone screen. */
const MAX_SOURCES = 3;

const KINDS: Record<string, string> = {
  teori: "Teori",
  eksempel: "Eksempel",
  oppgave: "Oppgave",
  eksamensoppgave: "Eksamen",
};

/** Markdown left in NDLA titles ("en funksjon av *x*?"), and a trailing colon ("Eksempel:"). */
export function plainTitle(title: string): string {
  return title
    .replace(/(\*\*|__|\*|_|`)(\S(?:.*?\S)?)\1/g, "$2")
    .replace(/[*`]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s*:$/, "");
}

export type ShortSource = { key: string; title: string; kind: string; path: string; url: string | null };

/**
 * The sources as the student sees them: the topic (first part of the breadcrumb) and what kind of text it is, each
 * once, at most three. The whole breadcrumb stays available as a tooltip.
 */
export function shortSources(sources: MessageSource[]): ShortSource[] {
  const out: ShortSource[] = [];
  const seen = new Set<string>();
  for (const s of sources) {
    const parts = s.title.split("›").map(plainTitle).filter(Boolean);
    const title = parts[0] ?? plainTitle(s.title);
    const kind = KINDS[s.kind] ?? (s.kind ? s.kind[0].toUpperCase() + s.kind.slice(1) : "");
    const key = `${title.toLowerCase()}|${kind}`;
    if (!title || seen.has(key) || (s.url && seen.has(s.url))) continue;
    seen.add(key);
    if (s.url) seen.add(s.url);
    out.push({ key, title, kind, path: parts.join(" › "), url: s.url });
    if (out.length === MAX_SOURCES) break;
  }
  return out;
}

const chip =
  "kilde inline-flex min-h-11 max-w-full items-center rounded-full border border-[var(--border-hover)] bg-[var(--surface)] px-3.5 text-[0.9375rem] text-[var(--text-primary)] no-underline";

/** «Fra NDLA:» and up to three chips under an answer, each a link to the page on NDLA. */
export function SourceReferences({ sources }: { sources: MessageSource[] }) {
  const shown = shortSources(sources);
  if (shown.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[0.9375rem] text-[var(--text-secondary)]">Fra NDLA:</span>
      {/* The list takes part in the row, so the chips wrap together with the label. */}
      <ul className="contents" aria-label="Kilder fra NDLA">
        {shown.map((s) => {
          const body = (
            <>
              <span className="min-w-0 truncate">{s.title}</span>{" "}
              {/* The space above is for the link's name; in the flex row, the margin makes it. */}
              {s.kind && <span className="ml-1 shrink-0">· {s.kind}</span>}
            </>
          );
          return (
            <li key={s.key} className="min-w-0 max-w-full">
              {s.url ? (
                <a
                  href={s.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={`${s.path} (åpnes på NDLA i ny fane)`}
                  className={`${chip} transition-colors hover:border-[var(--text-primary)] hover:bg-[var(--surface-secondary)]`}
                >
                  {body}
                </a>
              ) : (
                <span title={s.path} className={chip}>
                  {body}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
