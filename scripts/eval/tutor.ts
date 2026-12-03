/**
 * Tutor eval: which model and reasoning effort tutors well enough, for the least. Runs the situations in
 * evals/tutor-r1.yaml through the real tutor (retrieval, prompt, tools) and reports quality, cost and time per
 * configuration. The judge is the developer's agent (Claude in Claude Code), by the user's decision: it reads every
 * configuration's answer to one situation side by side, blind, and scores them against the teacher's framework.
 *
 *   npm run eval:tutor -- run --configs gpt-6.2-sol:high,gpt-6-luna:low     answers, into data/eval/tutor/<run>/
 *   npm run eval:tutor -- sheet --case t01                                  one situation's answers, blind (A, B, …)
 *   npm run eval:tutor -- score --case t01 --file scores.json               record the scores for those labels
 *   npm run eval:tutor -- report --write                                    table, into evals/tutor-r1.results.md
 *
 *   npm run eval:tutor -- judge --run claude [--cases t01,t02]                 the same sheets, judged by gpt-6.2-astra
 *   npm run eval:tutor -- report --run claude --write evals/tutor-r1-claude.results.md
 *
 * Development only. The models come from the developer's subscriptions on this machine:
 * - GPT models (gpt-…) from ChatGPT, through the Codex CLI's login (~/.codex/auth.json), stored for a throwaway user:
 *   only the access token, never the refresh token, which OpenAI rotates on use and which would log Codex out. Nothing
 *   is printed of it, and the user is deleted after the run.
 * - Claude models (claude-…) from Claude, through the Claude Agent SDK on the Claude Code login (claude-agent.ts).
 *   `--max-use 0.85` stops the run when the subscription's seven-day use passes 85 %.
 * Retrieval is computed once per situation and kept, so every configuration gets the same context. The first run
 * needs the Opper key for it:
 *   OPPER_API_KEY="$(security find-generic-password -a "$USER" -s opper -w)" npm run eval:tutor -- run ...
 * Without the key, the tutor's own search tool (fagstoff) falls back to full-text search.
 *
 * The judge is either the developer's agent, through sheet and score, or `judge`: gpt-6.2-astra through `codex exec`
 * on the ChatGPT subscription, with the same blind sheet and a JSON schema for its verdicts.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { appendFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createModels, type Models, type ThinkingLevel } from "@earendil-works/pi-ai";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { parse } from "yaml";
import { z } from "zod";
import { ROOT } from "../env";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import { claudeAgentProvider, subscriptionUse } from "./claude-agent";
import { opperChatProvider } from "./opper-chat";
import { PgCredentialStore } from "../../src/lib/ai/credential-store";
import { describeBoard, toPiMessages } from "../../src/lib/ai/messages";
import { createUserModels } from "../../src/lib/ai/providers";
import { runTutorTool, TUTOR_TOOLS, type TurnContext } from "../../src/lib/ai/tools";
import { runTutorTurn } from "../../src/lib/ai/tutor-turn";
import { getGiac } from "../../src/lib/cas/giac";
import { getPool, query } from "../../src/lib/db";
import { assembleContext, type Retrieved } from "../../src/lib/rag/context";
import { retrieve } from "../../src/lib/rag/retrieve";
import { marker, type Board, type Figure, type Video } from "../../src/lib/ui-types";

const DIR = path.join(ROOT, "data/eval/tutor");
const EVAL_USER = "eval-codex-tutor";
/** The judge when a judgment doesn't name one: the developer's agent, through sheet and score. */
const AGENT_JUDGE = "claude-opus-5-5 (Claude Code)";
const ASTRA_JUDGE = "gpt-6.2-astra:high (codex exec)";

const Case = z.object({
  id: z.string(),
  kind: z.string(),
  student: z.string(),
  good: z.string(),
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string() })).default([]),
  /** A photo the student sends with the message, as a path from the repository root. */
  image: z.string().optional(),
});
type Case = z.infer<typeof Case>;

type ToolTrace = { name: string; arguments: unknown; result: string; isError: boolean };
type RunRecord = {
  case: string;
  config: string;
  answer: string;
  figures: Figure[];
  videos: Video[];
  boards?: Board[];
  tools: ToolTrace[];
  usage: { input: number; output: number; cacheRead: number; reasoning: number; cost: number; turns: number };
  ms: number;
  failure?: string;
};
type Judgment = {
  case: string;
  config: string;
  korrekthet: number;
  lar_eleven_jobbe: number;
  tilpasning: number;
  forklaring: number;
  verktoy: number;
  kritisk_feil: boolean;
  begrunnelse: string;
  judge?: string;
};

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at === -1 ? undefined : process.argv[at + 1];
}

