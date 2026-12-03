import type {
  Api,
  AssistantMessage,
  Message,
  Model,
  Models,
  ThinkingLevel,
  Tool,
  ToolCall,
  ToolResultMessage,
} from "@earendil-works/pi-ai";
import { createHmac } from "node:crypto";
import { envInt } from "@/lib/env";
import type { Stage } from "./answer-clock";
import { CAS_TOOL, CAS_TOOL_NAME, runCasTool } from "./cas-tool";
import { DEMO_PROVIDER_ID } from "./demo";
import { extendSystemPrompt, type ExtensionHost, type ExtensionSession } from "./extension";

/** Model turns per answer: the model may call tools, read the results and call again. */
export const MAX_TOOL_ROUNDS = 8;

export type TurnLimits = {
  /** Model turns per answer. */
  maxRounds: number;
  /** Output tokens per model turn (reasoning included), also capped by what the model allows. */
  maxOutputTokens: number;
  /** Stop calling tools once the answer has cost this much at the catalog price (USD); 0 means no limit. */
  maxCostUsd: number;
};

/**
 * The limits for one answer. The owner pays for the demo tutor (provider "opper", src/lib/ai/demo.ts), so it gets
 * stricter ones; students on their own account get the generous ones. Everything is set with whole numbers in the
 * environment, and a typo stops the server.
 *
 * TUTOR_MAX_OUTPUT_TOKENS (16000) and TUTOR_MAX_ROUNDS (8) for everyone; for the demo TUTOR_DEMO_MAX_OUTPUT_TOKENS
 * (6000), TUTOR_DEMO_MAX_ROUNDS (4) and TUTOR_DEMO_MAX_COST_MICRO_USD (60000, which is USD 0.06: much more than an
 * answer costs on average; each turn reserves its input and all its output tokens at the catalog price first).
 */
export function turnLimits(model: Pick<Model<Api>, "provider" | "maxTokens">): TurnLimits {
  const demo = model.provider === DEMO_PROVIDER_ID;
  const maxOutputTokens = demo
    ? envInt("TUTOR_DEMO_MAX_OUTPUT_TOKENS", 6000, { min: 256 })
    : envInt("TUTOR_MAX_OUTPUT_TOKENS", 16000, { min: 256 });
  return {
    maxRounds: demo
      ? envInt("TUTOR_DEMO_MAX_ROUNDS", 4, { min: 1 })
      : Math.min(MAX_TOOL_ROUNDS, envInt("TUTOR_MAX_ROUNDS", MAX_TOOL_ROUNDS, { min: 1 })),
    maxOutputTokens: model.maxTokens > 0 ? Math.min(maxOutputTokens, model.maxTokens) : maxOutputTokens,
    maxCostUsd: demo ? envInt("TUTOR_DEMO_MAX_COST_MICRO_USD", 60_000) / 1_000_000 : 0,
  };
}

export type TutorTurnResult = {
  /** Error message from the provider, if the answer failed. Partial text may still have been sent. */
  failure?: string;
  /** CAS calls the model made. */
  casCalls: number;
  /** The last model turn stopped on its output token limit, so the answer may end mid-sentence. */
  truncated?: boolean;
  /** The answer was cut short, or got no model turn, because the next turn wouldn't fit in the cost limit. */
  costLimited?: boolean;
  /** Tokens over all the model turns, and what they cost at the catalog price (USD; 0 for subscriptions). */
  usage: { input: number; output: number; cacheRead: number; reasoning: number; cost: number; turns: number };
};

/** The fewest output tokens a turn is worth starting with; below that the cost limit stops the answer instead. */
const MIN_TURN_TOKENS = 400;

/** A deliberately high guess at the input tokens of a turn: three characters a token, images counted at a fixed size. */
function estimateInputTokens(systemPrompt: string, conversation: Message[], tools: Tool[]): number {
  const text = JSON.stringify({ systemPrompt, conversation, tools }, (key, value) =>
    key === "data" && typeof value === "string" ? value.slice(0, 4000) : value
  );
  return Math.ceil(text.length / 3);
}

/** The key session keys are made with: derived from the server's auth secret, for this purpose only. */
function sessionKeySecret(): Buffer | undefined {
  const secret = process.env.BETTER_AUTH_SECRET;
  return secret ? createHmac("sha256", secret).update("matteo/tutor-session-key/v1").digest() : undefined;
}

/**
 * The key a student's answers share at one provider (runTutorTurn's `sessionId`): the same for every answer of one
 * student there, so the fixed prefix and the conversation so far are read from the provider's prompt cache. An HMAC
 * with a key derived from the server's secret, over the provider, its endpoint and the user id: a provider never
 * sees our user id, can't link a student to the key another provider gets, and nobody can compute it from an id.
 * Undefined without the secret (no key is sent then).
 */
export function tutorSessionKey(userId: string, model: Pick<Model<Api>, "provider" | "baseUrl">): string | undefined {
  const secret = sessionKeySecret();
  if (!secret) return undefined;
  const mac = createHmac("sha256", secret).update(`${model.provider}\0${model.baseUrl}\0${userId}`).digest("base64url");
  return `matteo-${mac.slice(0, 32)}`;
}

