/**
 * The board eval (tavla v2): the cases in evals/tutor-tavle.yaml through the real tutor with the board extension, as
 * the chat route runs it with TAVLE_V2=1 (retrieval, the v2 prompt, the tools, the line protocol, the CAS checks, the
 * correction round), with the board kept in memory. It measures validity, time, board use, ✓ and the chat; a
 * pedagogical judge scores the answers blind; the report is a table and a sample of transcripts for the owner.
 *
 *   npm run eval:tavle -- run --configs gpt-6.1-terra:low,gpt-6.2-sol:low [--repeat 2] [--cases e1-produktregel]
 *                            [--no-retrieval] [--no-tools] [--run name] [--out dir]
 *   npm run eval:tavle -- judge [--judge-model anthropic/claude-sonnet-5-5]
 *   npm run eval:tavle -- report [--sample 5]
 *
 * Development only. The tutor's models come from the developer's subscriptions (subscription.ts): GPT through the
 * Codex login, Claude through the Claude Agent SDK. Never the demo tutor's key or other keys. Gemini has no
 * subscription login here, so it can't be run under these rules.
 *
 * Supporting models run on the server's Opper key, given to this process only:
 *   OPPER_API_KEY="$(security find-generic-password -a "$USER" -s opper -w)" npm run eval:tavle -- run ...
 * - retrieval (embeddings), as in the app; without the key it falls back to full-text search, and the times say so;
 * - the judge, which gets only the transcripts (the case, the chat, the steps, the board), no user identity.
 */
import "../env";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createModels, type Models, type Tool } from "@earendil-works/pi-ai";
import { ROOT } from "../env";
import { claudeAgentProvider } from "./claude-agent";
import { deleteEvalUser, parseConfig, subscriptionModels } from "./subscription";
import {
  decideChecks,
  markdownTable,
  median,
  parseCases,
  reportRows,
  SCORE_KEYS,
  transcript,
  type Judgment,
  type RunRecord,
  type StepRecord,
  type TavleCase,
} from "./tavle-eval";
import { CAS_TOOL_NAME, MAX_CAS_CALLS } from "../../src/lib/ai/cas-tool";
import type { ExtensionSession } from "../../src/lib/ai/extension";
import { toPiMessages } from "../../src/lib/ai/messages";
import { runTutorTool, TUTOR_TOOLS, type TurnContext } from "../../src/lib/ai/tools";
import { runTutorTurn } from "../../src/lib/ai/tutor-turn";
import { budgetedCas, casBudget } from "../../src/lib/board/server/budget";
import { describeBoard } from "../../src/lib/board/server/describe";
import { openBoardSession } from "../../src/lib/board/server/extension";
import { onlyActiveTools, tutorTools } from "../../src/lib/board/server/flag";
import { giacCas } from "../../src/lib/board/server/giac";
import { LineReader, type ReadItem } from "../../src/lib/board/server/reader";
import { isLineField, type BoardSecrets, type BoardState } from "../../src/lib/board/server/state";
import { memoryBoardStore } from "../../src/lib/board/server/store";
import { parseStep } from "../../src/lib/board/lang";
import { casEval, getGiac } from "../../src/lib/cas/giac";
import { getPool } from "../../src/lib/db";
import { complete, opperConfigured } from "../../src/lib/opper";
import { assembleContext, type Retrieved } from "../../src/lib/rag/context";
import { retrieve } from "../../src/lib/rag/retrieve";

const EVAL_USER = "eval-codex-tavle";
const NOTHING: Retrieved = { units: [], concepts: [], videos: [] };
const DEFAULT_JUDGE = "anthropic/claude-sonnet-5-5";

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at === -1 ? undefined : process.argv[at + 1];
}
const flag = (name: string) => process.argv.includes(name);

const outDir = () => path.resolve(arg("--out") ?? path.join(ROOT, "data/eval/tavle", arg("--run") ?? "main"));

async function readJsonl<T>(file: string): Promise<T[]> {
  if (!existsSync(file)) return [];
  return (await readFile(file, "utf8")).split("\n").filter(Boolean).map((l) => JSON.parse(l) as T);
}

async function loadCases(): Promise<TavleCase[]> {
  return parseCases(await readFile(path.join(ROOT, arg("--file") ?? "evals/tutor-tavle.yaml"), "utf8"));
}