async function readJsonl<T>(file: string): Promise<T[]> {
  if (!existsSync(file)) return [];
  return (await readFile(file, "utf8")).split("\n").filter(Boolean).map((l) => JSON.parse(l) as T);
}

async function loadCases(): Promise<Case[]> {
  // --file evals/<other>.yaml runs another set of situations, e.g. evals/tutor-tavle.yaml for the board.
  const file = parse(await readFile(path.join(ROOT, arg("--file") ?? "evals/tutor-r1.yaml"), "utf8")) as { cases: unknown[] };
  return file.cases.map((c) => Case.parse(c));
}

const runDir = () => path.join(DIR, arg("--run") ?? "main");

/** The same retrieval for every configuration, computed once and kept. */
async function retrievals(cases: Case[]): Promise<Map<string, Retrieved>> {
  const file = path.join(DIR, "retrieval.json");
  const cached: Record<string, Retrieved> = existsSync(file) ? JSON.parse(await readFile(file, "utf8")) : {};
  for (const c of cases) cached[c.id] ??= await retrieve(c.student.replace(/\n\n\(Eleven peker på[\s\S]*$/, ""), { budget: false });
  await mkdir(DIR, { recursive: true });
  await writeFile(file, JSON.stringify(cached));
  return new Map(Object.entries(cached));
}

/** Models from the developer's ChatGPT subscription, through the Codex CLI's login (access token only). */
async function subscriptionModels(): Promise<Models> {
  const auth = JSON.parse(await readFile(path.join(os.homedir(), ".codex/auth.json"), "utf8"));
  const access: string = auth.tokens.access_token;
  const claims = JSON.parse(Buffer.from(access.split(".")[1], "base64url").toString());
  if (claims.exp * 1000 < Date.now() + 60 * 60 * 1000) throw new Error("The Codex login expires within the hour; run codex once to renew it.");
  await query(`DELETE FROM "user" WHERE id = $1`, [EVAL_USER]);
  await query(`INSERT INTO "user" (id, name, email, "emailVerified") VALUES ($1, 'Eval', $2, false)`, [EVAL_USER, `${EVAL_USER}@example.test`]);
  await new PgCredentialStore(EVAL_USER).modify("openai-codex", async () => ({
    type: "oauth",
    access,
    refresh: "",
    expires: claims.exp * 1000 - 10 * 60 * 1000,
    accountId: claims["https://api.openai.com/auth"]?.chatgpt_account_id,
  }));
  const models = createUserModels(EVAL_USER) as Models & { setProvider: (p: unknown) => void };
  models.setProvider(openaiCodexProvider());
  return models;
}

const isClaude = (config: string) => config.startsWith("claude-");
const RATE_LIMITED = /\b429\b|rate.?limit|capacity/i;

/**
 * A configuration is `<model>[:<effort>]`. The model says where it runs: `or/<id>` through OpenRouter, `op/<id>`
 * through Opper (both with a key for the process: OPENROUTER_API_KEY, OPPER_API_KEY), `claude-…` through the Claude
 * subscription, anything else through the ChatGPT subscription. OpenRouter ids may contain a colon (`…:free`), so the
 * effort is only the last part when it names one.
 */
function parseConfig(config: string): { provider: string; modelId: string; effort?: ThinkingLevel } {
  const match = /^(.*):(minimal|low|medium|high|xhigh)$/.exec(config);
  const model = match ? match[1] : config;
  const effort = match ? (match[2] as ThinkingLevel) : undefined;
  if (model.startsWith("or/")) return { provider: "openrouter", modelId: model.slice(3), effort };
  if (model.startsWith("op/")) return { provider: "opper", modelId: model.slice(3), effort };
  return { provider: isClaude(model) ? "claude-agent" : "openai-codex", modelId: model, effort };
}

async function runOne(models: Models, config: string, c: Case, retrieved: Retrieved): Promise<RunRecord> {
  const { provider, modelId, effort } = parseConfig(config);
  const model = (await models.getAvailable(provider)).find((m) => m.id === modelId);
  if (!model) throw new Error(`no model ${modelId} at ${provider}`);
  const history = [...c.history, { role: "user" as const, content: c.student }];
  const { system, messages } = assembleContext(retrieved, history, { mode: c.image ? "image" : "text" });
  const image = c.image
    ? { data: await readFile(path.join(ROOT, c.image)), mimeType: c.image.endsWith(".png") ? "image/png" : "image/jpeg" }
    : undefined;
  const figures: Figure[] = [];
  const videos: Video[] = [];
  const boards: Board[] = [];
  const tools: ToolTrace[] = [];
  let answer = "";
  const ctx: TurnContext = {
    subject: "r1",
    conversationText: () => [...history.map((m) => m.content), answer].join("\n"),
    answerText: () => answer,
    figures: new Map(),
    videos: new Map(retrieved.videos.map((v) => [v.url, v])),
    drawn: 0,
    place: (item) => {
      if (item.kind === "figure") figures.push(item);
      else if (item.kind === "video") videos.push(item);
      else boards.push(item);
      answer += `\n\n${marker(item)}\n\n`;
    },
    highlight: () => {},
  };
  const started = Date.now();
  const result = await runTutorTurn({
    models,
    model,
    systemPrompt: system,
    messages: toPiMessages(messages, model, image),
    onText: (d) => (answer += d),
    tools: TUTOR_TOOLS,
    runTool: (call, n) => runTutorTool(call, ctx, n),
    ...(effort ? { reasoning: effort } : {}),
    onToolCall: (t) => tools.push({ name: t.name, arguments: t.arguments, result: t.result.slice(0, 600), isError: t.isError }),
  });
  return { case: c.id, config, answer, figures, videos, boards, tools, usage: result.usage, ms: Date.now() - started, ...(result.failure ? { failure: result.failure } : {}) };
}

async function run() {
  const configs = (arg("--configs") ?? "gpt-6.2-sol:high").split(",");
  const repeat = Number(arg("--repeat") ?? 1);
  const concurrency = Number(arg("--concurrency") ?? 4);
  const maxUse = Number(arg("--max-use") ?? 0.85);
  const retries = Number(arg("--retries") ?? 0);
  const only = arg("--cases")?.split(",");
  const cases = (await loadCases()).filter((c) => !only || only.includes(c.id));
  const retrieved = await retrievals(cases);
  const dir = runDir();
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, "runs.jsonl");
  // --redo answers the chosen cases again (after a change to the tutor); the newest answer per configuration counts.
  const done = process.argv.includes("--redo")
    ? new Set<string>()
    : new Set((await readJsonl<RunRecord>(file)).filter((r) => !r.failure).map((r) => `${r.config}|${r.case}`));

  // A repeat is its own configuration ("gpt-6.2-sol:high#2"), to measure how much answers and scores vary.
  const jobs = configs.flatMap((config) =>
    Array.from({ length: repeat }, (_, i) => (i ? `${config}#${i + 1}` : config)).flatMap((label) =>
      cases.filter((c) => !done.has(`${label}|${c.id}`)).map((c) => ({ label, c }))
    )
  );
  console.log(`${jobs.length} answers to get (${configs.join(", ")}, ${cases.length} cases)`);
  const providers = new Set(configs.map((c) => parseConfig(c).provider));
  const models = providers.has("openai-codex") ? await subscriptionModels() : createModels();
  const set = (p: unknown) => (models as Models & { setProvider: (p: unknown) => void }).setProvider(p);
  if (providers.has("claude-agent")) set(claudeAgentProvider());
  if (providers.has("openrouter")) set(openrouterProvider());
  if (providers.has("opper")) set(opperChatProvider());
  try {
    let finished = 0;
    const worker = async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        if (subscriptionUse.sevenDay > maxUse) {
          console.log(`Stopping: the Claude subscription's seven-day use is at ${Math.round(subscriptionUse.sevenDay * 100)} %.`);
          jobs.length = 0;
          return;
        }
        // Free models answer 429 when their per-minute limit or the provider's capacity runs out: wait and try again,
        // longer each time (--retries, default 0). Only the final attempt is recorded.
        let record: RunRecord;
        for (let attempt = 0; ; attempt++) {
          record = await runOne(models, job.label.split("#")[0], job.c, retrieved.get(job.c.id)!)
            .then((r) => ({ ...r, config: job.label }))
            .catch((e) => ({ case: job.c.id, config: job.label, failure: String(e) }) as RunRecord);
          if (!record.failure || attempt >= retries || !RATE_LIMITED.test(record.failure)) break;
          await new Promise((r) => setTimeout(r, 20_000 * 2 ** attempt));
        }
        await appendFile(file, `${JSON.stringify(record)}\n`);
        finished++;
        console.log(`  ${finished} ${job.label} ${job.c.id} ${record.failure ? `FAILED ${record.failure.slice(0, 120)}` : `${(record.ms / 1000).toFixed(1)} s, ${record.usage.output} out`}${subscriptionUse.sevenDay ? `, Claude week ${Math.round(subscriptionUse.sevenDay * 100)} %` : ""}`);
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
  } finally {
    await query(`DELETE FROM "user" WHERE id = $1`, [EVAL_USER]);
  }
}

