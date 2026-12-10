/**
 * The checks of the showcase export (export.ts), apart from the database so they can be tested: which database it may
 * read, what a fixture may not hold, and the texts a human reads before the fixture is used.
 */
import { parseExample } from "@/lib/guest/examples";
import { PLACEHOLDER, UUID } from "@/lib/guest/example-ids";

/** The export reads only a database on this machine: a recording is never taken from a shared or production one. */
export function isLocalDatabase(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const { hostname } = new URL(url);
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
  } catch {
    return false;
  }
}

/**
 * Why the fixture's text can't be written: an id that isn't a placeholder, an e-mail address or a local path, or a
 * fixture the app would refuse to load (the same schema, so a bad export never breaks seeding for every guest).
 */
export function fixtureProblems(text: string): string[] {
  const problems: string[] = [];
  const leftover = [...text.matchAll(UUID)].map((m) => m[0]).filter((id) => !PLACEHOLDER.test(id));
  if (leftover.length) problems.push(`Ids left in the fixture: ${leftover.join(", ")}`);
  if (/[\w.+-]+@[\w-]+\.[\w.]+/.test(text)) problems.push("An e-mail address is left in the fixture.");
  if (/\/(Users|home|private|tmp)\//.test(text)) problems.push("A local path is left in the fixture.");
  try {
    parseExample(JSON.parse(text));
  } catch (error) {
    problems.push(`The app would refuse the fixture: ${error instanceof Error ? error.message : String(error)}`);
  }
  return problems;
}

/** Every text a guest will read in the example, message by message, for the human to review before it is used. */
export function reviewText(fixture: { title: string; messages: { role: string; content: string; ui?: Record<string, unknown>[] }[] }): string {
  const lines = [`# ${fixture.title}`];
  for (const [i, m] of fixture.messages.entries()) {
    const parts = (m.ui ?? []).map((u) => String(u.kind)).filter((k) => k !== "setninger");
    lines.push("", `[${i}] ${m.role}${parts.length ? ` (${parts.join(", ")})` : ""}:`, m.content);
  }
  return lines.join("\n");
}
