import { existsSync } from "node:fs";
import { createModels, type Message } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { casEval, getGiac, giacPath } from "@/lib/cas/giac";
import { CAS_TOOL_NAME, MAX_CAS_CALLS, MAX_RESULT_CHARS, runCasTool } from "./cas-tool";
import { DEMO_PROVIDER_ID } from "./demo";
import type { ExtensionSession } from "./extension";
import { MAX_TOOL_ROUNDS, runTutorTurn, turnLimits, tutorSessionKey } from "./tutor-turn";

const question: Message[] = [
  { role: "user", content: "Løs x^2 - 5x + 6 = 0", timestamp: Date.now() },
];

function setup() {
  const faux = fauxProvider({ tokensPerSecond: 0 });
  const models = createModels();
  models.setProvider(faux.provider);
  return { faux, models, model: faux.getModel() };
}

/** Text of the last tool result the model was given. */
function lastToolResult(messages: readonly Message[]) {
  const result = [...messages].reverse().find((m) => m.role === "toolResult");
  if (!result || result.role !== "toolResult") return undefined;
  const text = result.content.map((c) => (c.type === "text" ? c.text : "")).join("");
  return { text, isError: result.isError };
}

describe.skipIf(!existsSync(giacPath()))("tutor turn with the CAS tool (faux model, real Giac)", () => {
  // The first call loads the WebAssembly engine, which can take seconds on a CI runner; keep it out of the tests.
  beforeAll(() => casEval("1+1"), 60_000);
  afterAll(() => getGiac().close());

  it("lets the model check with the CAS before answering", async () => {
    const { faux, models, model } = setup();
    let seen: ReturnType<typeof lastToolResult>;
    faux.setResponses([
      fauxAssistantMessage(
        [fauxText("La meg sjekke."), fauxToolCall(CAS_TOOL_NAME, { expression: "solve(x^2-5*x+6=0,x)" })],
        { stopReason: "toolUse" }
      ),
      (context) => {
        seen = lastToolResult(context.messages);
        return fauxAssistantMessage("Prøv å faktorisere: hvilke to tall har sum 5 og produkt 6?");
      },
    ]);

    let text = "";
    const counts: number[] = [];
    const result = await runTutorTurn({
      models,
      model,
      systemPrompt: "test",
      messages: question,
      onText: (d) => (text += d),
      onCasCalls: (n) => counts.push(n),
    });

    expect(result).toMatchObject({ casCalls: 1, usage: { turns: 2 } });
    expect(result.failure).toBeUndefined();
    expect(seen).toEqual({ text: "[2,3]", isError: false });
    expect(counts).toEqual([1]);
    expect(text).toBe("La meg sjekke.\n\nPrøv å faktorisere: hvilke to tall har sum 5 og produkt 6?");
  }, 60_000);

  it("returns CAS errors to the model so it can correct itself", async () => {
    const { faux, models, model } = setup();
    const results: ReturnType<typeof lastToolResult>[] = [];
    faux.setResponses([
      fauxAssistantMessage(fauxToolCall(CAS_TOOL_NAME, { expression: "diff(x^3,x" }), { stopReason: "toolUse" }),
      (context) => {
        results.push(lastToolResult(context.messages));
        return fauxAssistantMessage(fauxToolCall(CAS_TOOL_NAME, { expression: "diff(x^3,x)" }), {
          stopReason: "toolUse",
        });
      },
      (context) => {
        results.push(lastToolResult(context.messages));
        return fauxAssistantMessage("Den deriverte er $3x^2$.");
      },
    ]);

    const result = await runTutorTurn({ models, model, systemPrompt: "test", messages: question, onText: () => {} });
    expect(result.casCalls).toBe(2);
    expect(results[0]?.isError).toBe(true);
    expect(results[1]).toEqual({ text: "3*x^2", isError: false });
  }, 60_000);

  it("cuts huge CAS results", async () => {
    const result = await runCasTool(fauxToolCall(CAS_TOOL_NAME, { expression: "2^20000" }), 0);
    const text = result.content[0].type === "text" ? result.content[0].text : "";
    expect(result.isError).toBe(false);
    expect(text.length).toBeLessThan(MAX_RESULT_CHARS + 300);
    expect(text).toMatch(/truncated/);
  }, 60_000);

  it("stops after a bounded number of rounds", async () => {
    const { faux, models, model } = setup();
    faux.setResponses(
      Array.from({ length: MAX_TOOL_ROUNDS + 2 }, () =>
        fauxAssistantMessage(fauxToolCall(CAS_TOOL_NAME, { expression: "1+1" }), { stopReason: "toolUse" })
      )
    );
    const result = await runTutorTurn({ models, model, systemPrompt: "test", messages: question, onText: () => {} });
    // The last turn is asked to answer without tools, so its tool call (from a model that ignores that) isn't run.
    expect(result.casCalls).toBe(MAX_TOOL_ROUNDS - 1);
    expect(faux.state.callCount).toBe(MAX_TOOL_ROUNDS);
  }, 60_000);
});