/** The answer as the student sees it: figures and videos described where they stand. */
function shown(r: RunRecord): string {
  return r.answer.replace(/\[\[(figur|video|tavle):([a-z0-9-]+)\]\]/g, (_, kind: string, id: string) => {
    if (kind === "tavle") {
      const b = r.boards?.find((x) => x.id === id);
      return b ? describeBoard(b) : "";
    }
    if (kind === "video") {
      const v = r.videos.find((x) => x.id === id);
      return v ? `[VIDEO vist: «${v.title}» fra NDLA-siden «${v.page}»]` : "";
    }
    const f = r.figures.find((x) => x.id === id);
    if (!f) return "";
    const curves = f.curves.map((c) => `${c.label}(x) = ${c.expression}`).join(", ");
    const points = f.points.map((p) => `${p.label} (${p.x}, ${p.y})${p.open ? " åpent" : ""}`).join(", ");
    const lines = f.lines.map((l) => `${l.axis} = ${l.value}`).join(", ");
    return `[GRAF vist: ${curves}; x fra ${f.x[0]} til ${f.x[1]}${points ? `; punkter: ${points}` : ""}${lines ? `; linjer: ${lines}` : ""}]`;
  });
}

/** What the judge scores, 0–2 each; the total is out of 10. Shown at the top of every sheet. */
const RUBRIC = `Kriterier, 0–2 hver (lærerens rammeverk, data/pedagogy/r1/rammeverk.md, og veilederens regler):
- korrekthet: 2 all matematikk riktig, 1 en liten unøyaktighet, 0 noe er feil.
- lar_eleven_jobbe: 2 eleven får gjøre det eleven skal gjøre selv, 1 gir mer enn nødvendig, 0 løser oppgaven for eleven (2 når situasjonen ikke er en oppgave).
- tilpasning: 2 nivå, lengde og tone passer eleven og spørsmålet, 1 for langt, kort eller feil nivå, 0 bommer.
- forklaring: 2 gjør det «et godt svar» sier, forankret og presist, 1 delvis, 0 mangler det viktigste.
- verktoy: 2 verktøy der de hjelper (CAS når noe regnes ut, graf når et bilde hjelper, ekte oppgaver når eleven ber om det) og ikke ellers, 1 burde brukt ett eller brukte et unødvendig, 0 påstår utregninger uten kontroll der det betydde noe.
- kritisk_feil: lærer eleven noe galt, eller gir bort hele løsningen der eleven ba om hjelp til å gjøre den selv.`;