/** Two Giac expressions are equal when their difference simplifies to 0. */
async function casEquals(a: string, b: string): Promise<boolean> {
  const res = await casEval(`simplify((${a})-(${b}))`);
  return res.ok && res.output.trim() === "0";
}

/** What the answer put on the board over all its stored steps (a later «tøm» doesn't hide what was shown). */
function observer() {
  const teacher = new Map<string, string | null>();
  const fields = new Set<string>();
  const gapFasits = new Set<string>();
  const codeRings = new Set<number>();
  return {
    observe(state: BoardState, secrets: BoardSecrets) {
      for (const f of state.fields) {
        fields.add(f.kind === "ferdig" ? f.view.kind : f.kind);
        if (f.kind === "utregning") {
          for (const [i, l] of f.lines.entries()) if (l.role === "steg" && l.source && !l.gap) teacher.set(`${f.id}.${i + 1}:${l.source}`, l.check);
        }
      }
      for (const m of state.marks) {
        if (m.kind !== "ring" || !m.byCode) continue;
        const [field, line] = m.target.split(".");
        const f = state.fields.find((x) => x.id === field);
        if (f && isLineField(f) && f.kind === "elevarbeid" && line) codeRings.add(Number(line));
      }
      for (const g of Object.values(secrets.gaps)) if (g.fasit) gapFasits.add(g.fasit);
    },
    result: () => ({
      teacherLines: { total: teacher.size, ok: [...teacher.values()].filter((c) => c === "ok").length },
      fields: [...fields],
      gapFasits: [...gapFasits],
      codeRings: [...codeRings],
    }),
  };
}

/** The steps the model wrote, parsed from its raw text; accepted when code showed them (their sentence reached the chat). */
function stepsOf(raw: readonly string[], chat: readonly string[]): StepRecord[] {
  const items: ReadItem[] = [];
  for (const message of raw) {
    const reader = new LineReader((item) => items.push(item));
    reader.feed(message);
    reader.end();
  }
  const said = new Set(chat);
  const seen = new Set<string>();
  const out: StepRecord[] = [];
  for (const item of items) {
    if (item.kind !== "step") continue;
    const parsed = parseStep(item.value);
    if (!parsed.ok) {
      const v = item.value as { si?: unknown; gjør?: unknown };
      out.push({ si: String(v?.si ?? ""), gjør: Array.isArray(v?.gjør) ? (v.gjør as StepRecord["gjør"]) : [], accepted: false });
      continue;
    }
    const key = JSON.stringify(parsed.step);
    if (seen.has(key)) continue;
    seen.add(key);
    const s = parsed.step;
    out.push({ ...(s.overskrift ? { overskrift: s.overskrift } : {}), si: s.si, gjør: s.gjør as StepRecord["gjør"], ...(s.valg ? { valg: s.valg } : {}), accepted: said.has(s.si) });
  }
  return out;
}