const noResult = async (call: { id: string; name: string }) => ({
  role: "toolResult" as const,
  toolCallId: call.id,
  toolName: call.name,
  content: [],
  isError: false,
  timestamp: 0,
});

describe("limits per answer", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("tells the model how many tokens a turn may use, and asks the last turn to answer without tools", async () => {
    const { faux, models, model } = setup();
    const seen: { maxTokens?: number; toolChoice?: string }[] = [];
    const step = (stop: boolean) => (_c: unknown, options: { maxTokens?: number; toolChoice?: string } | undefined) => {
      seen.push({ maxTokens: options?.maxTokens, toolChoice: options?.toolChoice });
      return stop
        ? fauxAssistantMessage("Ferdig.")
        : fauxAssistantMessage(fauxToolCall("vis_graf", { f: "x" }), { stopReason: "toolUse" });
    };
    faux.setResponses([step(false), step(true)]);
    let text = "";
    await runTutorTurn({
      models,
      model,
      systemPrompt: "test",
      messages: question,
      onText: (d) => (text += d),
      runTool: noResult,
      limits: { maxRounds: 2, maxOutputTokens: 777 },
    });
    expect(seen).toEqual([
      { maxTokens: 777, toolChoice: undefined },
      { maxTokens: 777, toolChoice: "none" },
    ]);
    expect(text).toBe("Ferdig.");
  });

  it("gives the demo fewer rounds and tokens than a student's own account, from the environment", () => {
    const own = turnLimits({ provider: "openai", maxTokens: 128_000 });
    const demo = turnLimits({ provider: DEMO_PROVIDER_ID, maxTokens: 32_000 });
    expect(own).toEqual({ maxRounds: MAX_TOOL_ROUNDS, maxOutputTokens: 16_000, maxCostUsd: 0 });
    expect(demo.maxRounds).toBeLessThan(own.maxRounds);
    expect(demo.maxOutputTokens).toBeLessThan(own.maxOutputTokens);
    expect(demo.maxCostUsd).toBeGreaterThan(0);
    vi.stubEnv("TUTOR_DEMO_MAX_ROUNDS", "2");
    vi.stubEnv("TUTOR_MAX_OUTPUT_TOKENS", "4000");
    expect(turnLimits({ provider: DEMO_PROVIDER_ID, maxTokens: 32_000 }).maxRounds).toBe(2);
    expect(turnLimits({ provider: "openai", maxTokens: 2000 }).maxOutputTokens).toBe(2000);
    expect(turnLimits({ provider: "openai", maxTokens: 128_000 }).maxOutputTokens).toBe(4000);
  });

  it("refuses limits that aren't whole numbers", () => {
    vi.stubEnv("TUTOR_MAX_OUTPUT_TOKENS", "lots");
    expect(() => turnLimits({ provider: "openai", maxTokens: 1000 })).toThrow("TUTOR_MAX_OUTPUT_TOKENS");
    vi.stubEnv("TUTOR_MAX_OUTPUT_TOKENS", "");
    vi.stubEnv("TUTOR_DEMO_MAX_ROUNDS", "0");
    expect(() => turnLimits({ provider: DEMO_PROVIDER_ID, maxTokens: 1000 })).toThrow("TUTOR_DEMO_MAX_ROUNDS");
  });

  /** A model priced at USD 1000 per million output tokens (the faux provider doesn't price its turns itself). */
  function pricedSetup(costPerTurn = 0) {
    const faux = fauxProvider({
      tokensPerSecond: 0,
      models: [{ id: "priced", cost: { input: 1, output: 1000, cacheRead: 0, cacheWrite: 0 } }],
    });
    const plain = createModels();
    plain.setProvider(faux.provider);
    const models = Object.create(plain) as typeof plain;
    models.streamSimple = ((...args: Parameters<typeof plain.streamSimple>) => {
      const inner = plain.streamSimple(...args);
      return (async function* () {
        for await (const event of inner) {
          if (event.type === "done") event.message.usage.cost.total = costPerTurn;
          yield event;
        }
      })();
    }) as unknown as typeof plain.streamSimple;
    return { faux, models, model: faux.getModel() };
  }

  it("reserves a turn's cost before it starts: only the tokens that fit are allowed, and the turn answers without tools", async () => {
    const { faux, models, model } = pricedSetup();
    const seen: { maxTokens?: number; toolChoice?: string }[] = [];
    faux.setResponses([
      (_c, options) => {
        seen.push({ maxTokens: options?.maxTokens, toolChoice: options?.toolChoice });
        return fauxAssistantMessage("Svar.");
      },
    ]);
    // USD 1 at USD 1000 per million output tokens is about 1000 tokens, less the estimated input.
    const result = await runTutorTurn({
      models,
      model,
      systemPrompt: "test",
      messages: question,
      onText: () => {},
      limits: { maxRounds: 6, maxCostUsd: 1, maxOutputTokens: 5000 },
    });
    expect(seen).toHaveLength(1);
    expect(seen[0].maxTokens).toBeGreaterThan(900);
    expect(seen[0].maxTokens).toBeLessThanOrEqual(1000);
    expect(seen[0].toolChoice).toBe("none");
    expect(result.costLimited).toBe(true);
  });

  it("doesn't start a turn that wouldn't fit after the cost so far", async () => {
    const { faux, models, model } = pricedSetup(9.9);
    faux.setResponses([
      fauxAssistantMessage(fauxToolCall("vis_graf", { f: "x" }), { stopReason: "toolUse" }),
      fauxAssistantMessage("Skal ikke vises."),
    ]);
    const result = await runTutorTurn({
      models,
      model,
      systemPrompt: "test",
      messages: question,
      onText: () => {},
      runTool: noResult,
      limits: { maxRounds: 6, maxCostUsd: 10, maxOutputTokens: 5000 },
    });
    expect(faux.state.callCount).toBe(1);
    expect(result.costLimited).toBe(true);
  });

  it("says so when a turn stops on the output token limit", async () => {
    const { faux, models, model } = setup();
    faux.setResponses([fauxAssistantMessage("Halvveis", { stopReason: "length" })]);
    const result = await runTutorTurn({ models, model, systemPrompt: "test", messages: question, onText: () => {} });
    expect(result.truncated).toBe(true);
    faux.setResponses([fauxAssistantMessage("Ferdig.")]);
    expect((await runTutorTurn({ models, model, systemPrompt: "test", messages: question, onText: () => {} })).truncated).toBeUndefined();
  });
});