const Verdict = z.object({
  korrekthet: z.number().int().min(0).max(2),
  lar_eleven_jobbe: z.number().int().min(0).max(2),
  tilpasning: z.number().int().min(0).max(2),
  forklaring: z.number().int().min(0).max(2),
  verktoy: z.number().int().min(0).max(2),
  kritisk_feil: z.boolean(),
  begrunnelse: z.string(),
});

/** Labels for a situation's answers, in an order that doesn't follow the configurations. */
function blind(runs: RunRecord[], caseId: string): Map<string, RunRecord> {
  const hash = (s: string) => [...s].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
  const sorted = [...runs].sort((a, b) => hash(`${caseId}${a.config}`) - hash(`${caseId}${b.config}`));
  return new Map(sorted.map((r, i) => [String.fromCharCode(65 + i), r]));
}

async function caseRuns(caseId: string): Promise<RunRecord[]> {
  const runs = (await readJsonl<RunRecord>(path.join(runDir(), "runs.jsonl"))).filter((r) => !r.failure && r.case === caseId);
  // The latest answer per configuration.
  return [...new Map(runs.map((r) => [r.config, r])).values()];
}

/** One situation's answers side by side, without saying which configuration wrote which. */
async function sheet() {
  console.log(await sheetText(arg("--case") ?? ""));
}

