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
import { CAS_TOOL, CAS_TOOL_NAME, runCasTool } from "./cas-tool";

/** Model turns per answer: the model may call tools, read the results and call again. */
export const MAX_TOOL_ROUNDS = 8;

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
}): Promise<TutorTurnResult> {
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
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      // Stopped (by the student) while a tool ran: don't start another model turn.
      if (signal?.aborted) break;
      const events = models.streamSimple(
        model,
        { systemPrompt, messages: conversation, tools },
        { reasoning: model.reasoning ? reasoning : undefined, signal }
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
      if (!final || final.stopReason !== "toolUse" || toolCalls.length === 0) break;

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
    }
  } catch (error) {
    // A stop is not a failure, whichever way the provider reports the abort.
    if (signal?.aborted) return { casCalls, usage };
    return { failure: error instanceof Error ? error.message : String(error), casCalls, usage };
  }
  return { casCalls, usage };
}
