import { existsSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { getGiac, giacPath } from "@/lib/cas/giac";
import { parseStep } from "../lang";
import { executeStep } from "./executor";
import { giacCas } from "./giac";
import { emptyBoard, emptySecrets, type BoardSecrets, type BoardState } from "./state";

/** Roles a step binds, through the executor with real Giac. */
describe.skipIf(!existsSync(giacPath()))("binding roles in a step (real Giac)", () => {
  afterAll(() => getGiac().close());
  const cas = giacCas();
  const work = { type: "elevarbeid", id: "e", linjer: ["f(x)=e^(3*x^2)", "f'(x)=e^(3*x^2)"] };

  async function step(gjør: unknown[], state: BoardState = emptyBoard(), secrets: BoardSecrets = emptySecrets()) {
    const parsed = parseStep({ si: "Se her.", gjør });
    if (!parsed.ok) throw new Error(parsed.message);
    return executeStep(state, secrets, parsed.step, cas, { earlier: [], n: 1 });
  }

  it("refuses two role names for one expression, in one action or across steps (smoke 3)", async () => {
    const both = await step([work, { type: "roller", sett: { indre: "3*x^2", u: "x^2*3" } }]);
    expect(both).toMatchObject({ ok: false, code: "handling" });
    if (!both.ok) expect(both.message).toContain("har alt rollen indre");

    const first = await step([work, { type: "roller", sett: { indre: "3*x^2" } }]);
    if (!first.ok) throw new Error(first.message);
    const again = await step([{ type: "roller", sett: { u: "3*x^2" } }], first.state, first.secrets);
    expect(again).toMatchObject({ ok: false, code: "handling" });
    if (!again.ok) expect(again.message).toContain("har alt rollen indre");
    // Rebinding an old name to what another old role is: refused too.
    const two = await step([work, { type: "roller", sett: { indre: "3*x^2", u: "x^2" } }]);
    if (!two.ok) throw new Error(two.message);
    const swapped = await step([{ type: "roller", sett: { indre: "x^2" } }], two.state, two.secrets);
    expect(swapped).toMatchObject({ ok: false, code: "handling" });
    if (!swapped.ok) expect(swapped.message).toContain("har alt rollen u");
  }, 30_000);

  it("still lets a name be bound again, and a derivative equal another role (v′ = v for eˣ)", async () => {
    const first = await step([work, { type: "roller", sett: { indre: "3*x^2" } }]);
    if (!first.ok) throw new Error(first.message);
    const rebound = await step([{ type: "roller", sett: { indre: "x^2*3" } }], first.state, first.secrets);
    expect(rebound.ok, rebound.ok ? "" : rebound.message).toBe(true);
    const product = await step([
      { type: "elevarbeid", id: "p", linjer: ["f(x)=x^2*e^x"] },
      { type: "roller", sett: { u: "x^2", v: "e^x", "u'": "2*x", "v'": "e^x" } },
    ]);
    expect(product.ok, product.ok ? "" : product.message).toBe(true);
  }, 30_000);
});

/** A gap in the student's work that code could never grade. */
describe.skipIf(!existsSync(giacPath()))("a gap in the student's work (real Giac)", () => {
  afterAll(() => getGiac().close());
  const cas = giacCas();

  it("needs a fasit, so an answer can be graded at all (smoke 3)", async () => {
    const work = { type: "elevarbeid", id: "e", linjer: ["f(x)=e^(3*x^2)", "f'(x)=e^(3*x^2)"] };
    const run = (gap: Record<string, unknown>) => {
      const parsed = parseStep({ si: "Skriv svaret.", gjør: [work, { type: "luke", id: "l", i: "e", uttrykk: "f'(x)=□", svar: true, ...gap }] });
      if (!parsed.ok) throw new Error(parsed.message);
      return executeStep(emptyBoard(), emptySecrets(), parsed.step, cas, { earlier: [], n: 1 });
    };
    const bare = await run({});
    expect(bare).toMatchObject({ ok: false, code: "handling" });
    if (!bare.ok) expect(bare.message).toContain("fasit");
    const given = await run({ fasit: "6*x*e^(3*x^2)" });
    expect(given.ok, given.ok ? "" : given.message).toBe(true);
  }, 30_000);
});
