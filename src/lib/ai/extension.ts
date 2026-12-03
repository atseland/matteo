/**
 * Tutor extensions: a small, pi-shaped way for a feature to own part of an answer inside Matteo's own loop
 * (runTutorTurn). The shape follows pi-coding-agent's ExtensionAPI so the same extension can later be loaded in a pi
 * harness through a thin adapter (src/lib/board/extension/pi-adapter.ts):
 *
 * - `systemSection`  ~ before_agent_start: a fixed section after the system prompt (fixed, so the prefix caches);
 * - `turnContext`    ~ context: a block at the end of the student's message, for this turn only («[Tavla nå]»);
 * - `onTextDelta`    ~ message_update/text_delta: an extension that owns the text reads the model's stream and says
 *                      what reaches the chat (the line protocol);
 * - `onToolCallDelta`~ message_update/toolcall_delta: streamed tool arguments (an alternative transport);
 * - `onMessageEnd`   ~ message_end + sendMessage(followUp): after each model message; a follow-up starts one more
 *                      model turn with that text from the code (a correction round).
 *
 * `abort` (~ ctx.abort()) stops the model's current message at once, without stopping the answer: the loop then calls
 * onMessageEnd, which may ask for a follow-up.
 */

/** What the loop offers an extension while a model message streams. */
export type ExtensionHost = {
  /** Text for the chat, as part of the answer the student reads. */
  say(text: string): void;
  /** Stops the model's current message (not the answer); onMessageEnd follows. */
  abort(reason: string): void;
  /** The answer's signal: aborted when the student stops it or it runs out of time. */
  signal: AbortSignal;
};

/** What an extension's own context gives it: its state for this conversation, and a typed channel to the client. */
export type ExtIO<S, E> = ExtensionHost & {
  state: S;
  emit(event: E): void;
  userId: string;
  conversationId: string;
};

export type MessageEndInfo = {
  /** Why the provider stopped: "stop", "length", "toolUse", or "aborted" when an extension aborted it. */
  stopReason: string;
  /** The extension stopped this message with abort(). */
  abortedByExtension: boolean;
  /** Model messages left in this answer after this one. */
  roundsLeft: number;
};

export type MessageEndResult = {
  /** Text from the code that starts one more model message (a correction round). */
  followUp?: string;
  /** What the model wrote, as it stays in the conversation before the follow-up; default: all the text it wrote. */
  keep?: string;
};

export interface TutorExtension<S, E> {
  readonly name: string;
  /** Whether the model's text goes to this extension instead of straight to the chat. */
  readonly ownsText?: boolean;
  systemSection(): string;
  turnContext(state: S): string;
  onTextDelta?(delta: string, io: ExtIO<S, E>): void;
  onToolCallDelta?(contentIndex: number, delta: string, io: ExtIO<S, E>): void;
  onMessageEnd(io: ExtIO<S, E>, info: MessageEndInfo): Promise<MessageEndResult | void>;
}

/**
 * An extension bound to one answer: its state and the client channel are fixed, and the loop supplies the host. This
 * is what runTutorTurn takes, so the loop needs no knowledge of any extension's state.
 */
export type ExtensionSession = {
  readonly name: string;
  readonly ownsText: boolean;
  systemSection(): string;
  turnContext(): string;
  textDelta(delta: string, host: ExtensionHost): void;
  toolCallDelta(contentIndex: number, delta: string, host: ExtensionHost): void;
  messageEnd(host: ExtensionHost, info: MessageEndInfo): Promise<MessageEndResult | void>;
};

export function openSession<S, E>(
  extension: TutorExtension<S, E>,
  context: { state: S; emit(event: E): void; userId: string; conversationId: string }
): ExtensionSession {
  const io = (host: ExtensionHost): ExtIO<S, E> => ({ ...context, ...host, emit: context.emit, state: context.state });
  return {
    name: extension.name,
    ownsText: Boolean(extension.ownsText),
    systemSection: () => extension.systemSection(),
    turnContext: () => extension.turnContext(context.state),
    textDelta: (delta, host) => extension.onTextDelta?.(delta, io(host)),
    toolCallDelta: (i, delta, host) => extension.onToolCallDelta?.(i, delta, io(host)),
    messageEnd: (host, info) => extension.onMessageEnd(io(host), info),
  };
}

/** The system prompt with each extension's fixed section after it. Unchanged (the same string) without extensions. */
export function extendSystemPrompt(systemPrompt: string, sessions: readonly ExtensionSession[]): string {
  const sections = sessions.map((s) => s.systemSection().trim()).filter(Boolean);
  return sections.length ? `${systemPrompt}\n\n${sections.join("\n\n")}` : systemPrompt;
}
