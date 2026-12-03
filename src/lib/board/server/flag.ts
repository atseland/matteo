/**
 * The board v2 is behind TAVLE_V2=1. Unset (or anything else), the tutor runs exactly as before: the same tools, the
 * same prompts, no extension.
 */
import type { Tool, ToolCall, ToolResultMessage } from "@earendil-works/pi-ai";

export const boardV2Enabled = (env: Readonly<Record<string, string | undefined>> = process.env) => env.TAVLE_V2 === "1";

/**
 * Tools the board v2 replaces: the old board, graphs in the chat and pointing on the page are steps on the board now,
 * and the CAS tool is the board's own CAS (code computes every number and checks every step). A tool call costs a
 * whole model round before the first step: in the eval (evals/tutor-tavle.yaml) 7 of 9 answers called `cas` first.
 */
export const REPLACED_TOOLS: ReadonlySet<string> = new Set(["tavle", "vis_graf", "pek", "cas"]);

/** The tutor's tools for this answer: unchanged (the same array) without the board v2. */
export function tutorTools(tools: Tool[], enabled: boolean): Tool[] {
  return enabled ? tools.filter((t) => !REPLACED_TOOLS.has(t.name)) : tools;
}

type RunTool = (call: ToolCall, casCallsSoFar: number) => Promise<ToolResultMessage>;

/**
 * Runs only the tools the model was offered: a call to any other (an old board tool the model remembers from the
 * history) is answered as unknown before anything runs, so it can't draw, or spend CAS calls outside the answer's
 * budget.
 */
export function onlyActiveTools(tools: readonly Tool[], run: RunTool): RunTool {
  const names = new Set(tools.map((t) => t.name));
  return async (call, casCallsSoFar) => {
    if (names.has(call.name)) return run(call, casCallsSoFar);
    return {
      role: "toolResult",
      toolCallId: call.id,
      toolName: call.name,
      content: [{ type: "text", text: `Unknown tool "${call.name}".` }],
      isError: true,
      timestamp: Date.now(),
    };
  };
}
