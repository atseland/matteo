/**
 * Dev only: write one conversation from the local database as a guest example (data/showcase/), with its board v2.
 * Record the conversation in the app first (TAVLE_V2=1, a test user on the developer's Codex login), then:
 *
 *   npx tsx scripts/showcase/export.ts <conversation id> "Eksempel: Grenseverdier" data/showcase/01-grenseverdier.json
 *   npx tsx scripts/showcase/export.ts <conversation id> "Eksempel: Derivere x²·eˣ" data/showcase/02-derivere-produkt.json 02-derivere-produkt.jpg
 *
 * It reads only a database on this machine (DATABASE_URL on localhost), checks the fixture with the schema the app
 * loads it with, and prints every text of it for a human to review before it is used.
 *
 * The repo is public, so nothing of the recording's own is kept: every id (the steps', the answers', a gap's key, and
 * any other UUID in the board) becomes a placeholder that insertExampleConversations replaces with a new id per guest,
 * and the user, the conversation and the message ids are left out. The export refuses to write if a UUID other than a
 * placeholder, an e-mail address or a local path is left. «Prøv en lignende» is left out of the answers: its offer
 * lives in practice_offers, which isn't copied. A photo isn't exported: name the JPEG already in data/showcase/ that
 * the student's photo message shows (the fourth argument).
 */
import "../env";
import { writeFile } from "node:fs/promises";
import { getPool, query } from "@/lib/db";
import { placeholderId, UUID } from "@/lib/guest/example-ids";
import { fixtureProblems, isLocalDatabase, reviewText } from "./fixture";

const [conversationId, title, out, image] = process.argv.slice(2);
if (!conversationId || !title || !out) throw new Error('Usage: npx tsx scripts/showcase/export.ts <conversation id> "<title>" <out.json> [photo.jpg]');
if (!isLocalDatabase(process.env.DATABASE_URL)) throw new Error("DATABASE_URL must point at a database on this machine (localhost).");

type Row = Record<string, unknown>;

const messages = await query<{ id: string; role: string; content: string; sources: Row[]; model: string | null; cas_calls: number; ui: Row[]; image_id: string | null }>(
  `SELECT id, role, content, sources, model, cas_calls, ui, image_id FROM messages WHERE conversation_id = $1 ORDER BY created_at, id`,
  [conversationId]
);
if (!messages.length) throw new Error(`No messages in ${conversationId}`);
const photos = messages.filter((m) => m.image_id).length;
if (photos > 1 || (photos === 1) !== Boolean(image)) throw new Error(`The conversation has ${photos} photos: name the one JPEG for its photo message.`);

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
      ...(m.image_id ? { image } : {}),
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
const problems = fixtureProblems(text);
if (problems.length) throw new Error(problems.join("\n"));
await writeFile(out, text);
console.log(`${reviewText(fixture)}\n`);
console.log(`${out}: ${messages.length} messages, ${steps.length} board steps, board version ${board?.version ?? 0}, ${ids.size} ids replaced.`);
