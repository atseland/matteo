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
  "kilde inline-flex max-w-full items-center gap-1.5 rounded-lg bg-[var(--surface-secondary)] px-2.5 py-1 text-xs text-[var(--text-secondary)]";

export function SourceReferences({ sources }: { sources: MessageSource[] }) {
  const shown = shortSources(sources);
  if (shown.length === 0) return null;

  return (
    // Inline flow, so the label and the chips wrap together like words.
    <div className="mt-2">
      <span className="mr-1.5 align-middle text-xs text-[var(--text-secondary)]">Fra NDLA:</span>
      <ul className="inline" aria-label="Kilder fra NDLA">
        {shown.map((s) => {
          const body = (
            <>
              <span className="min-w-0 truncate font-medium text-[var(--text-primary)]">{s.title}</span>{" "}
              {s.kind && <span className="shrink-0">· {s.kind}</span>}
            </>
          );
          return (
            <li key={s.key} className="my-1 mr-1.5 inline-block max-w-full align-middle">
              {s.url ? (
                <a
                  href={s.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={`${s.path} (åpnes på NDLA i ny fane)`}
                  className={`${chip} hover:bg-[var(--surface-tertiary)] hover:underline`}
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
