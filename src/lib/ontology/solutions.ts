/**
 * NDLA's worked solutions to exams ("Løsning eksamen våren 2022"), filed under the tasks they answer. The solution
 * files repeat each task with a "Løsning" line before its answer, and number the subtasks (1., 2., …) where the exams
 * letter them (a), b), …). Solutions are for checking a student's work, never shown as content.
 */
import { slugify } from "./segment";

/** One answered part: "del-1/oppgave-2" or "del-2/oppgave-2#3" (the third subtask), with its question and answer. */
export type SolvedPart = { task: string; subtask: number | null; question: string; solution: string };

/** "Løsning", "**Løsning:**" or "### Løsning": the line before an answer. */
const SOLUTION_LINE = /^\s*(#{1,6}\s*)?(\*\*)?Løsning(er|sforslag)?:?(\*\*)?:?\s*$/;
const NUMBERED = /^(\d{1,2})\.\s+\S/;

/** Split one task's body into its numbered subtasks' questions and answers. */
function splitTask(body: string[]): { subtask: number | null; question: string; solution: string }[] {
  const markers = body.flatMap((line, i) => (SOLUTION_LINE.test(line) ? [i] : []));
  if (!markers.length) return [];
  const parts: { subtask: number | null; question: string; solution: string }[] = [];
  let questionStart = 0;
  let expected = 1;
  for (const [k, marker] of markers.entries()) {
    const end = markers[k + 1] ?? body.length;
    // The answer runs until the next subtask's number ("2.  Bestem …"), which starts the next question.
    let next = end;
    if (k + 1 < markers.length) {
      for (let i = end - 1; i > marker; i--) {
        const m = body[i].match(NUMBERED);
        if (m && Number(m[1]) === expected + 1) {
          next = i;
          break;
        }
      }
    }
    const question = body.slice(questionStart, marker).join("\n").trim();
    const numbered = question.match(/(?:^|\n)(\d{1,2})\.\s+\S/);
    const subtask = numbered && Number(numbered[1]) === expected ? expected : markers.length > 1 ? expected : null;
    parts.push({ subtask, question, solution: body.slice(marker + 1, next).join("\n").trim() });
    questionStart = next;
    expected++;
  }
  return parts;
}

/** The answered parts of a solution file, by task. */
export function parseSolutionDocument(body: string): SolvedPart[] {
  const parts: SolvedPart[] = [];
  let del: string | null = null;
  let task: string | null = null;
  let lines: string[] = [];
  const flush = () => {
    if (task) for (const p of splitTask(lines)) parts.push({ task, ...p });
    lines = [];
  };
  for (const line of body.split("\n")) {
    const heading = SOLUTION_LINE.test(line) ? null : line.match(/^(#{1,3})\s*(.*)$/);
    if (heading) {
      const slug = slugify(heading[2]);
      if (/^del-\d$/.test(slug)) {
        flush();
        del = slug;
        task = null;
        continue;
      }
      if (/^oppgave-\d+$/.test(slug)) {
        flush();
        task = del ? `${del}/${slug}` : slug;
        continue;
      }
      if (!slug) continue;
    }
    lines.push(line);
  }
  flush();
  return parts;
}

/** Numbers and words in a text, for telling whether two versions of a task are the same task. */
function tokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/\\[a-z]+/g, " ")
      .match(/[\p{L}]{4,}|\d+(?:[.,]\d+)?/gu) ?? []
  );
}

/** How much of the shorter text's vocabulary the other shares (0–1). */
export function overlap(a: string, b: string): number {
  const x = tokens(a);
  const y = tokens(b);
  if (!x.size || !y.size) return 0;
  let shared = 0;
  for (const t of x) if (y.has(t)) shared++;
  return shared / Math.min(x.size, y.size);
}
