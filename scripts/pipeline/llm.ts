/**
 * Structured LLM output through pi.
 *
 * The model is asked to call a `save_chunks` tool whose parameters are the
 * JSON Schema of a zod schema; the arguments are then validated with zod.
 * If a model answers with plain JSON text instead, that is accepted too.
 */
import fs from "node:fs";
import path from "node:path";
import {
  type Credential,
  type CredentialInfo,
  type CredentialStore,
  type ImageContent,
  type Models,
  type TextContent,
} from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { z } from "zod";
import { ROOT } from "../env";
import { CHUNKING_MODEL, RATE_LIMIT_DELAY_MS } from "./config";

/** Reads the auth.json that `npx pi-ai login` writes in the project root. */
class JsonFileCredentialStore implements CredentialStore {
  private queue = Promise.resolve();

  constructor(private readonly file: string) {}

  private readAll(): Record<string, Credential> {
    if (!fs.existsSync(this.file)) return {};
    return JSON.parse(fs.readFileSync(this.file, "utf-8"));
  }

  async read(providerId: string) {
    return this.readAll()[providerId];
  }

  async list(): Promise<CredentialInfo[]> {
    return Object.entries(this.readAll()).map(([providerId, c]) => ({ providerId, type: c.type }));
  }

  modify(providerId: string, fn: (current: Credential | undefined) => Promise<Credential | undefined>) {
    const run = this.queue.then(async () => {
      const all = this.readAll();
      const next = await fn(all[providerId]);
      if (next === undefined) return all[providerId];
      all[providerId] = next;
      fs.writeFileSync(this.file, JSON.stringify(all, null, 2), { mode: 0o600 });
      return next;
    });
    this.queue = run.then(() => undefined, () => undefined);
    return run;
  }

  async delete(providerId: string) {
    await this.modify(providerId, async () => undefined);
    const all = this.readAll();
    delete all[providerId];
    fs.writeFileSync(this.file, JSON.stringify(all, null, 2), { mode: 0o600 });
  }
}

let models: Models | undefined;

function getModels(): Models {
  if (!models) {
    // Unlike the web app, the pipeline runs on the developer's machine, so pi
    // may also use API keys from the environment.
    models = builtinModels({
      credentials: new JsonFileCredentialStore(path.join(ROOT, "auth.json")),
    });
  }
  return models;
}

function getChunkingModel() {
  const [providerId, ...rest] = CHUNKING_MODEL.split("/");
  const model = getModels().getModel(providerId, rest.join("/"));
  if (!model) throw new Error(`Unknown PIPELINE_MODEL "${CHUNKING_MODEL}"`);
  return model;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function parseJsonText(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  return JSON.parse((fenced ? fenced[1] : text).trim());
}

/** Ask the model for output matching `schema`, retrying on rate limits and invalid output. */
export async function generateStructured<T extends z.ZodType>(options: {
  schema: T;
  system: string;
  content: (TextContent | ImageContent)[];
  retries?: number;
}): Promise<z.infer<T>> {
  const { schema, system, content, retries = 3 } = options;
  const model = getChunkingModel();
  const tool = {
    name: "save_chunks",
    description: "Save the structured chunks. Call this exactly once with all chunks.",
    parameters: z.toJSONSchema(schema) as object,
  };

  let lastError: unknown;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const message = await getModels().completeSimple(
        model,
        {
          systemPrompt: `${system}\n\nSvar ved å kalle verktøyet save_chunks én gang.`,
          messages: [{ role: "user", content, timestamp: Date.now() }],
          tools: [tool],
        },
        { reasoning: model.reasoning ? "medium" : undefined, maxTokens: 64_000 }
      );
      if (message.stopReason === "error") throw new Error(message.errorMessage ?? "Model error");

      const call = message.content.find((c) => c.type === "toolCall" && c.name === "save_chunks");
      const raw =
        call?.type === "toolCall"
          ? call.arguments
          : parseJsonText(
              message.content.map((c) => (c.type === "text" ? c.text : "")).join("")
            );
      return schema.parse(raw);
    } catch (error) {
      lastError = error;
      if (attempt === retries) break;
      const delay = RATE_LIMIT_DELAY_MS * 2 ** (attempt - 1);
      console.warn(`    Attempt ${attempt} failed (${(error as Error).message}); retrying in ${delay}ms...`);
      await sleep(delay);
    }
  }
  throw lastError;
}
