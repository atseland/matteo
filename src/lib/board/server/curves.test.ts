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

  it("reads a curve that calls an earlier one (gg = ff(x) + 1) in later steps and in the window", async () => {
    const step = parseStep(
      JSON.parse(
        `{"si":"To grafer.","gjør":[{"type":"graf","x":[-2,2]},{"type":"funksjon","id":"ff","uttrykk":"x^2"},{"type":"funksjon","id":"gg","uttrykk":"ff(x)+10"},{"type":"punkt","id":"P","x":1,"på":"gg"}]}`
      )
    );
    if (!step.ok) throw new Error(step.message);
    const out = await executeStep(emptyBoard(), emptySecrets(), step.step, cas, { earlier: [], n: 1 });
    if (!out.ok) throw new Error(out.message);
    const field = out.view.fields[0];
    if (field.kind !== "graf") throw new Error(field.kind);
    expect(field.objects.find((o) => o.id === "P")).toMatchObject({ x: 1, y: 11 });
    // The window holds gg, which lies above ff by 10.
    expect(field.y[1]).toBeGreaterThan(12);
    // The browser reads it the same way: the earlier curve, and only that.
    expect(curveFunctions(field.objects, {}).gg(1)).toBe(11);
  });
});