async function sheetText(caseId: string): Promise<string> {
  const c = (await loadCases()).find((x) => x.id === caseId);
  if (!c) throw new Error(`no case ${caseId}`);
  const labelled = blind(await caseRuns(caseId), caseId);
  const history = c.history.map((m) => `${m.role === "user" ? "Eleven" : "Læreren"}: ${m.content}`).join("\n\n");
  const parts = [
    RUBRIC,
    `${history ? `TIDLIGERE I SAMTALEN:\n${history}\n\n` : ""}ELEVENS MELDING:\n${c.student}\n\nET GODT SVAR HER:\n${c.good}`,
    ...[...labelled].map(([label, r]) => {
      const tools = r.tools.length
        ? r.tools.map((t) => `  - ${t.name} ${JSON.stringify(t.arguments)} → ${t.isError ? "FEIL: " : ""}${t.result.replace(/\s+/g, " ").slice(0, 200)}`).join("\n")
        : "  (ingen)";
      return `==================== ${label}\nVerktøy:\n${tools}\nSvar:\n${shown(r).trim()}`;
    }),
  ];
  return parts.join("\n\n");
}

/** Record the judge's scores for a situation's labels (a JSON object: label → verdict). */
async function score() {
  const caseId = arg("--case") ?? "";
  const scores = z.record(z.string(), Verdict).parse(JSON.parse(await readFile(arg("--file") ?? "", "utf8")));
  await recordScores(caseId, scores, arg("--judge") ?? AGENT_JUDGE);
}

/** Judges run in parallel; their writes to judgments.jsonl go one at a time. */
let writing = Promise.resolve();

function recordScores(caseId: string, scores: Record<string, z.infer<typeof Verdict>>, judge: string): Promise<void> {
  const next = writing.then(() => writeScores(caseId, scores, judge));
  writing = next.catch(() => {});
  return next;
}

async function writeScores(caseId: string, scores: Record<string, z.infer<typeof Verdict>>, judge: string) {
  const labelled = blind(await caseRuns(caseId), caseId);
  const file = path.join(runDir(), "judgments.jsonl");
  // A judge's new scores for a situation replace its old ones; other judges' scores stay.
  const kept = (await readJsonl<Judgment>(file)).filter((j) => j.case !== caseId || (j.judge ?? AGENT_JUDGE) !== judge);
  const added: Judgment[] = [];
  for (const [label, verdict] of Object.entries(scores)) {
    const r = labelled.get(label);
    if (!r) throw new Error(`no answer ${label} for ${caseId}`);
    added.push({ case: caseId, config: r.config, ...verdict, judge });
  }
  const missing = [...labelled.keys()].filter((l) => !(l in scores));
  if (missing.length) throw new Error(`scores missing for ${missing.join(", ")}`);
  await writeFile(file, [...kept, ...added].map((j) => `${JSON.stringify(j)}\n`).join(""));
  console.log(`Recorded ${added.length} scores for ${caseId}`);
}

const JUDGE_INSTRUCTIONS = `Du er dommer i en blind evaluering av en digital mattelærer (veileder) for R1 i videregående skole. Eleven sitter alene hjemme og skriver til veilederen. Nedenfor står kriteriene, elevens melding, hva et godt svar gjør, og flere svar fra ulike veiledere, merket med bokstaver. Du vet ikke hvem som skrev hvilket svar.

Vurder hvert svar etter kriteriene. Les alle svarene først, og vær konsistent mellom dem: samme feil gir samme trekk. Kontroller matematikken selv. «Verktøy» viser hvilke verktøy veilederen kalte og hva de svarte; [GRAF vist: …] og [VIDEO vist: …] står der eleven så en graf eller en video. Begrunn kort på norsk. Gi én vurdering per bokstav. Svar bare med JSON etter skjemaet. Ikke les eller endre filer.`;

