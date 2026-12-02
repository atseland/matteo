import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { query } from "@/lib/db";
import { hasDatabase } from "@/test/db";
import { startTurn, stopTurn } from "./turns";

const aborted = (signal: AbortSignal, ms = 5_000) =>
  new Promise<boolean>((resolve) => {
    if (signal.aborted) return resolve(true);
    const timer = setTimeout(() => resolve(false), ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve(true);
    });
  });

describe.skipIf(!hasDatabase)("tutor turns (Postgres NOTIFY)", () => {
  it("stops only the answer in the conversation that was stopped", async () => {
    const a = startTurn(randomUUID());
    const conversation = randomUUID();
    const b = startTurn(conversation);
    await stopTurn(conversation);
    expect(b.signal.aborted).toBe(true);
    expect(a.signal.aborted).toBe(false);
    a.end();
    b.end();
  });

  it("stops an answer when the stop is sent from another instance", async () => {
    const conversation = randomUUID();
    const turn = startTurn(conversation);
    // Give the listener time to connect, then notify as another server instance would.
    await new Promise((r) => setTimeout(r, 500));
    await query("SELECT pg_notify('tutor_stop', $1)", [conversation]);
    expect(await aborted(turn.signal)).toBe(true);
    turn.end();
  });
});