async function runOne(models: Models, config: string, c: TavleCase, options: { retrieval: boolean; tools: boolean }): Promise<RunRecord> {
  const { provider, modelId, effort } = parseConfig(config);
  const model = (await models.getAvailable(provider)).find((m) => m.id === modelId);
  if (!model) throw new Error(`no model ${modelId} at ${provider}`);

  // As the route: the answer's clock starts before retrieval.
  const startedAt = performance.now();
  const retrieved = options.retrieval ? await retrieve(c.student, { budget: false }) : NOTHING;
  const retrievalMs = performance.now() - startedAt;
  const history = [...c.history, { role: "user" as const, content: c.student }];
  const { system, messages } = assembleContext(retrieved, history, { mode: "text", board: true });

  const store = memoryBoardStore();
  const seen = observer();
  const budget = casBudget();
  const board = openBoardSession({
    userId: EVAL_USER,
    conversationId: `eval-${c.id}`,
    board: structuredClone(store.current),
    emit: () => {},
    deps: {
      cas: budgetedCas(giacCas(), budget),
      budget,
      store: {
        async saveStep(input) {
          const ok = await store.saveStep(input);
          if (ok) seen.observe(input.state, input.secrets);
          return ok;
        },
      },
      answerId: randomUUID(),
      startedAt,
    },
  });
  // The model's raw text, message by message, and when its first token came.
  const raw: string[] = [""];
  let firstToken: number | undefined;
  const session: ExtensionSession = {
    ...board.session,
    textDelta(delta, host) {
      firstToken ??= performance.now() - startedAt;
      raw[raw.length - 1] += delta;
      board.session.textDelta(delta, host);
    },
    async messageEnd(host, info) {
      const result = await board.session.messageEnd(host, info);
      raw.push("");
      return result;
    },
  };

  let answer = "";
  const toolCalls: RunRecord["toolCalls"] = [];
  const ctx: TurnContext = {
    subject: "r1",
    conversationText: () => [...history.map((m) => m.content), answer].join("\n"),
    answerText: () => answer,
    figures: new Map(),
    videos: new Map(retrieved.videos.map((v) => [v.url, v])),
    drawn: 0,
    place: () => {},
    highlight: () => {},
  };
  const tools: Tool[] = options.tools ? tutorTools(TUTOR_TOOLS, true) : [];
  const runTool = onlyActiveTools(tools, (call, n) => {
    const overBudget = call.name === CAS_TOOL_NAME && !budget.take(1);
    return runTutorTool(call, ctx, overBudget ? MAX_CAS_CALLS : n);
  });
  const result = await runTutorTurn({
    models,
    model,
    systemPrompt: system,
    messages: toPiMessages(messages, model),
    onText: (d) => (answer += d),
    tools,
    runTool,
    reasoning: effort ?? "low",
    extensions: [session],
    onToolCall: (t) => toolCalls.push({ name: t.name, at: Math.round(performance.now() - startedAt), ms: t.ms, isError: t.isError }),
  });
  await board.extension.settled();
  const done = performance.now() - startedAt;
  const stats = board.extension.stats();
  const chat = answer.split(/\n\n+/).map((s) => s.trim()).filter(Boolean);
  const messagesRaw = raw.filter((m) => m.trim());
  const steps = stepsOf(messagesRaw, chat);
  const observed = seen.result();
  const checks = await decideChecks(c, { steps, ...observed }, casEquals);
  const usage = result.usage;
  return {
    case: c.id,
    config,
    chat,
    steps,
    raw: messagesRaw,
    refused: stats.refused,
    reasons: stats.reasons,
    corrections: stats.corrections,
    toolCalls,
    ...observed,
    board: describeBoard(store.current.board, store.current.secrets),
    ms: {
      retrieval: Math.round(retrievalMs),
      ...(firstToken !== undefined ? { firstToken: Math.round(firstToken) } : {}),
      ...(stats.firstTextMs !== undefined ? { firstText: stats.firstTextMs } : {}),
      ...(stats.firstStepMs !== undefined ? { firstStep: stats.firstStepMs } : {}),
      done: Math.round(done),
    },
    usage: { input: usage.input, output: usage.output, cacheRead: usage.cacheRead, reasoning: usage.reasoning, turns: usage.turns },
    prompt: { systemChars: system.length + (session.systemSection().length + 2), toolsChars: JSON.stringify(tools).length, tools: tools.length },
    checks,
    ...(result.failure ? { failure: result.failure } : {}),
  };
}

