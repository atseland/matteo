import type { Tool } from "@earendil-works/pi-ai";
import { describe, expect, it, vi } from "vitest";
import { TUTOR_TOOLS } from "@/lib/ai/tools";
import { boardV2Enabled, onlyActiveTools, tutorTools } from "./flag";

describe("TAVLE_V2", () => {
  it("is on only when set to 1", () => {
    expect(boardV2Enabled({})).toBe(false);
    expect(boardV2Enabled({ TAVLE_V2: "0" })).toBe(false);
    expect(boardV2Enabled({ TAVLE_V2: "true" })).toBe(false);
    expect(boardV2Enabled({ TAVLE_V2: "1" })).toBe(true);
  });

  it("leaves the tutor's tools as they are when off, and takes away the old board tools and the CAS tool when on", () => {
    expect(tutorTools(TUTOR_TOOLS, false)).toBe(TUTOR_TOOLS);
    const names = (tools: Tool[]) => tools.map((t) => t.name);
    expect(names(TUTOR_TOOLS)).toEqual(expect.arrayContaining(["tavle", "vis_graf", "pek", "cas"]));
    expect(names(tutorTools(TUTOR_TOOLS, true))).not.toEqual(expect.arrayContaining(["tavle"]));
    expect(names(tutorTools(TUTOR_TOOLS, true))).toEqual(names(TUTOR_TOOLS).filter((n) => !["tavle", "vis_graf", "pek", "cas"].includes(n)));
  });

  it("runs only the tools the model was offered", async () => {
    const run = vi.fn(async () => ({ role: "toolResult" as const, toolCallId: "1", toolName: "cas", content: [], isError: false, timestamp: 0 }));
    const guarded = onlyActiveTools(tutorTools(TUTOR_TOOLS, true), run);
    const refused = await guarded({ type: "toolCall", id: "1", name: "vis_graf", arguments: {} }, 0);
    expect(refused).toMatchObject({ isError: true, toolName: "vis_graf" });
    expect(run).not.toHaveBeenCalled();
    expect(await guarded({ type: "toolCall", id: "3", name: "cas", arguments: {} }, 0)).toMatchObject({ isError: true });
    expect(run).not.toHaveBeenCalled();
    await guarded({ type: "toolCall", id: "2", name: "fagstoff", arguments: {} }, 0);
    expect(run).toHaveBeenCalledOnce();
  });
});
