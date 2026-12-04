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
import type { Models, Tool } from "@earendil-works/pi-ai";
import { ROOT } from "../env";
import { failureCode, parseConfig, parseConfigs } from "./routes";
import { deleteEvalUser, evalUserId, tutorModels } from "./subscription";
import {
  decideChecks,
  latestRuns,
  markdownTable,
  median,
  parseCases,
  practiceChecks,
  quantile,
  reportRows,
  SCORE_KEYS,
  stepsOf,
  transcript,
  type FollowUpTurn,
  type Judgment,
  type PracticeRecord,
  type RunRecord,
  type TavleCase,
} from "./tavle-eval";
import { CAS_TOOL_NAME, MAX_CAS_CALLS } from "../../src/lib/ai/cas-tool";
import type { ExtensionSession } from "../../src/lib/ai/extension";
import { historyContent, toPiMessages } from "../../src/lib/ai/messages";
import { runTutorTool, TUTOR_TOOLS, type TurnContext } from "../../src/lib/ai/tools";
import { AnswerClock } from "../../src/lib/ai/answer-clock";
import { runTutorTurn, tutorSessionKey } from "../../src/lib/ai/tutor-turn";
import { budgetedCas, casBudget } from "../../src/lib/board/server/budget";
import { answerGap } from "../../src/lib/board/server/answer";
import { describeBoard } from "../../src/lib/board/server/describe";
import { leakProblem } from "../../src/lib/board/server/executor";
import { openBoardSession } from "../../src/lib/board/server/extension";
import { practiceOffer, taskClosed } from "../../src/lib/board/server/practice";
import { onlyActiveTools, tutorTools } from "../../src/lib/board/server/flag";
import { giacCas } from "../../src/lib/board/server/giac";
import { boardView, isLineField, type BoardSecrets, type BoardState } from "../../src/lib/board/server/state";
import type { GapAnswerUi } from "../../src/lib/ui-types";
import { messageWorkStep } from "../../src/lib/board/server/message-work";
import { memoryBoardStore } from "../../src/lib/board/server/store";
import { casEval, getGiac } from "../../src/lib/cas/giac";
import { getPool } from "../../src/lib/db";
import { complete, opperConfigured } from "../../src/lib/opper";
import { assembleContext } from "../../src/lib/rag/context";
import { retrieveForTurn } from "../../src/lib/rag/turn-retrieval";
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
          // Code's substitution is code's own line, not a step of the teacher's.
          for (const [i, l] of f.lines.entries()) if (l.role === "steg" && l.source && !l.gap && !l.subst) teacher.set(`${f.id}.${i + 1}:${l.source}`, l.check);
        }
        // Code's empty box where a factor or a term is missing marks the line as its ring does.
        if (f.kind === "elevarbeid") for (const [i, l] of f.lines.entries()) if (l.missing) codeRings.add(i + 1);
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

type RunOptions = {
  retrieval: boolean;
  tools: boolean;
  /** The embedding's budget (default: the route's, RETRIEVAL_EMBED_BUDGET_MS). */
  embedBudgetMs?: number;
};