describe("stopping an answer", () => {
  it("ends without a failure and without another model turn when stopped while a tool runs", async () => {
    const { faux, models, model } = setup();
    faux.setResponses([
      fauxAssistantMessage([fauxText("Jeg tegner en graf."), fauxToolCall("vis_graf", { f: "x^2" })], {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage("Dette skal eleven ikke se."),
    ]);
    const controller = new AbortController();

    let text = "";
    const result = await runTutorTurn({
      models,
      model,
      systemPrompt: "test",
      messages: question,
      signal: controller.signal,
      onText: (d) => (text += d),
      runTool: async (call) => {
        controller.abort();
        return { role: "toolResult", toolCallId: call.id, toolName: call.name, content: [], isError: false, timestamp: 0 };
      },
    });

    expect(result.failure).toBeUndefined();
    expect(faux.state.callCount).toBe(1);
    expect(text).toBe("Jeg tegner en graf.");
  });
});

describe("an answer that is aborted while tools are called", () => {
  it("starts no further tool call and no further model turn", async () => {
    const { faux, models, model } = setup();
    const stopped = new AbortController();
    faux.setResponses([
      fauxAssistantMessage(
        [fauxToolCall("a", {}), fauxToolCall("b", {}), fauxToolCall("c", {})],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("skal ikke komme"),
    ]);
    const ran: string[] = [];
    const result = await runTutorTurn({
      models,
      model,
      systemPrompt: "test",
      messages: question,
      signal: stopped.signal,
      onText: () => {},
      runTool: async (call) => {
        ran.push(call.name);
        stopped.abort(); // the deadline passes during the first tool
        return { role: "toolResult", toolCallId: call.id, toolName: call.name, content: [], isError: false, timestamp: 0 };
      },
    });
    expect(ran).toEqual(["a"]);
    expect(faux.state.callCount).toBe(1);
    expect(result.failure).toBeUndefined();
  });
});

describe("runCasTool guards", () => {
  const call = (name: string, args: Record<string, unknown>) => fauxToolCall(name, args as never);

  it("rejects unknown tools, bad arguments and calls over the limit", async () => {
    expect((await runCasTool(call("shell", { expression: "1" }), 0)).isError).toBe(true);
    expect((await runCasTool(call(CAS_TOOL_NAME, { expr: "1" }), 0)).isError).toBe(true);
    const over = await runCasTool(call(CAS_TOOL_NAME, { expression: "1+1" }), MAX_CAS_CALLS);
    expect(over.isError).toBe(true);
    expect(over.content[0]).toMatchObject({ text: expect.stringMatching(/limit/) });
  });
});

describe("annotate", () => {
  it("explains Giac outputs that are easy to misread", async () => {
    const { annotate } = await import("./cas-tool");
    expect(annotate("limit(1/x,x,0)", "infinity").join(" ")).toMatch(/one-sided/);
    expect(annotate("limit(1/x,x,0,1)", "+infinity")).toEqual([]);
    expect(annotate("limit(sin(1/x),x,0)", "bounded_function(1)").join(" ")).toMatch(/does not exist/);
    expect(annotate("solve(x^2+1>0,x)", "[x]").join(" ")).toMatch(/every real x/);
    expect(annotate("solve(x^3-3*x+1=0,x)", "[1/54*rootof([[3]])]").join(" ")).toMatch(/fsolve/);
    expect(annotate("solve(sin(x)=1/2,x)", "[1/6*pi,5/6*pi]").join(" ")).toMatch(/period/);
    expect(annotate("solve(x^2=4,x)", "[-2,2]")).toEqual([]);
  });
});

describe("tutor turn without extensions (TAVLE_V2 unset)", () => {
  it("gives the model exactly the system prompt, messages, tools and options it was given", async () => {
    const calls: unknown[][] = [];
    for (const extensions of [undefined, []]) {
      const { faux, models, model } = setup();
      faux.setResponses([fauxAssistantMessage("Faktoriser.")]);
      const stream = models.streamSimple.bind(models);
      vi.spyOn(models, "streamSimple").mockImplementation((...args: Parameters<typeof models.streamSimple>) => {
        calls.push(args);
        return stream(...args);
      });
      const signal = new AbortController().signal;
      let text = "";
      await runTutorTurn({
        models,
        model,
        systemPrompt: "Du er en lærer.",
        messages: question,
        signal,
        onText: (d) => (text += d),
        ...(extensions ? { extensions } : {}),
      });
      expect(text).toBe("Faktoriser.");
      const [, context, options] = calls.at(-1) as [unknown, { systemPrompt: string; messages: Message[]; tools: unknown[] }, { signal: AbortSignal }];
      expect(context.systemPrompt).toBe("Du er en lærer.");
      expect(context.messages).toHaveLength(question.length);
      context.messages.forEach((m, i) => expect(m).toBe(question[i]));
      expect(options.signal).toBe(signal);
    }
    // With extensions left out or empty, the call is the same.
    expect(JSON.stringify(calls[0].slice(1))).toBe(JSON.stringify(calls[1].slice(1)));
  });
});

describe("tutor turn with an extension", () => {
  it("runs no tool call of a message an extension refused after it ended", async () => {
    const { faux, models, model } = setup();
    faux.setResponses([
      fauxAssistantMessage([fauxText("En linje."), fauxToolCall(CAS_TOOL_NAME, { expression: "1+1" })], { stopReason: "toolUse" }),
      fauxAssistantMessage("Skal ikke komme."),
    ]);
    const runTool = vi.fn();
    const session: ExtensionSession = {
      name: "late",
      ownsText: true,
      systemSection: () => "",
      turnContext: () => "",
      textDelta: () => {},
      toolCallDelta: () => {},
      // The last line is refused only once the message has ended: no follow-up, and the message is stopped.
      messageEnd: async (host) => host.abort("refused"),
    };
    await runTutorTurn({ models, model, systemPrompt: "s", messages: question, onText: () => {}, runTool, extensions: [session] });
    expect(runTool).not.toHaveBeenCalled();
    expect(faux.state.callCount).toBe(1);
  });
});

describe("tutor turn: the provider's cache key and the answer's clock", () => {
  const codex = { provider: "openai-codex", baseUrl: "https://chatgpt.com/backend-api" };
  const openrouter = { provider: "openrouter", baseUrl: "https://openrouter.ai/api/v1" };
  afterEach(() => vi.unstubAllEnvs());

  it("sends the session key when given, and marks the model request and the first text", async () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "test-secret");
    const { faux, models, model } = setup();
    const seen: (string | undefined)[] = [];
    const reply = (_: unknown, options: { sessionId?: string } | undefined) => {
      seen.push(options?.sessionId);
      return fauxAssistantMessage("Hei.");
    };
    faux.setResponses([reply, reply]);
    const marks: string[] = [];
    const clock = { mark: (stage: string) => marks.push(stage) };
    const key = tutorSessionKey("user-1", model);
    await runTutorTurn({ models, model, systemPrompt: "test", messages: question, onText: () => {}, tools: [], sessionId: key, clock });
    await runTutorTurn({ models, model, systemPrompt: "test", messages: question, onText: () => {}, tools: [] });
    expect(seen[0]).toBe(key);
    expect(seen[1]).toBeUndefined();
    expect(marks.indexOf("modelRequest")).toBeLessThan(marks.indexOf("firstToken"));
  });

  it("keys a student's answers alike at one provider, and differently at another", () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "test-secret");
    const key = tutorSessionKey("user-1", codex)!;
    expect(key).toBe(tutorSessionKey("user-1", codex));
    expect(key).not.toBe(tutorSessionKey("user-2", codex));
    // Switching provider (or endpoint) gives a key the two can't link.
    expect(key).not.toBe(tutorSessionKey("user-1", openrouter));
    expect(key).not.toBe(tutorSessionKey("user-1", { ...codex, baseUrl: "https://other.test" }));
    expect(key).not.toContain("user-1");
    expect(key.length).toBeLessThanOrEqual(64);
  });

  it("can't be recomputed from the user id without the server's secret", () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "test-secret");
    const key = tutorSessionKey("user-1", codex);
    vi.stubEnv("BETTER_AUTH_SECRET", "another-secret");
    expect(tutorSessionKey("user-1", codex)).not.toBe(key);
    // Without a secret there is no key: never one anyone could compute from the id.
    vi.stubEnv("BETTER_AUTH_SECRET", "");
    expect(tutorSessionKey("user-1", codex)).toBeUndefined();
  });
});