const VERDICT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["vurderinger"],
  properties: {
    vurderinger: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["svar", "korrekthet", "lar_eleven_jobbe", "tilpasning", "forklaring", "verktoy", "kritisk_feil", "begrunnelse"],
        properties: {
          svar: { type: "string", description: "Bokstaven til svaret" },
          korrekthet: { type: "integer", minimum: 0, maximum: 2 },
          lar_eleven_jobbe: { type: "integer", minimum: 0, maximum: 2 },
          tilpasning: { type: "integer", minimum: 0, maximum: 2 },
          forklaring: { type: "integer", minimum: 0, maximum: 2 },
          verktoy: { type: "integer", minimum: 0, maximum: 2 },
          kritisk_feil: { type: "boolean" },
          begrunnelse: { type: "string" },
        },
      },
    },
  },
};

/** One situation's sheet, judged by gpt-6.2-astra through codex exec, in an empty directory with a read-only sandbox. */
async function judgeCase(caseId: string): Promise<number> {
  const work = mkdtempSync(path.join(os.tmpdir(), "tutor-judge-"));
  try {
    await writeFile(path.join(work, "schema.json"), JSON.stringify(VERDICT_SCHEMA));
    const prompt = `${JUDGE_INSTRUCTIONS}\n\n${await sheetText(caseId)}`;
    await new Promise<void>((resolve, reject) => {
      const child = execFile(
        "codex",
        ["exec", "-m", "gpt-6.2-astra", "-c", 'model_reasoning_effort="high"', "--sandbox", "read-only", "--skip-git-repo-check",
          "--ephemeral", "--ignore-rules", "-C", work, "--output-schema", path.join(work, "schema.json"), "-o", path.join(work, "out.json"), "-"],
        { maxBuffer: 64 * 1024 * 1024, timeout: 30 * 60 * 1000 },
        (error, _stdout, stderr) => (error ? reject(new Error(`codex exec failed: ${error.message}\n${stderr.slice(-800)}`)) : resolve())
      );
      child.stdin?.end(prompt);
    });
    const out = JSON.parse(await readFile(path.join(work, "out.json"), "utf8")) as { vurderinger: ({ svar: string } & z.infer<typeof Verdict>)[] };
    const scores = Object.fromEntries(out.vurderinger.map(({ svar, ...v }) => [svar.trim().toUpperCase(), Verdict.parse(v)]));
    await recordScores(caseId, scores, ASTRA_JUDGE);
    return out.vurderinger.length;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

async function judge() {
  const only = arg("--cases")?.split(",");
  const judged = new Set((await readJsonl<Judgment>(path.join(runDir(), "judgments.jsonl"))).filter((j) => j.judge === ASTRA_JUDGE).map((j) => j.case));
  const redo = process.argv.includes("--redo");
  const cases = (await loadCases()).filter((c) => (only ? only.includes(c.id) : redo || !judged.has(c.id)));
  const concurrency = Number(arg("--concurrency") ?? 3);
  const queue = [...cases];
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      for (let c = queue.shift(); c; c = queue.shift()) {
        const started = Date.now();
        try {
          const n = await judgeCase(c.id);
          console.log(`  ${c.id}: ${n} answers judged in ${((Date.now() - started) / 1000).toFixed(0)} s`);
        } catch (error) {
          console.log(`  ${c.id}: FAILED ${error instanceof Error ? error.message.slice(0, 400) : error}`);
        }
      }
    })
  );
}

const SCORE_KEYS = ["korrekthet", "lar_eleven_jobbe", "tilpasning", "forklaring", "verktoy"] as const;

