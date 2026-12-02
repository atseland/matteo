import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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

  it("stops a computation that runs too long and recovers", async () => {
    const slow = await casEval("x:=0;while(true){x:=x+1;}", 1500);
    expect(slow).toMatchObject({ ok: false, error: "timeout" });
    expect(await casEval("factor(x^3-x)")).toMatchObject({ ok: true, output: "x*(x-1)*(x+1)" });
  }, 60_000);
});