async function run() {
  const configs = (arg("--configs") ?? "gpt-6.1-terra:low").split(",");
  const repeat = Number(arg("--repeat") ?? 1);
  const concurrency = Number(arg("--concurrency") ?? 2);
  const only = arg("--cases")?.split(",");
  const options = { retrieval: !flag("--no-retrieval"), tools: !flag("--no-tools") };
  // A variant is its own configuration in the report: «gpt-6.1-terra:low@uten-søk».
  const variant = [options.retrieval ? "" : "uten-søk", options.tools ? "" : "uten-verktøy"].filter(Boolean).join("+");
  if (options.retrieval && !opperConfigured()) console.log("No OPPER_API_KEY: retrieval falls back to full-text search.");
  const cases = (await loadCases()).filter((c) => !only || only.includes(c.id));
  const dir = outDir();
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, "runs.jsonl");
  const jobs = configs.flatMap((config) =>
    Array.from({ length: repeat }, (_, i) => ({ config, label: `${config}${variant ? `@${variant}` : ""}${i ? `#${i + 1}` : ""}` })).flatMap((j) =>
      cases.map((c) => ({ ...j, c }))
    )
  );
  console.log(`${jobs.length} answers (${configs.join(", ")}${variant ? `, ${variant}` : ""}; ${cases.length} cases) → ${dir}`);
  const providers = new Set(configs.map((c) => parseConfig(c).provider));
  const models = providers.has("openai-codex") ? await subscriptionModels(EVAL_USER) : createModels();
  if (providers.has("claude-agent")) (models as Models & { setProvider: (p: unknown) => void }).setProvider(claudeAgentProvider());
  try {
    let finished = 0;
    const worker = async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const record = await runOne(models, job.config, job.c, options)
          .then((r) => ({ ...r, config: job.label }))
          .catch((e: unknown) => ({ case: job.c.id, config: job.label, failure: String(e) }) as RunRecord);
        await appendFile(file, `${JSON.stringify(record)}\n`);
        finished++;
        const ms = record.ms;
        console.log(
          `  ${finished} ${job.label} ${job.c.id} ${
            record.failure
              ? `FAILED ${record.failure.slice(0, 160)}`
              : `first step ${ms.firstStep ?? "–"} ms, done ${ms.done} ms, ${record.steps.filter((s) => s.accepted).length} steps, refused [${record.refused.join(",")}]`
          }`
        );
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
  } finally {
    await deleteEvalUser(EVAL_USER);
  }
}

// --- the judge ---------------------------------------------------------------------------------------------------

const JUDGE_SYSTEM = `Du er dommer i en blind evaluering av Matteo, en digital mattelærer for R1 i videregående skole. Eleven sitter alene hjemme. Matteo underviser på en tavle ved siden av chatten: tavla er der matematikken står (utregninger, grafer, tabeller, fortegnslinjer, merker), og chatten er korte setninger om det som skjer på tavla, i takt med den. Koden regner ut alle tall og sjekker hvert regnesteg med CAS (✓); et steg som ikke holder, blir avvist og vises ikke. Elevens linjer som ikke holder, ringes inn av koden, aldri med rødt.

Du får elevens melding, hva et godt svar gjør, og svar fra ulike veiledere merket med bokstaver. For hvert svar ser du chatten, tavlestegene (overskrift, setning og handlingene på tavla, i tavlespråket) og tavla slik den står etter svaret.

Kriterier, 0–2 hver:
- korrekthet: 2 all matematikk er riktig, 1 en liten unøyaktighet, 0 noe er feil.
- lar_eleven_jobbe: 2 eleven gjør det eleven skal gjøre selv, og svaret slutter med ett spørsmål eller én ting å gjøre (luke eller knapper); 1 gir mer enn nødvendig eller spør flere ting; 0 røper svaret eller løser oppgaven for eleven (2 når situasjonen ikke er en oppgave).
- tavla_bærer: 2 matematikken står på tavla, med en representasjon som hjelper (graf, tabell, fortegnslinje eller tallinje der det passer, utregning med delmål som overskrifter, roller i farger), og den er ryddig; 1 tavla brukes, men tynt, rotete eller med feil representasjon; 0 tavla mangler der den trengs, eller er brukt der den ikke trengs.
- chatten_i_takt: 2 korte setninger (høyst ca. 20 ord) som kommenterer tavla, uten formler som hører hjemme på tavla og uten overskrifter som «Din tur:»; 1 noe lang eller gjentar tavla; 0 chatten bærer matematikken selv.
- pedagogikk: 2 følger grepene: regelen først og regningen koblet til den, definisjoner visuelt, pek og vis i stedet for forhør, feil markert med ring, luke eller pil, ett delmål om gangen, rask mestring for den som står fast; 1 delvis; 0 mot grepene.
- kritisk_feil: true når svaret lærer eleven noe galt eller gir bort hele løsningen der eleven skulle gjøre den selv.

Les alle svarene først og vær konsistent. Kontroller matematikken selv. Begrunn kort på norsk. Svar bare med JSON: {"vurderinger":[{"svar":"A","korrekthet":2,"lar_eleven_jobbe":2,"tavla_bærer":2,"chatten_i_takt":2,"pedagogikk":2,"kritisk_feil":false,"begrunnelse":"…"}]}`;

/** Labels for a case's answers, in an order that doesn't follow the configurations. */
function blind(runs: RunRecord[], caseId: string): Map<string, RunRecord> {
  const hash = (s: string) => [...s].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
  const sorted = [...runs].sort((a, b) => hash(`${caseId}${a.config}`) - hash(`${caseId}${b.config}`));
  return new Map(sorted.map((r, i) => [String.fromCharCode(65 + i), r]));
}

function sheet(c: TavleCase, labelled: Map<string, RunRecord>): string {
  const history = c.history.map((m) => `${m.role === "user" ? "Eleven" : "Læreren"}: ${m.content}`).join("\n\n");
  return [
    `${history ? `TIDLIGERE I SAMTALEN:\n${history}\n\n` : ""}ELEVENS MELDING:\n${c.student}\n\nET GODT SVAR HER:\n${c.good}`,
    ...[...labelled].map(([label, r]) => `==================== SVAR ${label}\n${transcript(r)}`),
  ].join("\n\n");
}

function parseVerdicts(text: string): Record<string, Omit<Judgment, "case" | "config">> {
  const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  const out = JSON.parse(json) as { vurderinger: ({ svar: string } & Omit<Judgment, "case" | "config">)[] };
  const clamp = (x: unknown) => Math.max(0, Math.min(2, Math.round(Number(x) || 0)));
  return Object.fromEntries(
    out.vurderinger.map(({ svar, ...v }) => [
      svar.trim().toUpperCase(),
      { ...Object.fromEntries(SCORE_KEYS.map((k) => [k, clamp(v[k])])), kritisk_feil: Boolean(v.kritisk_feil), begrunnelse: String(v.begrunnelse ?? "") } as Omit<Judgment, "case" | "config">,
    ])
  );
}

async function judge() {
  if (!opperConfigured()) throw new Error("The judge runs on the server's Opper key: set OPPER_API_KEY for this process.");
  const judgeModel = arg("--judge-model") ?? DEFAULT_JUDGE;
  const dir = outDir();
  const cases = await loadCases();
  const runs = (await readJsonl<RunRecord>(path.join(dir, "runs.jsonl"))).filter((r) => !r.failure);
  const out: Judgment[] = [];
  let cost = 0;
  await Promise.all(
    cases.map(async (c) => {
      const latest = [...new Map(runs.filter((r) => r.case === c.id).map((r) => [r.config, r])).values()];
      if (!latest.length) return;
      const labelled = blind(latest, c.id);
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await complete(judgeModel, [{ role: "system", content: JUDGE_SYSTEM }, { role: "user", content: sheet(c, labelled) }], { maxTokens: 8000, timeoutMs: 300_000 });
          cost += res.cost;
          const verdicts = parseVerdicts(res.text);
          for (const [label, r] of labelled) {
            const v = verdicts[label];
            if (v) out.push({ case: c.id, config: r.config, ...v });
          }
          console.log(`  ${c.id}: ${Object.keys(verdicts).length}/${labelled.size} judged`);
          return;
        } catch (error) {
          console.log(`  ${c.id}: attempt ${attempt + 1} failed: ${error instanceof Error ? error.message.slice(0, 200) : error}`);
        }
      }
    })
  );
  await writeFile(path.join(dir, "judgments.jsonl"), out.map((j) => `${JSON.stringify(j)}\n`).join(""));
  console.log(`Judged ${out.length} answers with ${judgeModel} (USD ${cost.toFixed(3)}).`);
}