/** The tutor's reasoning effort when the caller doesn't choose one. */
export const DEFAULT_REASONING: ThinkingLevel = "medium";

/**
 * One tutor answer. The model may answer directly, or call tools (the CAS by default; the chat passes the full set
 * from src/lib/ai/tools), read the results and continue, up to MAX_TOOL_ROUNDS turns. Text from every turn is passed
 * to `onText` as one answer (with a blank line between separate blocks); `onCasCalls` reports the running CAS call
 * count. A tool can put something into the answer itself (a graph), through its own callbacks, between text deltas.
 */
export async function runTutorTurn({
  models,
  model,
  systemPrompt,
  messages,
  signal,
  onText,
  onCasCalls,
  onToolCall,
  tools = [CAS_TOOL],
  runTool = (call, casCallsSoFar) => runCasTool(call, casCallsSoFar),
  reasoning = DEFAULT_REASONING,
  limits: limitOverrides,
  extensions = [],
  sessionId,
  clock,
}: {
  models: Models;
  model: Model<Api>;
  systemPrompt: string;
  messages: Message[];
  signal?: AbortSignal;
  onText: (delta: string) => void;
  onCasCalls?: (count: number) => void;
  /** Every tool call with its result, e.g. for logging and evaluation. */
  onToolCall?: (call: { name: string; arguments: unknown; result: string; isError: boolean; ms: number }) => void;
  tools?: Tool[];
  runTool?: (call: ToolCall, casCallsSoFar: number) => Promise<ToolResultMessage>;
  /** Reasoning effort, for models that reason. */
  reasoning?: ThinkingLevel;
  /** Replaces parts of the limits from turnLimits(model), e.g. in tests. */
  limits?: Partial<TurnLimits>;
  /**
   * Extensions bound to this answer (src/lib/ai/extension.ts). Without any, the turn is exactly what it was before
   * extensions existed: the same system prompt, messages and text.
   */
  extensions?: readonly ExtensionSession[];
  /**
   * A stable key for the provider's prompt cache and connection (pi's `sessionId`: OpenAI's prompt_cache_key, and the
   * Codex transport keeps its connection open for the next request with the same key). Not sent when undefined.
   */
  sessionId?: string;
  /** Marks when the first model request is sent and its first text arrives (src/lib/ai/answer-clock.ts). */
  clock?: { mark(stage: Stage): unknown };
}): Promise<TutorTurnResult> {
  const limits = { ...turnLimits(model), ...limitOverrides };
  if (extensions.length > 0) {
    systemPrompt = extendSystemPrompt(systemPrompt, extensions);
    messages = withTurnContext(messages, extensions);
  }
  const textOwner = extensions.find((e) => e.ownsText);
  const conversation = [...messages];
  let casCalls = 0;
  const usage: TutorTurnResult["usage"] = { input: 0, output: 0, cacheRead: 0, reasoning: 0, cost: 0, turns: 0 };
  const count = (message: AssistantMessage | undefined) => {
    if (!message?.usage) return;
    usage.input += message.usage.input;
    usage.output += message.usage.output;
    usage.cacheRead += message.usage.cacheRead;
    usage.reasoning += message.usage.reasoning ?? 0;
    usage.cost += message.usage.cost.total;
    usage.turns++;
  };
  let sentText = "";
  const emit = (delta: string) => {
    // Models often start with blank lines, especially after a tool call.
    const text = sentText ? delta : delta.trimStart();
    if (!text) return;
    sentText += text;
    onText(text);
  };

  try {
    let truncated = false;
    let costLimited = false;
    for (let round = 0; round < limits.maxRounds; round++) {
      // Stopped (by the student) while a tool ran: don't start another model turn.
      if (signal?.aborted) break;
      // The last turn allowed answers with what it has instead of ending on a tool call and no text.
      let mustAnswer = round === limits.maxRounds - 1;
      let maxTokens = limits.maxOutputTokens;
      if (limits.maxCostUsd > 0 && model.cost.output > 0) {
        // Reserve what the turn can cost before it starts: the input it will send and every output token it may use.
        const inputCost = (estimateInputTokens(systemPrompt, conversation, tools) * model.cost.input) / 1_000_000;
        const affordable = Math.floor(((limits.maxCostUsd - usage.cost - inputCost) / model.cost.output) * 1_000_000);
        if (affordable < MIN_TURN_TOKENS && round > 0) {
          costLimited = true;
          break;
        }
        if (affordable < maxTokens) {
          // Only a short answer fits: it answers now, without tools.
          maxTokens = Math.max(affordable, MIN_TURN_TOKENS);
          mustAnswer = true;
          costLimited = true;
        }
      }
      // An extension can stop this model message (a step it refused) without stopping the answer.
      const messageAbort = extensions.length > 0 ? new AbortController() : undefined;
      const host: ExtensionHost = {
        say: emit,
        abort: () => messageAbort?.abort(),
        signal: signal ?? new AbortController().signal,
      };
      clock?.mark("modelRequest");
      const events = models.streamSimple(
        model,
        { systemPrompt, messages: conversation, tools },
        {
          reasoning: model.reasoning ? reasoning : undefined,
          signal: messageAbort ? (signal ? AbortSignal.any([signal, messageAbort.signal]) : messageAbort.signal) : signal,
          maxTokens,
          ...(mustAnswer && tools.length > 0 ? { toolChoice: "none" as const } : {}),
          ...(sessionId ? { sessionId } : {}),
        }
      );

      let lastContentIndex: number | undefined;
      let final: AssistantMessage | undefined;
      let written = "";
      let abortedByExtension = false;
      for await (const event of events) {
        if (event.type === "text_delta") clock?.mark("firstToken");
        if (event.type === "text_delta" && textOwner) {
          written += event.delta;
          textOwner.textDelta(event.delta, host);
        } else if (event.type === "toolcall_delta" && extensions.length > 0) {
          for (const e of extensions) e.toolCallDelta(event.contentIndex, event.delta, host);
        } else if (event.type === "text_delta") {
          // Separate text from different content blocks, and from the previous turn.
          if (event.contentIndex !== lastContentIndex && sentText && !sentText.endsWith("\n\n")) {
            emit("\n\n");
          }
          lastContentIndex = event.contentIndex;
          emit(event.delta);
        } else if (event.type === "done") {
          final = event.message;
          count(final);
        } else if (event.type === "error") {
          count(event.error);
          if (messageAbort?.signal.aborted && !signal?.aborted) {
            final = event.error;
            abortedByExtension = true;
            break;
          }
          if (event.reason === "aborted" || signal?.aborted) return { casCalls, usage };
          return { failure: event.error.errorMessage ?? "Unknown error", casCalls, usage };
        }
      }

      if (extensions.length > 0) {
        const info = {
          stopReason: abortedByExtension ? "aborted" : (final?.stopReason ?? "stop"),
          abortedByExtension,
          roundsLeft: limits.maxRounds - round - 1,
        };
        let followUp: { followUp?: string; keep?: string } | undefined;
        for (const e of extensions) {
          const result = await e.messageEnd(host, info);
          if (result?.followUp && !followUp) followUp = result;
        }
        if (signal?.aborted) return { casCalls, usage };
        if (followUp?.followUp && info.roundsLeft > 0) {
          // The model's message as it stays in the conversation (text only: a cut-off message's reasoning can't be
          // replayed), then the code's follow-up, which starts the next model message.
          conversation.push(keptMessage(model, final, followUp.keep ?? written));
          conversation.push({ role: "user", content: followUp.followUp, timestamp: Date.now() });
          continue;
        }
        // Stopped by an extension, also once the provider had finished (a line refused at the end): none of its tool
        // calls run, and no further model message starts.
        if (abortedByExtension || messageAbort?.signal.aborted) break;
      }

      if (final?.stopReason === "length") truncated = true;
      const toolCalls = final?.content.filter((c) => c.type === "toolCall") ?? [];
      if (!final || final.stopReason !== "toolUse" || toolCalls.length === 0 || mustAnswer) break;

      conversation.push(final);
      for (const call of toolCalls) {
        // Stopped or out of time: no further tool call (and no paid search or CAS call with it) is started.
        if (signal?.aborted) return { casCalls, usage };
        const result = await runTool(call, casCalls);
        conversation.push(result);
        if (call.name === CAS_TOOL_NAME) casCalls++;
        onToolCall?.({
          name: call.name,
          arguments: call.arguments,
          result: result.content.map((c) => (c.type === "text" ? c.text : "")).join(""),
          isError: result.isError,
          ms: result.durationMs ?? 0,
        });
      }
      onCasCalls?.(casCalls);
    }
    return { casCalls, usage, ...(truncated ? { truncated } : {}), ...(costLimited ? { costLimited } : {}) };
  } catch (error) {
    // A stop is not a failure, whichever way the provider reports the abort.
    if (signal?.aborted) return { casCalls, usage };
    return { failure: error instanceof Error ? error.message : String(error), casCalls, usage };
  }
}

/** Each extension's turn context as a block at the end of the student's newest message. */
function withTurnContext(messages: Message[], extensions: readonly ExtensionSession[]): Message[] {
  const blocks = extensions.map((e) => e.turnContext().trim()).filter(Boolean);
  if (!blocks.length) return messages;
  const block = blocks.join("\n\n");
  const last = messages.length - 1;
  const message = messages[last];
  if (message?.role !== "user") return [...messages, { role: "user", content: block, timestamp: Date.now() }];
  const content =
    typeof message.content === "string"
      ? `${message.content}\n\n${block}`
      : [...message.content, { type: "text" as const, text: `\n\n${block}` }];
  return [...messages.slice(0, last), { ...message, content }];
}

/** The model's message, reduced to the text that stays in the conversation before a follow-up. */
function keptMessage(model: Model<Api>, message: AssistantMessage | undefined, text: string): AssistantMessage {
  const base: AssistantMessage = message ?? {
    role: "assistant",
    content: [],
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason: "stop",
    timestamp: Date.now(),
  };
  return { ...base, content: text ? [{ type: "text", text }] : [], stopReason: "stop", errorMessage: undefined };
}
