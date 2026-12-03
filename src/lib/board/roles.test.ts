import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { casEval, getGiac, giacPath } from "@/lib/cas/giac";
import { ROLE_SLOT } from "@/lib/math/katex";
import { parseExpr } from "./expr";
import { ROLE_SLOTS, completeRoles, parseRoles, rolesFor, slotForMath, type Role } from "./roles";
import { bounded, giac } from "./cas";
import { giacCas } from "./server/giac";
import { addressLine } from "./terms";

const node = (s: string, names: string[] = []) => {
  const p = parseExpr(s, { names: new Set(names) });
  if (!p.ok) throw new Error(p.message);
  return p.node;
};

describe("roles", () => {
  it("get slots 1–4 in the order their families arrive; a derivative shares its family's", () => {
    const { roles, problems } = parseRoles({ u: "x^2", v: "e^x", "u′": "2*x" });
    expect(problems).toEqual([]);
    expect(roles.map((r) => [r.name, r.family, r.slot, r.derived])).toEqual([
      ["u", "u", 1, false],
      ["v", "v", 2, false],
      ["u'", "u", 1, true],
    ]);
  });

  it("refuse a fifth family, bad names and unreadable expressions", () => {
    const { roles, problems } = parseRoles({ a: "x", b: "x^2", c: "x^3", d: "x^4", g: "x^5", "x": "2", "u v": "x", w: "2*x+" });
    expect(roles).toHaveLength(4);
    expect(problems.join(" | ")).toMatch(/høyst 4 roller.*«x» kan ikke være et rollenavn.*«u v» er ikke lov.*rollen w/);
  });

  it("colour by expression; an expression two families share gets no colour", () => {
    const { roles } = parseRoles({ u: "x^2", v: "e^x", "v'": "e^x", w: "x^2" });
    expect(rolesFor(node("e^x"), roles)).toEqual({ names: ["v", "v'"], slot: "2" });
    expect(rolesFor(node("x^2"), roles)).toEqual({ names: ["u", "w"] });
    expect(rolesFor(node("x"), roles)).toEqual({ names: [] });
  });

  it("colour role names used as letters and as functions, and a wildcard as the inner role", () => {
    const { roles } = parseRoles({ ytre: "e^u", indre: "3*x^2", "indre'": "6*x" });
    const names = ["ytre", "indre"];
    expect(rolesFor(node("e^(3*x^2)"), roles).slot).toBe("1");
    expect(rolesFor(node("3*x^2"), roles).slot).toBe("2");
    expect(rolesFor(node("ytre(indre(x))", names), roles).slot).toBe("1");
    expect(rolesFor(node("ytre'(indre(x))", names), roles).slot).toBe("1d");
    expect(rolesFor(node("indre'(x)", names), roles).slot).toBe("2d");
    // In the rule (e^u)' = e^u·u', u is the inner function.
    const rule = addressLine("r.1", "(e^u)'=e^u*u'", { roles });
    expect(rule.ok && rule.line.terms.find((t) => t.giac === "u'")?.slot).toBe("2d");
    expect(rule.ok && rule.line.terms.find((t) => t.path === "r.1.h.f1")?.slot).toBe("1");
  });

  it("colour a piece of chat maths by name or expression", () => {
    const { roles } = parseRoles({ u: "x^2", v: "e^x", "u'": "2*x" });
    expect(slotForMath("u'", roles)).toBe("1d");
    expect(slotForMath("2\\cdot x", roles)).toBe("1d");
    expect(slotForMath("x^{2}", roles)).toBe("1");
    expect(slotForMath("\\frac{1}{2}", roles)).toBeNull();
  });

  it("every slot is one the board's KaTeX trusts, and nothing else is", () => {
    for (const s of ROLE_SLOTS) expect(ROLE_SLOT.test(s), s).toBe(true);
    for (const s of ["5", "1dd", "red", "fokus2", ""]) expect(ROLE_SLOT.test(s), s).toBe(false);
  });
});

describe("completeRoles with a stand-in CAS", () => {
  it("drops a derivative CAS says is wrong", async () => {
    const answers: Record<string, string> = { "simplify(diff((x^2),x))": "2*x", "simplify((2*x)-(x))": "x" };
    const cas = async (e: string) => (answers[e] ? { ok: true as const, output: answers[e] } : { ok: false as const, message: e });
    const { roles, problems } = await completeRoles(parseRoles({ u: "x^2", "u'": "x" }).roles, cas);
    expect(problems).toEqual(["u' er 2*x, ikke x"]);
    // The wrong one is replaced by the right one, added by code.
    expect(roles.find((r) => r.name === "u'")).toMatchObject({ expr: "2*x", added: true });
  });
});

describe.skipIf(!existsSync(giacPath()))("completeRoles with Giac", () => {
  beforeAll(() => casEval("1+1"), 60_000);
  afterAll(() => getGiac().close());

  it("adds the derivative roles the tutor left out, and leaves wildcard families alone", async () => {
    const cas = giacCas();
    const e1 = await completeRoles(parseRoles({ u: "x^2", v: "e^x" }).roles, cas);
    const byName = Object.fromEntries(e1.roles.map((r: Role) => [r.name, r]));
    expect(byName["u'"]).toMatchObject({ expr: "2*x", added: true, slot: 1, derived: true });
    expect(byName["v'"].added).toBe(true);
    const e2 = await completeRoles(parseRoles({ ytre: "e^u", indre: "3*x^2" }).roles, cas);
    expect(e2.roles.map((r) => r.name)).toEqual(["ytre", "indre", "indre'"]);
    expect(e2.roles[2].expr).toBe("6*x");
    // u = 3x gives u′ = 3, which would colour every 3 on the board.
    const c = await completeRoles(parseRoles({ u: "3*x" }).roles, cas);
    expect(c.roles.map((r) => r.name)).toEqual(["u"]);
  }, 30_000);
});

describe("5: the CAS boundary", () => {
  it("never sends a role name as a Giac command", async () => {
    const sent: string[] = [];
    const cas = async (e: string) => {
      sent.push(e);
      return { ok: true as const, output: "0" };
    };
    const { roles } = parseRoles({ factor: "x^2-1", "factor'": "factor(x^2-1)" });
    await completeRoles(roles, cas);
    expect(sent.join(" ")).not.toMatch(/factor\(/);
  });
});

describe("6: bounded", () => {
  it("keeps at most `max` calls in flight and runs them all", async () => {
    let running = 0;
    let peak = 0;
    const slow = async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return { ok: true as const, output: "0" };
    };
    const cas = bounded(slow, 2);
    const results = await Promise.all(Array.from({ length: 10 }, () => cas(giac`1`)));
    expect(results).toHaveLength(10);
    expect(peak).toBe(2);
  });
});
