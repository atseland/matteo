import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { giacPath } from "@/lib/cas/giac";
import type { CasText } from "../cas";
import { casBudget, codeStepCas, OVER_BUDGET } from "./budget";

describe("the CAS of an answer's code step (a gap's answer, an approved reading)", () => {
  it("answers over the budget at once, without Giac", async () => {
    const budget = casBudget(1);
    budget.take(1);
    const cas = codeStepCas(budget, performance.now() + 1000.5);
    expect(await cas("1+1" as CasText)).toEqual({ ok: false, message: OVER_BUDGET });
  });

  it.skipIf(!existsSync(giacPath()))("takes from the budget and works to a deadline that isn't a whole millisecond", async () => {
    const budget = casBudget(5);
    const cas = codeStepCas(budget, performance.now() + 20_000.37);
    expect(await cas("1+1" as CasText)).toEqual({ ok: true, output: "2" });
    expect(budget.used()).toBe(1);
  });

  it.skipIf(!existsSync(giacPath()))("stops once the answer's deadline has passed", async () => {
    const cas = codeStepCas(casBudget(5), performance.now() - 10);
    await new Promise((r) => setTimeout(r, 20));
    expect((await cas("1+1" as CasText)).ok).toBe(false);
  });
});
