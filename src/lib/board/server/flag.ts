/**
 * The board v2 is behind TAVLE_V2=1. Unset (or anything else), the tutor runs exactly as before: the same tools, the
 * same prompts, no extension.
 */
import type { Tool } from "@earendil-works/pi-ai";

export const boardV2Enabled = (env: Readonly<Record<string, string | undefined>> = process.env) => env.TAVLE_V2 === "1";

/** Tools the board v2 replaces: the old board, graphs in the chat and pointing on the page are steps on the board now. */
export const REPLACED_TOOLS: ReadonlySet<string> = new Set(["tavle", "vis_graf", "pek"]);

/** The tutor's tools for this answer: unchanged (the same array) without the board v2. */
export function tutorTools(tools: Tool[], enabled: boolean): Tool[] {
  return enabled ? tools.filter((t) => !REPLACED_TOOLS.has(t.name)) : tools;
}
