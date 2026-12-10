/**
 * The ready-made example conversations every new guest starts with (data/showcase/). They were written once by the
 * real tutor on this machine (the app's chat, through the developer's Codex login), the maths checked with the CAS,
 * reviewed (and edited by hand where an answer gave the solution away), and stored here with everything the chat stored
 * with them: boards, graphs with their tables, what the student pointed at, the photo. Copying them in calls no model, and they show exactly as the live answers did.
 *
 * An example recorded with the board v2 (TAVLE_V2=1) carries its board (`board`: board_states and board_steps, written
 * with scripts/showcase/export.ts) and no old boards in its messages; its ids are placeholders (example-ids.ts).
 */
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { boardSecretsSchema, boardStateSchema, gapMismatches } from "@/lib/board/server/state-schema";
import { boardStepSchema } from "@/lib/board/stream";
import { detectImageType } from "@/lib/images";
import type { ExampleConversation } from "@/lib/repo/guests";
import type { MessageUi } from "@/lib/ui-types";
import { ROLE_SLOTS } from "@/lib/board/roles";
import { PLACEHOLDER } from "./example-ids";

// The shapes of src/lib/ui-types.ts, strictly: a fixture with a field the page doesn't know, or without one it needs,
// is refused rather than shown half.
const id = z.string().regex(/^[a-z0-9-]{1,40}$/);
const range = z.tuple([z.number(), z.number()]);

const figureFields = {
  kind: z.literal("figure"),
  id,
  title: z.string().optional(),
  x: range,
  y: range,
  curves: z.array(
    z.strictObject({ label: z.string(), expression: z.string(), segments: z.array(z.array(z.tuple([z.number(), z.number()]))) })
  ),
  points: z.array(
    z.strictObject({ label: z.string(), x: z.number(), y: z.number(), open: z.boolean().optional(), on: z.string().optional() })
  ),
  lines: z.array(z.strictObject({ label: z.string(), axis: z.enum(["x", "y"]), value: z.number() })),
  table: z.strictObject({ x: z.array(z.number()), values: z.array(z.array(z.number().nullable())) }).optional(),
};

const boardSchema = z.strictObject({
  kind: z.literal("board"),
  id,
  title: z.string().optional(),
  lines: z.array(
    z.strictObject({
      latex: z.string().min(1),
      status: z.enum(["riktig", "din_tur"]).optional(),
      check: z.string().optional(),
      note: z.string().optional(),
    })
  ),
  marks: z.array(
    z.strictObject({ line: z.number().int().min(1), start: z.number().int().optional(), end: z.number().int().optional(), label: z.string() })
  ),
  graph: z
    .strictObject({ ...figureFields, band: z.strictObject({ from: z.number(), to: z.number(), label: z.string().optional() }).optional() })
    .optional(),
  step: z.strictObject({ n: z.number().int(), of: z.number().int() }).optional(),
});

// A pointer at a graph in an answer may name the answer by its id, which a copy doesn't keep: fixtures leave it out.
const pointerSchema = z.union([
  z.strictObject({ kind: z.literal("pointer"), target: z.literal("formula"), latex: z.string().min(1) }),
  z.strictObject({
    kind: z.literal("pointer"),
    target: z.literal("point"),
    figure: id,
    label: z.string(),
    x: z.number(),
    y: z.number(),
    point: z.number().int().optional(),
    open: z.boolean().optional(),
    curve: z.string().optional(),
    expression: z.string().optional(),
  }),
  z.strictObject({ kind: z.literal("pointer"), target: z.literal("curve"), figure: id, label: z.string(), expression: z.string().optional() }),
  z.strictObject({
    kind: z.literal("pointer"),
    target: z.literal("board"),
    board: id,
    line: z.number().int().min(1),
    start: z.number().int().optional(),
    end: z.number().int().optional(),
    latex: z.string().min(1),
  }),
  z.strictObject({
    kind: z.literal("pointer"),
    target: z.literal("board-graph"),
    board: id,
    label: z.string(),
    x: z.number(),
    y: z.number(),
    point: z.number().int().optional(),
    open: z.boolean().optional(),
    curve: z.string().optional(),
  }),
]);

// The board v2's own: the student's answer in a gap, where each sentence of an answer starts and which step it goes
// with, an approved reading of a photo, and what the student pointed at on the board. («Prøv en lignende» isn't kept:
// its offer isn't copied.)
const boardV2UiSchema = z.union([
  z.strictObject({
    kind: z.literal("luke"),
    gap: z.string(),
    answer: z.string(),
    latex: z.string(),
    verdict: z.enum(["ok", "feil", "uavklart"]),
    closed: z.boolean().optional(),
    part: z.boolean().optional(),
    dropped: z.strictObject({ from: z.number().int(), to: z.number().int() }).optional(),
  }),
  z.strictObject({
    kind: z.literal("setninger"),
    segments: z.array(z.strictObject({ at: z.number().int().min(0), version: z.number().int().positive().nullable() })),
  }),
  z.strictObject({ kind: z.literal("avlesning"), field: z.string(), corrected: z.boolean(), block: z.string() }),
  z.strictObject({
    kind: z.literal("peking"),
    phrase: z.array(
      z.union([z.strictObject({ text: z.string() }), z.strictObject({ latex: z.string(), say: z.string(), slot: z.enum(ROLE_SLOTS).optional() })])
    ),
    paths: z.array(z.string()),
    block: z.string(),
  }),
]);