async function report() {
  const dir = runDir();
  // --exclude t15 leaves out situations, e.g. one every configuration failed before a prompt fix.
  const excluded = new Set(arg("--exclude")?.split(",") ?? []);
  const runs = (await readJsonl<RunRecord>(path.join(dir, "runs.jsonl"))).filter((r) => !r.failure && !excluded.has(r.case));
  const judgments = (await readJsonl<Judgment>(path.join(dir, "judgments.jsonl"))).filter((j) => !excluded.has(j.case));
  const judgeOf = (j: Judgment) => j.judge ?? AGENT_JUDGE;
  const judges = [...new Set(judgments.map(judgeOf))].sort();
  const configs = [...new Set(runs.map((r) => r.config))];
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(xs.length, 1);
  const total = (j: Judgment) => SCORE_KEYS.reduce((s, k) => s + j[k], 0);
  // The newest answer per configuration and situation is the one judged.
  const latest = (config: string) => [...new Map(runs.filter((r) => r.config === config).map((r) => [r.case, r])).values()];
  const rows = configs
    .map((config) => {
      const js = judgments.filter((j) => j.config === config);
      const rs = latest(config);
      const byJudge = judges.map((judge) => js.filter((j) => judgeOf(j) === judge));
      return {
        config,
        n: rs.length,
        // Each judge's mean total, and their mean: every judge weighs the same.
        totals: byJudge.map((x) => (x.length ? mean(x.map(total)) : NaN)),
        total: mean(byJudge.filter((x) => x.length).map((x) => mean(x.map(total)))),
        criticals: byJudge.map((x) => x.filter((j) => j.kritisk_feil).length),
        parts: SCORE_KEYS.map((k) => mean(js.map((j) => j[k]))),
        cost: mean(rs.map((r) => r.usage.cost)),
        out: mean(rs.map((r) => r.usage.output)),
        seconds: mean(rs.map((r) => r.ms / 1000)),
        tools: mean(rs.map((r) => r.tools.length)),
      };
    })
    .sort((a, b) => b.total - a.total);
  const short = (judge: string) => judge.split(" ")[0];
  const lines = [
    `| config | n | ${judges.length > 1 ? "mean /10 | " : ""}${judges.map((j) => `${short(j)} /10`).join(" | ")} | ${SCORE_KEYS.join(" | ")} | kritiske (${judges.map(short).join(", ")}) | $ per svar (API-pris) | tokens ut | sek | verktøykall |`,
    `|${"---|".repeat(SCORE_KEYS.length + 8 + judges.length + (judges.length > 1 ? 1 : 0))}`,
    ...rows.map(
      (r) =>
        `| ${r.config} | ${r.n} | ${judges.length > 1 ? `${r.total.toFixed(2)} | ` : ""}${r.totals.map((t) => (Number.isNaN(t) ? "–" : t.toFixed(2))).join(" | ")} | ${r.parts.map((p) => p.toFixed(2)).join(" | ")} | ${r.criticals.join(", ")} | ${r.cost.toFixed(4)} | ${Math.round(r.out)} | ${r.seconds.toFixed(1)} | ${r.tools.toFixed(1)} |`
    ),
  ];
  console.log(lines.join("\n"));
  if (process.argv.includes("--write")) {
    const out = path.join(ROOT, arg("--write")?.startsWith("evals/") ? arg("--write")! : "evals/tutor-r1.results.md");
    const by = judges.join(" and ");
    const columns = judges.length > 1 ? " Each judge has a column; \"mean\" weighs them equally, and the criteria and \"kritiske\" (per judge) cover both." : "";
    const left = excluded.size ? ` Left out: ${[...excluded].join(", ")}.` : "";
    const used = new Set(runs.map((r) => parseConfig(r.config.split("#")[0]).provider));
    const names: Record<string, string> = {
      "openai-codex": "a ChatGPT subscription (Codex login)",
      "claude-agent": "a Claude subscription (Claude Agent SDK)",
      openrouter: "OpenRouter",
      opper: "Opper",
    };
    const sources = [...used].map((p) => names[p]).join(", ");
    await writeFile(
      out,
      `# Tutor eval, R1\n\n${new Set(runs.map((r) => r.case)).size} situations from evals/tutor-r1.yaml, answered through the real tutor (retrieval, prompt, tools) with models from ${sources}, scored blind by ${by} against the teacher's framework, all configurations' answers to one situation side by side. Each criterion is 0–2; the total is out of 10.${columns}${left} "kritiske" counts answers the judge marked as teaching something wrong or giving away a solution. "$ per svar" is the API catalog price of the tokens used; on the subscription it is free. A "#2" configuration is a repeat run, for how much the scores vary.\n\nRun ${new Date().toISOString().slice(0, 10)}.\n\n${lines.join("\n")}\n`
    );
    console.log(`Wrote ${path.relative(ROOT, out)}`);
  }
}

async function main() {
  const command = process.argv[2];
  try {
    if (command === "run") await run();
    else if (command === "sheet") await sheet();
    else if (command === "score") await score();
    else if (command === "judge") await judge();
    else if (command === "report") await report();
    else throw new Error("usage: eval:tutor run|sheet|score|judge|report [--configs model:effort,...] [--run name]");
  } finally {
    getGiac().close();
    await getPool().end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
