/**
 * A thin adapter that loads a TutorExtension (src/lib/ai/extension.ts) into a pi harness, as a pi-coding-agent
 * extension. Matteo doesn't depend on pi-coding-agent: the few parts of its ExtensionAPI the adapter uses are written
 * out below as structural types (pi-coding-agent 1.6, docs/extensions.md), so a harness passes its real `pi` object.
 *
 * - before_agent_start: the extension's system section after the system prompt;
 * - context: «[Tavla nå]» as a message at the end of the context, before each model call;
 * - message_update: text and tool-call deltas to the extension (ctx.abort() stops the message);
 * - message_end: the extension's onMessageEnd; a follow-up is sent with deliverAs "followUp" and triggerTurn, and the
 *   finished message is replaced with the text the extension keeps.
 *
 * Only the host knows where the chat and the client are: it passes `say` and `emit`.
 */
import type { ExtensionHost, MessageEndInfo, TutorExtension } from "@/lib/ai/extension";

export type PiAssistantMessageEvent =
  | { type: "text_delta"; contentIndex: number; delta: string }
  | { type: "toolcall_delta"; contentIndex: number; delta: string }
  | { type: string; contentIndex?: number; delta?: string };

type PiMessage = { role: string; content?: unknown; stopReason?: string; [key: string]: unknown };

export type PiExtensionContext = { abort(): void; signal?: AbortSignal };

/** The part of pi-coding-agent's ExtensionAPI the adapter uses. */
export type PiExtensionAPI = {
  on(event: "before_agent_start", handler: (event: { systemPrompt: string }) => { systemPrompt: string } | void): void;
  on(event: "context", handler: (event: { messages: PiMessage[] }) => { messages: PiMessage[] } | void): void;
  on(event: "message_update", handler: (event: { message?: PiMessage; assistantMessageEvent: PiAssistantMessageEvent }, ctx: PiExtensionContext) => void): void;
  on(event: "message_end", handler: (event: { message: PiMessage }, ctx: PiExtensionContext) => Promise<{ message: PiMessage } | void>): void;
  sendMessage(
    message: { customType: string; content: string; display?: boolean },
    options?: { deliverAs?: "steer" | "followUp" | "nextTurn"; triggerTurn?: boolean }
  ): void;
};

export type PiAdapterDeps<S, E> = {
  state: S;
  userId: string;
  conversationId: string;
  /** Text for the student's chat. */
  say(text: string): void;
  /** A typed event to the client. */
  emit(event: E): void;
  /** Model messages the harness allows after this one (for the correction round). */
  roundsLeft?: () => number;
};

/** The extension as a pi extension factory: `export default toPiExtension(ext, deps)` in the harness. */
export function toPiExtension<S, E>(extension: TutorExtension<S, E>, deps: PiAdapterDeps<S, E>) {
  return function register(pi: PiExtensionAPI) {
    let aborted = false;
    const io = (ctx: PiExtensionContext) => {
      const host: ExtensionHost = {
        say: deps.say,
        abort: () => {
          aborted = true;
          ctx.abort();
        },
        signal: ctx.signal ?? new AbortController().signal,
      };
      return { ...host, state: deps.state, emit: deps.emit, userId: deps.userId, conversationId: deps.conversationId };
    };

    pi.on("before_agent_start", (event) => {
      const section = extension.systemSection().trim();
      return section ? { systemPrompt: `${event.systemPrompt}\n\n${section}` } : undefined;
    });

    pi.on("context", (event) => {
      const block = extension.turnContext(deps.state).trim();
      if (!block) return undefined;
      return { messages: [...event.messages, { role: "user", content: block, timestamp: Date.now() }] };
    });

    pi.on("message_update", (event, ctx) => {
      const a = event.assistantMessageEvent;
      if (a.type === "text_delta" && typeof a.delta === "string") extension.onTextDelta?.(a.delta, io(ctx));
      if (a.type === "toolcall_delta" && typeof a.delta === "string") extension.onToolCallDelta?.(a.contentIndex ?? 0, a.delta, io(ctx));
    });

    pi.on("message_end", async (event, ctx) => {
      if (event.message.role !== "assistant") return;
      const info: MessageEndInfo = {
        stopReason: aborted ? "aborted" : String(event.message.stopReason ?? "stop"),
        abortedByExtension: aborted,
        roundsLeft: deps.roundsLeft?.() ?? 1,
      };
      aborted = false;
      const result = await extension.onMessageEnd(io(ctx), info);
      if (!result?.followUp) return;
      pi.sendMessage({ customType: extension.name, content: result.followUp, display: false }, { deliverAs: "followUp", triggerTurn: true });
      if (result.keep === undefined) return;
      return { message: { ...event.message, content: [{ type: "text", text: result.keep }], stopReason: "stop" } };
    });
  };
}
