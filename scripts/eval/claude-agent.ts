/**
 * A pi provider that runs Claude through the Claude Agent SDK, on the Claude Code login on this machine (the
 * developer's Claude subscription). Development only: it lets the tutor eval compare Claude models without API keys.
 * The app never uses it; there the tutor speaks with each user's own credential.
 *
 * pi drives the tool loop: it asks for one assistant message, runs the tools the model called and asks again with the
 * results. The Agent SDK runs its own loop instead, calling tools on an in-process MCP server. The bridge keeps one SDK
 * session alive per answer. When the model calls tools, the pi message ends with those calls and the MCP handlers wait;
 * when pi comes back with the results, the waiting handlers return them and the session goes on, streaming into the
 * next pi message. So the model sees native tool use, as through the API, and pi still runs every tool.
 *
 * Claude Code's own prompt, tools, settings, memory and MCP servers are all switched off: the model gets the tutor's
 * system prompt and the tutor's tools, nothing else. The SDK takes only user messages as input, so earlier turns of a
 * conversation are given as text in the first message.
 *
 * This is the developer's personal local setup, not a supported way to run the app: it reuses a subscription login
 * outside the app it was issued to. Check the provider's terms before doing the same; a deployed app uses each
 * student's own sign-in or key (src/lib/ai/providers.ts) or the demo tutor (src/lib/ai/demo.ts).
 */
import { createSdkMcpServer, query, tool, type Query, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import {
  calculateCost,
  createAssistantMessageEventStream,
  createProvider,
  getSystemMessageText,
  type AssistantMessage,
  type AssistantMessageEventStream,
  type Message,
  type Model,
  type Provider,
  type SimpleStreamOptions,
  type TextContent,
  type Tool,
  type TranscriptContext,
  type Usage,
} from "@earendil-works/pi-ai";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

const API = "claude-agent-sdk";
const PROVIDER = "claude-agent";
const SERVER = "tutor";
const PREFIX = `mcp__${SERVER}__`;
/** A session waiting for tool results that pi never sends (it stopped the loop) is closed after this. */
const IDLE_MS = 5 * 60 * 1000;

const MODELS = ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"];

type Effort = "low" | "medium" | "high" | "xhigh" | "max";
type CallResult = { content: { type: "text"; text: string }[]; isError: boolean };

/** Latest seven-day subscription use the SDK reported, 0–1, so a long run can stop before the quota does. */
export const subscriptionUse = { sevenDay: 0 };

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function emptyUsage(): Usage {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
}

function text(content: Message["content"] | undefined): string {
  if (!content) return "";
  if (typeof content === "string") return content;
  return content.map((c) => (c.type === "text" ? (c as TextContent).text : "")).join("");
}

/** The process environment without anything that would change how the nested Claude Code runs or bills. */
function cleanEnv(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      (e): e is [string, string] => e[1] !== undefined && !/^(CLAUDECODE|CLAUDE_CODE_|ANTHROPIC_|OPPER_)/.test(e[0])
    )
  );
}

/** One live SDK session: one tutor answer, over as many model turns as it takes. */
class Session {
  readonly calls = new Map<string, ReturnType<typeof deferred<CallResult>>>();
  private unclaimed: { id: string; name: string }[] = [];
  private claimWaiters: (() => void)[] = [];
  private out: AssistantMessageEventStream | null = null;
  private message!: AssistantMessage;
  /** SDK content block index → this message's content index, and tool-call input as it streams. */
  private blocks = new Map<number, { index: number; json?: string }>();
  private stop: string | null = null;
  private idle: NodeJS.Timeout | undefined;
  private query!: Query;
  closed = false;

  constructor(
    private readonly model: Model<string>,
    /** Called with each tool call's id before pi sees the message, so pi's next request finds this session. */
    private readonly onToolCall: (id: string, s: Session) => void,
    private readonly onClose: (s: Session) => void
  ) {}

  start(systemPrompt: string, tools: Tool[], prompt: string, effort: Effort | undefined, out: AssistantMessageEventStream) {
    const server = createSdkMcpServer({
      name: SERVER,
      alwaysLoad: true,
      tools: tools.map((t) =>
        tool(t.name, t.description, (z.fromJSONSchema(t.parameters as never) as z.ZodObject).shape, async () => {
          const id = await this.claim(t.name);
          return this.calls.get(id)!.promise;
        })
      ),
    });
    this.query = query({
      prompt,
      options: {
        model: this.model.id,
        systemPrompt,
        tools: [],
        mcpServers: { [SERVER]: server },
        allowedTools: tools.map((t) => PREFIX + t.name),
        settingSources: [],
        strictMcpConfig: true,
        persistSession: false,
        includePartialMessages: true,
        thinking: { type: "adaptive", ...(process.env.CLAUDE_AGENT_DEBUG ? { display: "summarized" as const } : {}) },
        ...(effort ? { effort } : {}),
        cwd: mkdtempSync(path.join(os.tmpdir(), "claude-agent-")),
        env: cleanEnv(),
        maxTurns: 20,
      },
    });
    this.begin(out);
    void this.pump();
  }