const uiSchema = z.union([
  z.strictObject(figureFields),
  z.strictObject({ kind: z.literal("video"), id, title: z.string(), url: z.url(), page: z.string() }),
  boardSchema,
  pointerSchema,
  boardV2UiSchema,
]);

const messageSchema = z.strictObject({
  role: z.enum(["user", "assistant"]),
  content: z.string().min(1),
  sources: z
    .array(z.strictObject({ id: z.string(), title: z.string(), kind: z.string(), url: z.string().nullable() }))
    .optional(),
  model: z.string().optional(),
  casCalls: z.number().int().min(0).optional(),
  ui: z.array(uiSchema).optional(),
  /** A photo the student sent: a JPEG next to the JSON (the Docker image takes only *.json and *.jpg from there). */
  image: z.string().regex(/^[a-z0-9-]+\.jpg$/).optional(),
});

const placeholder = z.string().regex(PLACEHOLDER);

/**
 * The board v2 of an example: the board as it ends (board_states) and every step (board_steps), each with the message
 * it belongs to by its position in `messages`. Steps are numbered by version from 1 up to the board's, and a step's
 * own id and version are its row's.
 */
const boardV2Schema = z.strictObject({
  version: z.number().int().positive(),
  state: boardStateSchema,
  secrets: boardSecretsSchema,
  steps: z
    .array(
      z.strictObject({
        id: placeholder,
        answer: placeholder,
        message: z.number().int().min(0),
        n: z.number().int().positive(),
        version: z.number().int().positive(),
        step: boardStepSchema,
        state: boardStateSchema,
        secrets: boardSecretsSchema,
      })
    )
    .min(1),
});

const exampleSchema = z
  .strictObject({ title: z.string().min(1).max(100), messages: z.array(messageSchema).min(2), board: boardV2Schema.optional() })
  .superRefine(({ messages, board }, ctx) => {
    if (!board) return;
    if (messages.some((m) => m.ui?.some((u) => u.kind === "board"))) {
      ctx.addIssue({ code: "custom", message: "an example with the board v2 has no old boards in its messages" });
    }
    board.steps.forEach((s, i) => {
      if (s.version !== i + 1 || s.step.version !== s.version || s.step.n !== s.n || s.step.id !== s.id) {
        ctx.addIssue({ code: "custom", path: ["board", "steps", i], message: "steps are numbered 1, 2, … and match their rows" });
      }
      if (s.message >= messages.length) ctx.addIssue({ code: "custom", path: ["board", "steps", i, "message"], message: "no such message" });
    });
    if (board.steps.at(-1)!.version !== board.version || board.state.version !== board.version) {
      ctx.addIssue({ code: "custom", path: ["board", "version"], message: "the board is its last step's" });
    }
    // The gaps the board draws are the ones its secrets hold, at the end and after every step.
    for (const message of gapMismatches(board.state, board.secrets)) ctx.addIssue({ code: "custom", path: ["board"], message });
    board.steps.forEach((s, i) => {
      for (const message of gapMismatches(s.state, s.secrets)) ctx.addIssue({ code: "custom", path: ["board", "steps", i], message });
    });
  });

/**
 * An example as a fixture holds it (the JSON), checked strictly: what the app reads at a guest's first visit, and what
 * the export checks before it writes one.
 */
export const parseExample = (json: unknown) => exampleSchema.parse(json);

const directory = () => path.join(process.cwd(), "data", "showcase");

async function readImage(file: string) {
  const data = await readFile(path.join(directory(), file));
  const mimeType = detectImageType(data);
  if (mimeType !== "image/jpeg") throw new Error(`${file} is not a JPEG image`);
  return { mimeType, data };
}

async function readExample(file: string): Promise<ExampleConversation> {
  const parsed = parseExample(JSON.parse(await readFile(path.join(directory(), file), "utf8")));
  return {
    title: parsed.title,
    // The board as code wrote it; the fixture is the export of a stored board.
    board: parsed.board as ExampleConversation["board"],
    messages: await Promise.all(
      parsed.messages.map(async ({ image, ui, ...message }) => ({
        ...message,
        ui: ui satisfies MessageUi[] | undefined,
        image: image ? await readImage(image) : undefined,
      }))
    ),
  };
}

let cached: Promise<ExampleConversation[]> | undefined;

/** The examples in the order the guest sees them (by file name); read from disk once. */
export function loadExampleConversations(): Promise<ExampleConversation[]> {
  cached ??= readdir(directory())
    .then((files) => Promise.all(files.filter((f) => f.endsWith(".json")).sort().map(readExample)))
    .catch((error) => {
      cached = undefined;
      throw error;
    });
  return cached;
}
