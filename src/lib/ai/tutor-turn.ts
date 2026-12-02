import type { Api, AssistantMessage, Message, Model, Models } from "@earendil-works/pi-ai";
import { CAS_TOOL, runCasTool } from "./cas-tool";

/** Model turns per answer: the model may call the CAS, read the results and call it again. */
export const MAX_TOOL_ROUNDS = 6;

export type TutorTurnResult = {
  /** Error message from the provider, if the answer failed. Partial text may still have been sent. */
  failure?: string;
  /** CAS calls the model made. */
  casCalls: number;
};

/**
 * One tutor answer. The model may answer directly, or call the CAS (Giac), read the results and
 * continue, up to MAX_TOOL_ROUNDS turns. Text from every turn is passed to `onText` as one answer
 * (with a blank line between separate blocks); `onCasCalls` reports the running CAS call count.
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
}: {
  models: Models;
  model: Model<Api>;
  systemPrompt: string;
  messages: Message[];
  signal?: AbortSignal;
  onText: (delta: string) => void;
  onCasCalls?: (count: number) => void;
  /** Every CAS call with its result, e.g. for logging and evaluation. */
  onToolCall?: (call: { expression: unknown; result: string; isError: boolean; ms: number }) => void;
}): Promise<TutorTurnResult> {
  const conversation = [...messages];
  let casCalls = 0;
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
      const events = models.streamSimple(
        model,
        { systemPrompt, messages: conversation, tools: [CAS_TOOL] },
        { reasoning: model.reasoning ? "medium" : undefined, signal }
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
        } else if (event.type === "error") {
          if (event.reason === "aborted") return { casCalls };
          return { failure: event.error.errorMessage ?? "Unknown error", casCalls };
        }
      }

      const toolCalls = final?.content.filter((c) => c.type === "toolCall") ?? [];
      if (!final || final.stopReason !== "toolUse" || toolCalls.length === 0) break;

      conversation.push(final);
      for (const call of toolCalls) {
        const result = await runCasTool(call, casCalls);
        conversation.push(result);
        casCalls++;
        onToolCall?.({
          expression: call.arguments?.expression,
          result: result.content.map((c) => (c.type === "text" ? c.text : "")).join(""),
          isError: result.isError,
          ms: result.durationMs ?? 0,
        });
      }
      onCasCalls?.(casCalls);
    }
  } catch (error) {
    return { failure: error instanceof Error ? error.message : String(error), casCalls };
  }
  return { casCalls };
}