async function runOne(models: Models, userId: string, config: string, c: TavleCase, options: RunOptions): Promise<RunRecord> {
  const { provider, modelId, effort } = parseConfig(config);
  const model = (await models.getAvailable(provider)).find((m) => m.id === modelId);
  if (!model) throw new Error(`no model ${modelId} at ${provider}`);

  // Each answer has a cache scope of its own, so a repeat never finds the embedding an earlier answer fetched (a
  // student doesn't send the same question twice).
  const scope = `${userId}:${randomUUID()}`;
  // As the route: the answer's clock starts before retrieval (there, when the request comes in).
  const clock = new AnswerClock();
  const startedAt = clock.t0;
  const store = memoryBoardStore();
  const seen = observer();
  const budget = casBudget();
  const answerId = randomUUID();
  // As the route: the student's own lines in the message go on the board as a code step while the search runs.
  const work = (async () => {
    const w = await messageWorkStep(store.current.board, store.current.secrets, c.student, budgetedCas(giacCas(), budget));
    if (!w || !(await store.saveStep({ fromVersion: store.current.board.version, state: w.state, secrets: w.secrets, answerId, step: w.step }))) return null;
    seen.observe(w.state, w.secrets);
    return { ...w, ms: Math.round(performance.now() - startedAt) };
  })();
  const found = await retrieveForTurn(options.retrieval ? { kind: "search", text: c.student } : { kind: "skip" }, {
    scope,
    ...(options.embedBudgetMs !== undefined ? { embedBudgetMs: options.embedBudgetMs } : {}),
  });
  const retrieved = found.retrieved;
  clock.mark("retrievalStart", found.startedAt);
  clock.mark("retrievalEnd", found.endedAt);
  const history = [...c.history, { role: "user" as const, content: c.student }];
  const { system, messages } = assembleContext(retrieved, history, { mode: "text", board: true });

  const codeStep = await work;
  // The operations of each step the extension emitted, in order: the parts of a step shown in parts add up.
  const emitted: number[] = [];
  const board = openBoardSession({
    userId,
    conversationId: `eval-${c.id}`,
    board: structuredClone(store.current),
    emit: (event) => {
      if ((event.step.part ?? 1) > 1 && emitted.length) emitted[emitted.length - 1] += event.step.ops.length;
      else emitted.push(event.step.ops.length);
    },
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
      answerId,
      startedAt,
      ...(codeStep ? { shownVersion: codeStep.step.version, notes: [codeStep.note] } : {}),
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
    clock,
    sessionId: tutorSessionKey(userId, model),
    onToolCall: (t) => toolCalls.push({ name: t.name, at: Math.round(performance.now() - startedAt), ms: t.ms, isError: t.isError }),
  });
  await board.extension.settled();
  const done = performance.now() - startedAt;
  const stats = board.extension.stats();
  const chat = answer.split(/\n\n+/).map((s) => s.trim()).filter(Boolean);
  const messagesRaw = raw.filter((m) => m.trim());
  const steps = stepsOf(messagesRaw, board.extension.shown(), emitted);
  const observed = seen.result();
  const checks = await decideChecks(c, { steps, ...observed }, casEquals);
  const usage = result.usage;
  // The practice flow after the answer: the student answers right and presses «Prøv en lignende».
  const practice = c.øving && !result.failure ? await practiceFlow(models, userId, model, effort ?? "low", c, answer, store, options) : undefined;
  if (practice) Object.assign(checks, practiceChecks(practice));
  return {
    id: randomUUID(),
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
      retrieval: Math.round(found.endedAt - found.startedAt),
      ...(found.parts.embedMs !== undefined ? { embed: found.parts.embedMs } : {}),
      ...(found.parts.dbMs !== undefined ? { db: found.parts.dbMs } : {}),
      ...(clock.at("modelRequest") !== undefined ? { modelRequest: clock.at("modelRequest") } : {}),
      ...(firstToken !== undefined ? { firstToken: Math.round(firstToken) } : {}),
      ...(stats.firstTextMs !== undefined ? { firstText: stats.firstTextMs } : {}),
      ...(stats.firstStepLineMs !== undefined ? { firstStepLine: stats.firstStepLineMs } : {}),
      // The first board content: code's step with the student's lines, or the model's first step (or its first part).
      ...(codeStep || stats.firstStepMs !== undefined ? { firstStep: Math.min(codeStep?.ms ?? Infinity, stats.firstStepMs ?? Infinity) } : {}),
      ...(stats.firstFullStepMs !== undefined ? { firstFullStep: stats.firstFullStepMs } : {}),
      ...(codeStep ? { codeStep: codeStep.ms } : {}),
      done: Math.round(done),
    },
    search: { mode: found.parts.mode, ...(found.parts.embedding ? { embedding: found.parts.embedding } : {}) },
    usage: { input: usage.input, output: usage.output, cacheRead: usage.cacheRead, reasoning: usage.reasoning, turns: usage.turns },
    prompt: {
      systemChars: system.length + (session.systemSection().length + 2),
      toolsChars: JSON.stringify(tools).length,
      tools: tools.length,
      turnChars: (messages.at(-1)!.appParts ?? []).join("").length + session.turnContext().length,
    },
    checks,
    ...(practice ? { practice } : {}),
    ...(result.failure ? { failure: failureCode(result.failure) } : {}),
  };
}

