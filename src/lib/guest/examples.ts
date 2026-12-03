/**
 * The ready-made example conversations every new guest starts with (data/showcase/). They were written once by the
 * real tutor on this machine, checked, and stored here; copying them in calls no model.
 */
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { ExampleConversation } from "@/lib/repo/guests";
import type { MessageUi } from "@/lib/ui-types";

const messageSchema = z.strictObject({
  role: z.enum(["user", "assistant"]),
  content: z.string().min(1),
  sources: z
    .array(z.strictObject({ id: z.string(), title: z.string(), kind: z.string(), url: z.string().nullable() }))
    .optional(),
  model: z.string().optional(),
  casCalls: z.number().int().min(0).optional(),
  // Figures, videos and pointers as the chat stored them; their shapes are src/lib/ui-types.ts.
  ui: z.array(z.looseObject({ kind: z.enum(["figure", "video", "pointer"]) })).optional(),
  /** A file next to the JSON. */
  image: z.string().regex(/^[a-z0-9-]+\.jpg$/).optional(),
});

const exampleSchema = z.strictObject({ title: z.string().min(1).max(100), messages: z.array(messageSchema).min(2) });

const directory = () => path.join(process.cwd(), "data", "showcase");

async function readExample(file: string): Promise<ExampleConversation> {
  const parsed = exampleSchema.parse(JSON.parse(await readFile(path.join(directory(), file), "utf8")));
  return {
    title: parsed.title,
    messages: await Promise.all(
      parsed.messages.map(async ({ image, ui, ...message }) => ({
        ...message,
        ui: ui as MessageUi[] | undefined,
        image: image ? { mimeType: "image/jpeg", data: await readFile(path.join(directory(), image)) } : undefined,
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
