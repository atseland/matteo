/**
 * The tutor ends an answer that leaves work to the student with a paragraph that starts «**Din tur:**» (see the system
 * prompt, src/lib/rag/context.ts). The chat shows that paragraph, and what follows it, as its own block.
 */
const LEAD_IN = /(^|\n[ \t]*\n)[ \t]*\*\*Din tur(?::\*\*|\*\*[ \t]*:)[ \t]*/g;

export function splitYourTurn(text: string): { body: string; yourTurn: string | null } {
  let last: RegExpExecArray | null = null;
  for (const match of text.matchAll(LEAD_IN)) last = match as RegExpExecArray;
  if (!last) return { body: text, yourTurn: null };
  const yourTurn = text.slice(last.index + last[0].length).trim();
  // While the answer streams in, the lead-in can arrive before what it leads in to.
  if (!yourTurn) return { body: text.slice(0, last.index), yourTurn: null };
  return { body: text.slice(0, last.index).trimEnd(), yourTurn };
}