type Store = ReturnType<typeof memoryBoardStore>;
type Model = Parameters<typeof runTutorTurn>[0]["model"];
type Effort = NonNullable<Parameters<typeof runTutorTurn>[0]["reasoning"]>;

/** A tutor turn after the first answer, as the route runs it (the board's extension, the tools), on the stored board. */
async function followUpTurn(models: Models, userId: string, model: Model, effort: Effort, history: { role: "user" | "assistant"; content: string }[], store: Store, options: RunOptions): Promise<FollowUpTurn> {
  const clock = new AnswerClock();
  const startedAt = clock.t0;
  // A follow-up builds on the answer before it in the app; here it searches nothing.
  const found = await retrieveForTurn({ kind: "skip" }, { scope: `${userId}:${randomUUID()}` });
  const { system, messages } = assembleContext(found.retrieved, history, { mode: "text", board: true });
  const budget = casBudget();
  const emitted: number[] = [];
  const board = openBoardSession({
    userId,
    conversationId: "eval-øving",
    board: structuredClone(store.current),
    emit: (event) => emitted.push(event.step.ops.length),
    deps: { cas: budgetedCas(giacCas(), budget), budget, store, answerId: randomUUID(), startedAt },
  });
  const raw: string[] = [""];
  const session: ExtensionSession = {
    ...board.session,
    textDelta(delta, host) {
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
  const ctx: TurnContext = {
    subject: "r1",
    conversationText: () => [...history.map((m) => m.content), answer].join("\n"),
    answerText: () => answer,
    figures: new Map(),
    videos: new Map(),
    drawn: 0,
    place: () => {},
    highlight: () => {},
  };
  const tools: Tool[] = options.tools ? tutorTools(TUTOR_TOOLS, true) : [];
  const runTool = onlyActiveTools(tools, (call, n) => {
    const overBudget = call.name === CAS_TOOL_NAME && !budget.take(1);
    return runTutorTool(call, ctx, overBudget ? MAX_CAS_CALLS : n);
  });
  await runTutorTurn({
    models,
    model,
    systemPrompt: system,
    messages: toPiMessages(messages, model),
    onText: (d) => (answer += d),
    tools,
    runTool,
    reasoning: effort,
    extensions: [session],
    clock,
    sessionId: tutorSessionKey(userId, model),
  });
  await board.extension.settled();
  const stats = board.extension.stats();
  return {
    chat: answer.split(/\n\n+/).map((x) => x.trim()).filter(Boolean),
    steps: stepsOf(raw.filter((m) => m.trim()), board.extension.shown(), emitted),
    refused: stats.refused,
    ms: { ...(stats.firstTextMs !== undefined ? { firstText: stats.firstTextMs } : {}), done: Math.round(performance.now() - startedAt) },
  };
}

/** The gap's instance as the student's board shows it. */
const gapKeyOf = (state: BoardState, gap: string) =>
  boardView(state)
    .fields.flatMap((f) => ("lines" in f ? f.lines : []))
    .find((l) => l.gap === gap)?.gapKey ?? "";

/**
 * After the answer: the student answers each open gap right (the fasit), the tutor closes the task, code offers a task
 * like it, the student presses «Prøv en lignende», and the tutor speaks about the new task. Code steps as the route
 * runs them (answerGap, buildPractice), each on the stored board.
 */
async function practiceFlow(models: Models, userId: string, model: Model, effort: Effort, c: TavleCase, firstAnswer: string, store: Store, options: RunOptions): Promise<PracticeRecord> {
  const cas = budgetedCas(giacCas(), casBudget());
  const history: { role: "user" | "assistant"; content: string }[] = [...c.history, { role: "user", content: c.student }, { role: "assistant", content: firstAnswer }];
  const verdicts: GapAnswerUi["verdict"][] = [];
  let closed = false;
  let closedGap = "";
  let gapsAnswered = 0;
  for (const [id, gap] of Object.entries(store.current.secrets.gaps)) {
    if (gap.answered || !gap.fasit) continue;
    const { board, secrets } = store.current;
    const res = await answerGap(board, secrets, id, gap.fasit, gapKeyOf(board, id), cas);
    if (!res.ok || res.verdict !== "ok") break;
    await store.saveStep({ fromVersion: board.version, state: res.state, secrets: res.secrets, answerId: randomUUID(), step: res.step });
    gapsAnswered++;
    verdicts.push("ok");
    closed = taskClosed(res.secrets, id);
    closedGap = id;
    const ui: GapAnswerUi = { kind: "luke", gap: id, answer: res.answer, latex: "", verdict: "ok", ...(closed ? { closed: true } : {}) };
    history.push({ role: "user", content: historyContent({ content: `Svaret mitt i luka: ${res.answer}`, ui: [ui] }) });
    if (closed) break;
  }
  if (!closed) return { gapsAnswered, closed, offer: null };
  const closing = await followUpTurn(models, userId, model, effort, history, store, options);
  history.push({ role: "assistant", content: closing.chat.join("\n\n") });
  // As the route: for the board as the closing answer left it, only while the task is still finished; each choice's
  // task made and checked now, and the press commits it as it is.
  const offered = performance.now();
  const made = taskClosed(store.current.secrets, closedGap) ? await practiceOffer(store.current, { tasks: [], verdicts }, cas) : null;
  const msToOffer = Math.round(performance.now() - offered);
  const built = made?.variants.lignende;
  if (!made || !built) return { gapsAnswered, closed, closing, offer: null, msToOffer };

  const pressed = performance.now();
  await store.saveStep({ fromVersion: store.current.board.version, state: built.state, secrets: built.secrets, answerId: randomUUID(), step: built.step });
  const msToBoard = Math.round(performance.now() - pressed);
  history.push({ role: "user", content: historyContent({ content: "Prøv en lignende", ui: [built.ui] }) });
  const after = await followUpTurn(models, userId, model, effort, history, store, options);
  const leaks = (await leakProblem(after.chat, store.current.board, store.current.secrets, giacCas())) !== null;
  return { gapsAnswered, closed, closing, offer: made.offer.template, task: built.ui.task, msToOffer, msToBoard, after: { ...after, leaks } };
}

async function run() {
  const configs = (arg("--configs") ?? "gpt-6.1-terra:low").split(",");
  // Every configuration on an allowed route, before anything is set up.
  const routes = new Set(parseConfigs(configs).map((c) => c.provider));
  const repeat = Number(arg("--repeat") ?? 1);
  const concurrency = Number(arg("--concurrency") ?? 2);
  const only = arg("--cases")?.split(",");
  const options: RunOptions = {
    retrieval: !flag("--no-retrieval"),
    tools: !flag("--no-tools"),
    ...(arg("--embed-budget") !== undefined ? { embedBudgetMs: Number(arg("--embed-budget")) } : {}),
  };
  // A variant is its own configuration in the report: «gpt-6.1-terra:low@uten-søk».
  const variant = [
    options.retrieval ? "" : "uten-søk",
    options.tools ? "" : "uten-verktøy",
    options.embedBudgetMs !== undefined ? `budsjett-${options.embedBudgetMs}ms` : "",
  ].filter(Boolean).join("+");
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
  const evalUser = evalUserId("eval-codex-tavle");
  try {
    const models = await tutorModels(routes, evalUser);
    let finished = 0;
    const worker = async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const record = await runOne(models, evalUser, job.config, job.c, options)
          .then((r) => ({ ...r, config: job.label }))
          .catch((e: unknown) => ({ id: randomUUID(), case: job.c.id, config: job.label, failure: failureCode(e) }) as RunRecord);
        await appendFile(file, `${JSON.stringify(record)}\n`);
        finished++;
        const ms = record.ms;
        console.log(
          `  ${finished} ${job.label} ${job.c.id} ${
            record.failure
              ? `FAILED ${record.failure}`
              : `first step ${ms.firstStep ?? "–"} ms, done ${ms.done} ms, ${record.steps.filter((s) => s.accepted).length} steps, refused [${record.refused.join(",")}]`
          }`
        );
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
  } finally {
    await deleteEvalUser(evalUser);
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

type Verdict = Omit<Judgment, "run" | "case" | "config">;

function parseVerdicts(text: string): Record<string, Verdict> {
  const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  const out = JSON.parse(json) as { vurderinger: ({ svar: string } & Verdict)[] };
  const clamp = (x: unknown) => Math.max(0, Math.min(2, Math.round(Number(x) || 0)));
  return Object.fromEntries(
    out.vurderinger.map(({ svar, ...v }) => [
      svar.trim().toUpperCase(),
      { ...Object.fromEntries(SCORE_KEYS.map((k) => [k, clamp(v[k])])), kritisk_feil: Boolean(v.kritisk_feil), begrunnelse: String(v.begrunnelse ?? "") } as Verdict,
    ])
  );
}

async function judge() {
  if (!opperConfigured()) throw new Error("The judge runs on the server's Opper key: set OPPER_API_KEY for this process.");
  const judgeModel = arg("--judge-model") ?? DEFAULT_JUDGE;
  const dir = outDir();
  const cases = await loadCases();
  // The same runs the report shows: the newest per configuration and case; a failed one is not judged.
  const runs = latestRuns(await readJsonl<RunRecord>(path.join(dir, "runs.jsonl"))).filter((r) => !r.failure);
  const out: Judgment[] = [];
  let cost = 0;
  await Promise.all(
    cases.map(async (c) => {
      const latest = runs.filter((r) => r.case === c.id);
      if (!latest.length) return;
      const labelled = blind(latest, c.id);
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await complete(judgeModel, [{ role: "system", content: JUDGE_SYSTEM }, { role: "user", content: sheet(c, labelled) }], { maxTokens: 8000, timeoutMs: 300_000 });
          cost += res.cost;
          const verdicts = parseVerdicts(res.text);
          for (const [label, r] of labelled) {
            const v = verdicts[label];
            if (v) out.push({ run: r.id, case: c.id, config: r.config, ...v });
          }
          console.log(`  ${c.id}: ${Object.keys(verdicts).length}/${labelled.size} judged`);
          return;
        } catch (error) {
          console.log(`  ${c.id}: attempt ${attempt + 1} failed: ${failureCode(error)}`);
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
  // The newest answer per configuration and case (as the judge chose them); verdicts join on the run's id.
  const runs = latestRuns(all);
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
  // Each stage, from the answer's start: median / p90 over the answers, the search's mode and the prompt cache.
  const both = (xs: number[]) => `${Math.round(median(xs))} / ${Math.round(quantile(xs, 0.9))}`;
  const stages = markdownTable(
    ["config", "n", "søk", "embedding", "database", "modellkall sendt", "første token", "første setning", "første steglinje skrevet", "første tavleinnhold", "første hele steg", "ferdig", "innhold ≤ 3 s", "steg ≤ 4 s", "kodesteg", "søket (full / leksikalsk / annet)", "svar med cachetreff", "cachede tokens (median)", "input-tokens u. cache (median)", "per-svar-kontekst (tegn)"],
    configs.map((config) => {
      const rs = runs.filter((r) => r.config === config && !r.failure);
      const of = (f: (r: RunRecord) => number | undefined) => rs.map((r) => f(r) ?? NaN);
      const modes = (m: string) => rs.filter((r) => r.search?.mode === m).length;
      const steps = of((r) => r.ms.firstStep).filter(Number.isFinite);
      return [
        config,
        String(rs.length),
        both(of((r) => r.ms.retrieval)),
        both(of((r) => r.ms.embed)),
        both(of((r) => r.ms.db)),
        both(of((r) => r.ms.modelRequest)),
        both(of((r) => r.ms.firstToken)),
        both(of((r) => r.ms.firstText)),
        both(of((r) => r.ms.firstStepLine)),
        both(of((r) => r.ms.firstStep)),
        both(of((r) => r.ms.firstFullStep ?? r.ms.firstStep)),
        both(of((r) => r.ms.done)),
        `${steps.filter((x) => x <= 3000).length}/${steps.length}`,
        `${steps.filter((x) => x <= 4000).length}/${steps.length}`,
        String(rs.filter((r) => r.ms.codeStep !== undefined).length),
        `${modes("full")} / ${modes("lexical")} / ${rs.length - modes("full") - modes("lexical")}`,
        `${rs.filter((r) => r.usage.cacheRead > 0).length}/${rs.length}`,
        String(Math.round(median(of((r) => r.usage.cacheRead)))),
        String(Math.round(median(of((r) => r.usage.input)))),
        String(Math.round(median(of((r) => r.prompt.turnChars)))),
      ];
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
        const j = judgments.find((x) => x.run === r.id);
        const score = j ? ` ${SCORE_KEYS.reduce((s, k) => s + j[k], 0)}/10` : "";
        return `${failed.length ? `✗ ${failed.join(", ")}` : "✓"}${r.refused.length ? ` (avvist: ${r.refused.join(",")})` : ""} ${r.ms.firstStep === undefined ? "ingen steg" : `${(r.ms.firstStep / 1000).toFixed(1)} s`}${score}`;
      }),
    ])
  );
  // The practice flow (cases with `øving`): each turn's checks, and the time from the press to the new board.
  const practised = runs.filter((r) => r.practice);
  const share = (rs: RunRecord[], key: string) => `${rs.filter((r) => r.checks[key]).length}/${rs.length}`;
  const practice = practised.length
    ? markdownTable(
        ["config", "n", "lukket", "avslutning uten steg/knapper", "tilbud", "ny tavle", "tid til tilbud (median / maks, ms)", "tid til ny tavle (median / maks, ms)", "etter: uten steg, røper ikke", "avslutning ferdig (median, ms)", "etter ferdig (median, ms)"],
        configs.map((config) => {
          const rs = practised.filter((r) => r.config === config);
          const toBoard = rs.map((r) => r.practice!.msToBoard ?? NaN);
          const toOffer = rs.map((r) => r.practice!.msToOffer ?? NaN);
          return [
            config,
            String(rs.length),
            share(rs, "øving_lukket"),
            share(rs, "øving_avslutning"),
            share(rs, "øving_tilbud"),
            share(rs, "øving_ny_tavle"),
            `${Math.round(median(toOffer))} / ${Math.round(Math.max(...toOffer.filter(Number.isFinite)))}`,
            `${Math.round(median(toBoard))} / ${Math.round(Math.max(...toBoard.filter(Number.isFinite)))}`,
            share(rs, "øving_etter"),
            String(Math.round(median(rs.map((r) => r.practice!.closing?.ms.done ?? NaN)))),
            String(Math.round(median(rs.map((r) => r.practice!.after?.ms.done ?? NaN)))),
          ];
        })
      )
    : "";
  const text = `# Tavla v2: eval\n\n${new Set(runs.map((r) => r.case)).size} cases from evals/tutor-tavle.yaml, run ${new Date().toISOString().slice(0, 10)}.\n\n${table}\n\n## Tid (median, ms)\n\n${timing}\n\n## Tid per steg (median / p90, ms fra svaret starter)\n\n${stages}\n\n## Per case (kodesjekker, avvisninger, første tavlesteg, dommer)\n\n${perCase}\n${practice ? `\n## Øving («Prøv en lignende»)\n\n${practice}\n` : ""}`;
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
      const j = judgments.find((x) => x.run === r.id);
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