  /** pi came back with the results of the tools the model called: hand them over and stream the next message. */
  resume(results: Message[], out: AssistantMessageEventStream) {
    clearTimeout(this.idle);
    this.begin(out);
    for (const r of results) {
      if (r.role !== "toolResult") continue;
      this.calls.get(r.toolCallId)?.resolve({ content: [{ type: "text", text: text(r.content) || "(tomt)" }], isError: r.isError });
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.idle);
    this.query?.close();
    this.onClose(this);
  }

  private begin(out: AssistantMessageEventStream) {
    this.out = out;
    this.blocks.clear();
    this.stop = null;
    this.message = {
      role: "assistant",
      content: [],
      api: API,
      provider: PROVIDER,
      model: this.model.id,
      usage: emptyUsage(),
      stopReason: "stop",
      timestamp: Date.now(),
    };
    out.push({ type: "start", partial: this.message });
  }

  /** The tool_use id for an MCP handler call: tool calls are handed out by name, in the order the model made them. */
  private async claim(name: string): Promise<string> {
    for (;;) {
      const at = this.unclaimed.findIndex((u) => u.name === name);
      if (at !== -1) return this.unclaimed.splice(at, 1)[0].id;
      await new Promise<void>((r) => this.claimWaiters.push(r));
    }
  }

  private async pump() {
    try {
      for await (const m of this.query) this.handle(m);
      if (this.out) this.fail("The Claude session ended without an answer.");
    } catch (error) {
      if (!this.closed) this.fail(error instanceof Error ? error.message : String(error));
    } finally {
      this.close();
    }
  }

  private handle(m: SDKMessage) {
    if (m.type === "rate_limit_event") {
      const use = (m as { rate_limit_info?: { unifiedWindows?: { seven_day?: { utilization?: number } } } }).rate_limit_info?.unifiedWindows?.seven_day?.utilization;
      if (typeof use === "number") subscriptionUse.sevenDay = use;
      return;
    }
    if (m.type === "assistant" && m.error && this.out) return this.fail(`Claude: ${m.error}`);
    if (m.type === "result" && m.subtype !== "success" && this.out) return this.fail(`Claude: ${m.subtype}`);
    if (process.env.CLAUDE_AGENT_DEBUG && m.type === "stream_event" && /block_start|message_delta/.test(m.event.type))
      console.error(`[claude-agent] ${m.event.type} ${JSON.stringify("content_block" in m.event ? m.event.content_block.type : "delta" in m.event ? m.event.delta : "")}`);
    if (process.env.CLAUDE_AGENT_DEBUG && m.type === "assistant")
      for (const c of m.message.content) console.error(`[claude-agent] ${c.type}: ${JSON.stringify(c.type === "thinking" ? c.thinking : c.type === "text" ? c.text : c.type === "tool_use" ? c.name : "").slice(0, 900)}`);
    if (m.type !== "stream_event" || m.parent_tool_use_id || !this.out) return;
    const out = this.out;
    const msg = this.message;
    const e = m.event;
    if (e.type === "message_start") {
      const u = e.message.usage;
      msg.usage.input = u.input_tokens;
      msg.usage.cacheRead = u.cache_read_input_tokens ?? 0;
      msg.usage.cacheWrite = u.cache_creation_input_tokens ?? 0;
      msg.usage.output = u.output_tokens;
    } else if (e.type === "content_block_start") {
      const b = e.content_block;
      if (b.type === "text") {
        this.blocks.set(e.index, { index: msg.content.length });
        msg.content.push({ type: "text", text: "" });
        out.push({ type: "text_start", contentIndex: msg.content.length - 1, partial: msg });
      } else if (b.type === "tool_use") {
        this.blocks.set(e.index, { index: msg.content.length, json: "" });
        msg.content.push({ type: "toolCall", id: b.id, name: b.name.replace(PREFIX, ""), arguments: {} });
        this.calls.set(b.id, deferred<CallResult>());
        this.onToolCall(b.id, this);
        out.push({ type: "toolcall_start", contentIndex: msg.content.length - 1, partial: msg });
      }
    } else if (e.type === "content_block_delta") {
      const block = this.blocks.get(e.index);
      if (!block) return;
      if (e.delta.type === "text_delta") {
        (msg.content[block.index] as TextContent).text += e.delta.text;
        out.push({ type: "text_delta", contentIndex: block.index, delta: e.delta.text, partial: msg });
      } else if (e.delta.type === "input_json_delta") {
        block.json += e.delta.partial_json;
        out.push({ type: "toolcall_delta", contentIndex: block.index, delta: e.delta.partial_json, partial: msg });
      }
    } else if (e.type === "content_block_stop") {
      const block = this.blocks.get(e.index);
      if (!block) return;
      const c = msg.content[block.index];
      if (c.type === "text") out.push({ type: "text_end", contentIndex: block.index, content: c.text, partial: msg });
      else if (c.type === "toolCall") {
        c.arguments = block.json ? JSON.parse(block.json) : {};
        out.push({ type: "toolcall_end", contentIndex: block.index, toolCall: c, partial: msg });
        this.unclaimed.push({ id: c.id, name: c.name });
        this.claimWaiters.splice(0).forEach((w) => w());
      }
    } else if (e.type === "message_delta") {
      this.stop = e.delta.stop_reason;
      if (e.usage?.output_tokens != null) msg.usage.output = e.usage.output_tokens;
    } else if (e.type === "message_stop") {
      const u = msg.usage;
      u.totalTokens = u.input + u.output + u.cacheRead + u.cacheWrite;
      u.cost = calculateCost(this.model, u);
      const toolUse = this.stop === "tool_use" && msg.content.some((c) => c.type === "toolCall");
      msg.stopReason = toolUse ? "toolUse" : this.stop === "max_tokens" ? "length" : "stop";
      this.out = null;
      out.push({ type: "done", reason: msg.stopReason as "toolUse" | "length" | "stop", message: msg });
      out.end(msg);
      if (toolUse) this.idle = setTimeout(() => this.close(), IDLE_MS);
    }
  }

