/**
 * Dev only: write one conversation from the local database as a guest example (data/showcase/), with its board v2.
 * Record the conversation in the app first (TAVLE_V2=1, a test user on the developer's Codex login), then:
 *
 *   npx tsx scripts/showcase/export.ts <conversation id> "Eksempel: Grenseverdier" data/showcase/01-grenseverdier.json
 *
 * The repo is public, so nothing of the recording's own is kept: every id (the steps', the answers', a gap's key, and
 * any other UUID in the board) becomes a placeholder that insertExampleConversations replaces with a new id per guest,
 * and the user, the conversation and the message ids are left out. The export refuses to write if a UUID other than a
 * placeholder, an e-mail address or a local path is left. «Prøv en lignende» is left out of the answers: its offer
 * lives in practice_offers, which isn't copied. Photos aren't exported; add them by hand as for the other examples.
 */
import "../env";
import { writeFile } from "node:fs/promises";
import { getPool, query } from "@/lib/db";
import { placeholderId, PLACEHOLDER, UUID } from "@/lib/guest/example-ids";

const [conversationId, title, out] = process.argv.slice(2);
if (!conversationId || !title || !out) throw new Error('Usage: npx tsx scripts/showcase/export.ts <conversation id> "<title>" <out.json>');

type Row = Record<string, unknown>;

const messages = await query<{ id: string; role: string; content: string; sources: Row[]; model: string | null; cas_calls: number; ui: Row[]; image_id: string | null }>(
  `SELECT id, role, content, sources, model, cas_calls, ui, image_id FROM messages WHERE conversation_id = $1 ORDER BY created_at, id`,
  [conversationId]
);
if (!messages.length) throw new Error(`No messages in ${conversationId}`);
if (messages.some((m) => m.image_id)) throw new Error("The conversation has a photo: add it to the fixture by hand.");

const [board] = await query<{ version: number; state: Row; secrets: Row }>(
  "SELECT version, state, secrets FROM board_states WHERE conversation_id = $1",
  [conversationId]
);
const steps = await query<{ id: string; message_id: string | null; answer_id: string; n: number; version: number; step: Row; state: Row; secrets: Row }>(
  "SELECT id, message_id, answer_id, n, version, step, state, secrets FROM board_steps WHERE conversation_id = $1 ORDER BY version",
  [conversationId]
);
await getPool().end();

// Each id the recording made gets a placeholder: the steps' first (by version), then the answers', then the rest as
// they come.
const ids = new Map<string, string>();
const placeholder = (id: string) => {
  if (!ids.has(id)) ids.set(id, placeholderId(ids.size + 1));
  return ids.get(id)!;
};
for (const s of steps) placeholder(s.id);
for (const s of steps) placeholder(s.answer_id);
const scrub = <T>(value: T): T => JSON.parse(JSON.stringify(value).replace(UUID, (id) => placeholder(id)));

const position = new Map(messages.map((m, i) => [m.id, i]));
const fixture = {
  title,
  messages: messages.map((m) => {
    const ui = m.ui.filter((u) => u.kind !== "ovelse");
    return {
      role: m.role,
      content: m.content,
      ...(m.sources.length ? { sources: m.sources } : {}),
      ...(m.model ? { model: m.model } : {}),
      ...(m.cas_calls ? { casCalls: m.cas_calls } : {}),
      ...(ui.length ? { ui: scrub(ui) } : {}),
    };
  }),
  ...(board
    ? {
        board: {
          version: board.version,
          state: scrub(board.state),
          secrets: scrub(board.secrets),
          steps: steps.map((s) => {
            const message = s.message_id === null ? undefined : position.get(s.message_id);
            if (message === undefined) throw new Error(`Step ${s.version} belongs to no message of the conversation.`);
            return { id: placeholder(s.id), answer: placeholder(s.answer_id), message, n: s.n, version: s.version, step: scrub(s.step), state: scrub(s.state), secrets: scrub(s.secrets) };
          }),
        },
      }
    : {}),
};

const text = `${JSON.stringify(fixture, null, 2)}\n`;
const leftover = [...text.matchAll(UUID)].map((m) => m[0]).filter((id) => !PLACEHOLDER.test(id));
if (leftover.length) throw new Error(`Ids left in the fixture: ${leftover.join(", ")}`);
if (/[\w.+-]+@[\w-]+\.[\w.]+/.test(text)) throw new Error("An e-mail address is left in the fixture.");
if (/\/(Users|home|private|tmp)\//.test(text)) throw new Error("A local path is left in the fixture.");
await writeFile(out, text);
console.log(`${out}: ${messages.length} messages, ${steps.length} board steps, board version ${board?.version ?? 0}, ${ids.size} ids replaced.`);
