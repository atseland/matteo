import { describe, expect, it, vi } from "vitest";
import type { TutorExtension } from "@/lib/ai/extension";
import { toPiExtension, type PiExtensionAPI } from "./pi-adapter";

/** A pi stand-in that records the handlers an extension registers, and what it sends. */
function fakePi() {
  const handlers = new Map<string, (...args: never[]) => unknown>();
  const sent: { message: unknown; options: unknown }[] = [];
  const pi = {
    on: (event: string, handler: (...args: never[]) => unknown) => void handlers.set(event, handler),
    sendMessage: (message: unknown, options: unknown) => void sent.push({ message, options }),
  } as unknown as PiExtensionAPI;
  const fire = (event: string, ...args: unknown[]) => (handlers.get(event) as (...a: unknown[]) => unknown)(...args);
  return { pi, fire, sent };
}

describe("the pi-harness adapter", () => {
  it("maps the extension onto pi's events: prompt, context, stream, abort and the follow-up", async () => {
    const said: string[] = [];
    const ext: TutorExtension<{ n: number }, string> = {
      name: "tavla",
      ownsText: true,
      systemSection: () => "## Tavla",
      turnContext: (s) => `[Tavla nå] ${s.n}`,
      onTextDelta(delta, io) {
        io.say(delta.toUpperCase());
        if (delta.includes("feil")) io.abort("feil");
      },
      onMessageEnd: async (_io, info) => (info.abortedByExtension ? { followUp: "[Koden] rett det", keep: "kept" } : undefined),
    };
    const { pi, fire, sent } = fakePi();
    toPiExtension(ext, { state: { n: 3 }, userId: "u", conversationId: "c", say: (t) => said.push(t), emit: () => {} })(pi);

    expect(fire("before_agent_start", { systemPrompt: "base" })).toEqual({ systemPrompt: "base\n\n## Tavla" });
    expect(fire("context", { messages: [] })).toEqual({ messages: [expect.objectContaining({ role: "user", content: "[Tavla nå] 3" })] });

    const ctx = { abort: vi.fn() };
    fire("message_update", { assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "hei " } }, ctx);
    fire("message_update", { assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "feil" } }, ctx);
    expect(said).toEqual(["HEI ", "FEIL"]);
    expect(ctx.abort).toHaveBeenCalledOnce();

    const replaced = await fire("message_end", { message: { role: "assistant", content: [], stopReason: "aborted" } }, ctx);
    expect(sent).toEqual([{ message: { customType: "tavla", content: "[Koden] rett det", display: false }, options: { deliverAs: "followUp", triggerTurn: true } }]);
    expect(replaced).toEqual({ message: { role: "assistant", content: [{ type: "text", text: "kept" }], stopReason: "stop" } });
    expect(await fire("message_end", { message: { role: "user" } }, ctx)).toBeUndefined();
  });
});