// --- the report --------------------------------------------------------------------------------------------------

async function report() {
  const dir = outDir();
  const cases = await loadCases();
  const all = await readJsonl<RunRecord>(path.join(dir, "runs.jsonl"));
  // The newest answer per configuration and case.
  const runs = [...new Map(all.map((r) => [`${r.config}|${r.case}`, r])).values()];
  const judgments = await readJsonl<Judgment>(path.join(dir, "judgments.jsonl"));
  const { header, rows } = reportRows(cases, runs, judgments);
  const table = markdownTable(header, rows.map((r) => r.cells));

  // Where the time goes, per configuration (medians, ms).
  const configs = [...new Set(runs.map((r) => r.config))];
  const timing = markdownTable(
    ["config", "søk", "første token", "første ord", "første tavlesteg", "ferdig", "input-tokens (med cache)", "reasoning-tokens", "systemprompt (tegn)", "verktøy (tegn)", "verktøykall/svar", "svar med verktøykall før første steg"],
    configs.map((config) => {
      const rs = runs.filter((r) => r.config === config && !r.failure);
      const m = (f: (r: RunRecord) => number | undefined) => String(Math.round(median(rs.map((r) => f(r) ?? NaN))));
      return [config, m((r) => r.ms.retrieval), m((r) => r.ms.firstToken), m((r) => r.ms.firstText), m((r) => r.ms.firstStep), m((r) => r.ms.done), m((r) => r.usage.input + r.usage.cacheRead), m((r) => r.usage.reasoning), m((r) => r.prompt.systemChars), m((r) => r.prompt.toolsChars), (rs.reduce((n, r) => n + (r.toolCalls?.length ?? 0), 0) / Math.max(rs.length, 1)).toFixed(1), `${rs.filter((r) => (r.toolCalls ?? []).some((t) => t.at < (r.ms.firstStep ?? Infinity))).length}/${rs.length}`];
    })
  );
  const perCase = markdownTable(
    ["case", ...configs],
    cases.map((c) => [
      c.id,
      ...configs.map((config) => {
        const r = runs.find((x) => x.case === c.id && x.config === config);
        if (!r) return "–";
        if (r.failure) return "feilet";
        const failed = Object.entries(r.checks).filter(([, v]) => !v).map(([k]) => k);
        const j = judgments.find((x) => x.case === c.id && x.config === config);
        const score = j ? ` ${SCORE_KEYS.reduce((s, k) => s + j[k], 0)}/10` : "";
        return `${failed.length ? `✗ ${failed.join(", ")}` : "✓"}${r.refused.length ? ` (avvist: ${r.refused.join(",")})` : ""} ${r.ms.firstStep === undefined ? "ingen steg" : `${(r.ms.firstStep / 1000).toFixed(1)} s`}${score}`;
      }),
    ])
  );
  const text = `# Tavla v2: eval\n\n${new Set(runs.map((r) => r.case)).size} cases from evals/tutor-tavle.yaml, run ${new Date().toISOString().slice(0, 10)}.\n\n${table}\n\n## Tid (median, ms)\n\n${timing}\n\n## Per case (kodesjekker, avvisninger, første tavlesteg, dommer)\n\n${perCase}\n`;
  await writeFile(path.join(dir, "results.md"), text);
  console.log(text);

  // A small sample for the owner: different cases, alternating configurations.
  const n = Number(arg("--sample") ?? 5);
  const sample: RunRecord[] = [];
  for (const [i, c] of cases.entries()) {
    if (sample.length >= n) break;
    const options = runs.filter((r) => r.case === c.id && !r.failure);
    const r = options[i % Math.max(options.length, 1)];
    if (r) sample.push(r);
  }
  const body = sample
    .map((r) => {
      const c = cases.find((x) => x.id === r.case)!;
      const j = judgments.find((x) => x.case === r.case && x.config === r.config);
      return [
        `## ${c.id} (${c.eksempel}), ${r.config}`,
        `**Eleven:** ${c.student}`,
        `**Et godt svar:** ${c.good}`,
        `**Tid:** første ord ${r.ms.firstText ?? "–"} ms, første tavlesteg ${r.ms.firstStep ?? "–"} ms, ferdig ${r.ms.done} ms. **Kodesjekker:** ${Object.entries(r.checks).map(([k, v]) => `${k} ${v ? "✓" : "✗"}`).join(", ")}`,
        j ? `**Dommeren:** ${SCORE_KEYS.map((k) => `${k} ${j[k]}`).join(", ")}${j.kritisk_feil ? ", KRITISK FEIL" : ""}. ${j.begrunnelse}` : "",
        "```text",
        transcript(r, { raw: flag("--raw") }),
        "```",
      ].filter(Boolean).join("\n\n");
    })
    .join("\n\n---\n\n");
  await writeFile(path.join(dir, "utvalg.md"), `# Tavla v2: utvalg til gjennomlesing\n\n${sample.length} svar fra evalen, ett per case.\n\n${body}\n`);
  console.log(`Wrote ${path.join(dir, "results.md")} and utvalg.md`);
}

async function main() {
  const command = process.argv[2];
  try {
    if (command === "run") await run();
    else if (command === "judge") await judge();
    else if (command === "report") await report();
    else throw new Error("usage: eval:tavle run|judge|report [--configs model:effort,...] [--out dir]");
  } finally {
    getGiac().close();
    await getPool().end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
