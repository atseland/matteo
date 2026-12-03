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
import { envInt } from "@/lib/env";
import { CAS_TOOL, CAS_TOOL_NAME, runCasTool } from "./cas-tool";
import { DEMO_PROVIDER_ID } from "./demo";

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
 * (6000), TUTOR_DEMO_MAX_ROUNDS (4) and TUTOR_DEMO_MAX_COST_MICRO_USD (25000, which is USD 0.025: ten times what an
 * answer costs on average).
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
    maxCostUsd: demo ? envInt("TUTOR_DEMO_MAX_COST_MICRO_USD", 25_000) / 1_000_000 : 0,
  };
}

export type TutorTurnResult = {
  /** Error message from the provider, if the answer failed. Partial text may still have been sent. */
  failure?: string;
  /** CAS calls the model made. */
  casCalls: number;
  /** Tokens over all the model turns, and what they cost at the catalog price (USD; 0 for subscriptions). */
  usage: { input: number; output: number; cacheRead: number; reasoning: number; cost: number; turns: number };
};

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
}): Promise<TutorTurnResult> {
  const limits = { ...turnLimits(model), ...limitOverrides };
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
    // Set once the answer has cost more than the limit: the next turn must answer, not call tools.
    let overBudget = false;
    for (let round = 0; round < limits.maxRounds; round++) {
      // Stopped (by the student) while a tool ran: don't start another model turn.
      if (signal?.aborted) break;
      // The last turn allowed answers with what it has instead of ending on a tool call and no text.
      const mustAnswer = overBudget || round === limits.maxRounds - 1;
      const events = models.streamSimple(
        model,
        { systemPrompt, messages: conversation, tools },
        {
          reasoning: model.reasoning ? reasoning : undefined,
          signal,
          maxTokens: limits.maxOutputTokens,
          ...(mustAnswer && tools.length > 0 ? { toolChoice: "none" as const } : {}),
        }
      );

      let lastContentIndex: number | undefined;
      let final: AssistantMessage | undefined;
      for await (const event of events) {
        if (event.type === "text_delta") {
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
          if (event.reason === "aborted" || signal?.aborted) return { casCalls, usage };
          return { failure: event.error.errorMessage ?? "Unknown error", casCalls, usage };
        }
      }

      const toolCalls = final?.content.filter((c) => c.type === "toolCall") ?? [];
      if (!final || final.stopReason !== "toolUse" || toolCalls.length === 0 || mustAnswer) break;

      conversation.push(final);
      for (const call of toolCalls) {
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
      if (limits.maxCostUsd > 0 && usage.cost >= limits.maxCostUsd) overBudget = true;
    }
  } catch (error) {
    // A stop is not a failure, whichever way the provider reports the abort.
    if (signal?.aborted) return { casCalls, usage };
    return { failure: error instanceof Error ? error.message : String(error), casCalls, usage };
  }
  return { casCalls, usage };
}
