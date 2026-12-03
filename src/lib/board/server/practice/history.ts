/**
 * What a conversation has practised, read from its own messages (no table of its own): the practice tasks code put on
 * the board (PracticeTaskUi on the student's «Prøv en lignende») and the verdicts of the student's gap answers
 * (GapAnswerUi), in order. Authorization lives here: only a conversation the session user owns is read.
 */
import { query } from "@/lib/db";
import type { GapAnswerUi, MessageUi, PracticeTaskUi } from "@/lib/ui-types";

export type PracticeHistory = {
  /** The practice tasks code gave, oldest first. */
  tasks: PracticeTaskUi[];
  /** The student's gap answers' verdicts, oldest first. */
  verdicts: GapAnswerUi["verdict"][];
};

export async function practiceHistory(userId: string, conversationId: string): Promise<PracticeHistory> {
  const rows = await query<{ ui: MessageUi[] }>(
    `SELECT m.ui
     FROM messages m
     JOIN conversations c ON c.id = m.conversation_id
     WHERE m.conversation_id = $1 AND c.user_id = $2 AND m.role = 'user'
       AND (m.ui @> '[{"kind":"oving"}]'::jsonb OR m.ui @> '[{"kind":"luke"}]'::jsonb)
     ORDER BY m.created_at, m.id`,
    [conversationId, userId]
  );
  const items = rows.flatMap((r) => r.ui ?? []);
  return {
    tasks: items.filter((u): u is PracticeTaskUi => u.kind === "oving"),
    verdicts: items.filter((u): u is GapAnswerUi => u.kind === "luke").map((u) => u.verdict),
  };
}

/** Right answers in a row at the end (a wrong or undecided answer breaks the run). */
export function rightInARow(verdicts: readonly GapAnswerUi["verdict"][]): number {
  let n = 0;
  for (let i = verdicts.length - 1; i >= 0 && verdicts[i] === "ok"; i--) n++;
  return n;
}