  private fail(reason: string, aborted = false) {
    const out = this.out;
    if (!out) return;
    this.out = null;
    const error: AssistantMessage = { ...this.message, stopReason: aborted ? "aborted" : "error", errorMessage: reason };
    out.push({ type: "error", reason: aborted ? "aborted" : "error", error });
    out.end(error);
    this.close();
  }

  abort() {
    this.fail("Request was aborted", true);
    this.close();
  }
}

/** The conversation before the current message, as text: the SDK takes only user messages. */
function promptFrom(messages: Message[]): string {
  const turns = messages.filter((m) => m.role === "user" || m.role === "assistant");
  const last = turns.at(-1);
  const current = last?.role === "user" ? text(last.content) : "";
  const earlier = turns.slice(0, last?.role === "user" ? -1 : undefined);
  if (!earlier.length) return current;
  const history = earlier.map((m) => `${m.role === "user" ? "Eleven" : "Du (veilederen)"}: ${text(m.content)}`).join("\n\n");
  return `<tidligere_i_samtalen>\n${history}\n</tidligere_i_samtalen>\n\n${current}`;
}

export function claudeAgentProvider(): Provider {
  const live = new Map<string, Session>();
  const models = anthropicProvider()
    .getModels()
    .filter((m) => MODELS.includes(m.id))
    .map((m) => ({ ...m, api: API, provider: PROVIDER, baseUrl: "claude-agent-sdk://local" }) as Model<string>);

  const stream = (model: Model<string>, context: TranscriptContext, options?: SimpleStreamOptions) => {
    const out = createAssistantMessageEventStream();
    const messages = context.messages;
    const system = messages.filter((m) => m.role === "system");
    const tail: Message[] = [];
    for (let i = messages.length - 1; i >= 0 && messages[i].role === "toolResult"; i--) tail.unshift(messages[i]);
    const first = tail[0];
    const waiting = first?.role === "toolResult" ? live.get(first.toolCallId) : undefined;
    const session =
      waiting ??
      new Session(
        model,
        (id, s) => live.set(id, s),
        (s) => {
          for (const [id, x] of live) if (x === s) live.delete(id);
        }
      );
    options?.signal?.addEventListener("abort", () => session.abort(), { once: true });
    if (waiting) {
      session.resume(tail, out);
    } else {
      const tools = system.flatMap((m) => (m.role === "system" ? (m.toolsAdded ?? []) : []));
      const prompt = system.map((m) => (m.role === "system" ? getSystemMessageText(m) : "")).join("\n\n");
      const level = options?.reasoning;
      const effort: Effort | undefined = !model.reasoning || !level ? undefined : level === "minimal" ? "low" : (level as Effort);
      session.start(prompt, tools, promptFrom(messages), effort, out);
    }
    return out;
  };

  return createProvider({
    id: PROVIDER,
    name: "Claude (Agent SDK, local login)",
    auth: { apiKey: { name: "Claude Code login", resolve: async () => ({ auth: {} }) } },
    models,
    api: { stream, streamSimple: stream },
  });
}
