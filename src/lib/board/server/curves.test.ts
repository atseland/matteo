import { describe, expect, it } from "vitest";
import { curveFunctions, drawable, sampleCurve } from "../curves";
import { parseStep } from "../lang";
import { executeStep } from "./executor";
import { giacCas } from "./giac";
import { emptyBoard, emptySecrets } from "./state";

const cas = giacCas();

async function graph(uttrykk: string) {
  const step = parseStep(JSON.parse(`{"si":"En graf.","gjør":[{"type":"graf","x":[-2,2]},{"type":"funksjon","id":"f","uttrykk":${JSON.stringify(uttrykk)}}]}`));
  if (!step.ok) throw new Error(step.message);
  return executeStep(emptyBoard(), emptySecrets(), step.step, cas, { earlier: [], n: 1 });
}

describe("curves the browser draws", () => {
  it("turns away a curve the board can't sample, before it is shown", async () => {
    const out = await graph("diff(x^2,x)");
    expect(out.ok).toBe(false);
    expect(!out.ok && out.message).toMatch(/kan ikke tegnes/);
  });

  it("takes one it can, and the browser samples it the same way", async () => {
    const out = await graph("x^2*e^x");
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const field = out.view.fields[0];
    if (field.kind !== "graf") throw new Error(field.kind);
    const f = curveFunctions(field.objects, {}).f;
    expect(f(1)).toBeCloseTo(Math.E);
    expect(drawable(f, field.x)).toBe(true);
  });

  it("takes a narrow curve the browser draws: the check samples as the drawing does", async () => {
    const out = await graph("sqrt(0.0016-x^2)");
    expect(out.ok).toBe(true);
    const f = curveFunctions([{ kind: "kurve", id: "f", giac: "sqrt(0.0016-x^2)", label: "f" }], {}).f;
    const drawn = sampleCurve(f, [-2, 2]).filter((p) => p !== null);
    expect(drawn.length).toBeGreaterThanOrEqual(2);
    expect(drawable(f, [-2, 2])).toBe(true);
  });
});
