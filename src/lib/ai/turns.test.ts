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

  it("aborts an answer that takes longer than its deadline, and says it was the deadline", async () => {
    const turn = startTurn(randomUUID(), { timeoutMs: 50 });
    expect(await aborted(turn.signal, 2_000)).toBe(true);
    expect(turn.timedOut()).toBe(true);
    turn.end();
  });

  it("stops the clock when the answer ends, and does not call a student's stop a timeout", async () => {
    const finished = startTurn(randomUUID(), { timeoutMs: 100 });
    finished.end();
    const conversation = randomUUID();
    const stopped = startTurn(conversation, { timeoutMs: 100 });
    await stopTurn(conversation);
    await new Promise((r) => setTimeout(r, 300));
    expect(finished.signal.aborted).toBe(false);
    expect(stopped.signal.aborted).toBe(true);
    expect(stopped.timedOut()).toBe(false);
    stopped.end();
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
