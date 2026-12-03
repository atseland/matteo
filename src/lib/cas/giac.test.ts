import { existsSync } from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { casEval, getGiac, giacPath, unbalanced } from "./giac";

describe("unbalanced", () => {
  it("accepts balanced input and strings with brackets", () => {
    expect(unbalanced("solve([x+y=3,x-y=1],[x,y])")).toBeNull();
    expect(unbalanced('print("(")')).toBeNull();
  });

  it("reports missing and unmatched brackets", () => {
    expect(unbalanced("diff(x^3,x")).toMatch(/Missing closing/);
    expect(unbalanced("1+2)")).toMatch(/Unmatched/);
    expect(unbalanced("[1,2)")).toMatch(/Unmatched/);
  });
});

// Needs Giac (scripts/fetch-giac.sh). Starting it takes a couple of seconds.
describe.skipIf(!existsSync(giacPath()))("Giac", () => {
  // The first call loads the WebAssembly engine, which can take seconds on a CI runner; keep it out of the tests.
  beforeAll(() => casEval("1+1"), 60_000);
  afterAll(() => getGiac().close());

  it("solves, differentiates and finds limits exactly", async () => {
    expect(await casEval("solve(x^2-5x+6=0,x)")).toMatchObject({ ok: true, output: "[2,3]" });
    expect(await casEval("diff(ln(x)^2,x)")).toMatchObject({ ok: true, output: "2/x*ln(x)" });
    expect(await casEval("limit((x^2-4)/(x-2),x,2)")).toMatchObject({ ok: true, output: "4" });
    expect(await casEval("solve(100^x-3*10^x=4,x)")).toMatchObject({ ok: true });
  }, 60_000);

  it("reports syntax errors instead of guessing", async () => {
    expect(await casEval("1+")).toMatchObject({ ok: false, error: "giac" });
    expect(await casEval("x:=")).toMatchObject({ ok: false, error: "giac" });
    expect(await casEval("diff(x^3,x")).toMatchObject({ ok: false, error: "input" });
    expect(await casEval("")).toMatchObject({ ok: false, error: "input" });
  }, 60_000);

  it("keeps calls independent", async () => {
    await casEval("a:=5");
    expect(await casEval("a+1")).toMatchObject({ ok: true, output: "a+1" });
  }, 60_000);

  it("counts starting Giac against the deadline, and the start carries on for the next call", async () => {
    await getGiac().close();
    const impatient = await casEval("1+1", 50);
    expect(impatient).toMatchObject({ ok: false, error: "timeout" });
    expect(await casEval("5+5", 30_000)).toMatchObject({ ok: true, output: "10" });
  }, 60_000);

  describe("the queue", () => {
    const LOOP = "x:=0;while(true){x:=x+1;}";
    afterEach(() => {
      delete process.env.CAS_MAX_QUEUE;
    });

    it("turns a call away at once when the queue is full, and serves the waiting ones", async () => {
      process.env.CAS_MAX_QUEUE = "2";
      const running = casEval(LOOP, 1500);
      const waiting = casEval("1+1", 30_000);
      const started = performance.now();
      expect(await casEval("2+2")).toMatchObject({ ok: false, error: "busy" });
      expect(performance.now() - started).toBeLessThan(500);
      expect(await running).toMatchObject({ ok: false, error: "timeout" });
      expect(await waiting).toMatchObject({ ok: true, output: "2" });
      // The places are free again.
      expect(await casEval("3+3")).toMatchObject({ ok: true, output: "6" });
    }, 60_000);

    it("takes a waiting call out of the queue when it is aborted, and runs none that is aborted already", async () => {
      const running = casEval(LOOP, 1500);
      const stopped = new AbortController();
      const waiting = casEval("1+1", 30_000, stopped.signal);
      const started = performance.now();
      stopped.abort();
      expect(await waiting).toMatchObject({ ok: false, error: "aborted" });
      expect(performance.now() - started).toBeLessThan(500);
      expect(await casEval("2+2", 30_000, stopped.signal)).toMatchObject({ ok: false, error: "aborted" });
      expect(await running).toMatchObject({ ok: false, error: "timeout" });
      // Its place is free, and the engine still works.
      expect(await casEval("3+3")).toMatchObject({ ok: true, output: "6" });
    }, 60_000);

    it("counts the time in the queue against the deadline, and does not run a call that waited too long", async () => {
      const running = casEval(LOOP, 2500);
      const started = performance.now();
      // Would take no time to run, but the loop in front holds the CAS for 2.5 s.
      const impatient = await casEval("1+1", 400);
      expect(impatient).toMatchObject({ ok: false, error: "timeout" });
      expect(impatient.ok ? "" : impatient.message).toMatch(/queue.*Nothing was run/);
      expect(performance.now() - started).toBeLessThan(2000);
      expect(await running).toMatchObject({ ok: false, error: "timeout" });
      expect(await casEval("4+4")).toMatchObject({ ok: true, output: "8" });
    }, 60_000);

    it("gives a call that waited only what is left of its deadline to run", async () => {
      const running = casEval(LOOP, 1000);
      // Waits about a second, then has the rest of its 2.5 s (less the restart of Giac) for a loop of its own.
      const second = await casEval(LOOP, 2500);
      expect(second).toMatchObject({ ok: false, error: "timeout" });
      expect(second.ms).toBeLessThan(3500);
      await running;
    }, 60_000);
  });

  it("stops a computation that runs too long and recovers", async () => {
    const slow = await casEval("x:=0;while(true){x:=x+1;}", 1500);
    expect(slow).toMatchObject({ ok: false, error: "timeout" });
    expect(await casEval("factor(x^3-x)")).toMatchObject({ ok: true, output: "x*(x-1)*(x+1)" });
  }, 60_000);
});
