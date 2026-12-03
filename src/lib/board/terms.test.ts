import { describe, expect, it } from "vitest";
import { casToLatex } from "@/lib/math/cas-latex";
import { bookFractions, boardMathOptions, renderMath } from "@/lib/math/katex";
import { parseRoles } from "./roles";
import { addressLine, findDel, plainLatex, type AddressedLine, type AddressOptions } from "./terms";

const E1 = parseRoles({ u: "x^2", v: "e^x", "u'": "2*x", "v'": "e^x" }).roles;

const line = (id: string, source: string, options: AddressOptions = {}): AddressedLine => {
  const r = addressLine(id, source, options);
  if (!r.ok) throw new Error(r.message);
  return r.line;
};
const byPath = (l: AddressedLine) => Object.fromEntries(l.terms.map((t) => [t.path, t]));

describe("paths", () => {
  it("give every meaningful node a path, and 2x in 2x·eˣ a run with its own", () => {
    const l = line("e.2", "f'(x)=2*x*e^x", { roles: E1 });
    const t = byPath(l);
    expect(Object.keys(t)).toEqual(["e.2", "e.2.v", "e.2.v.a1", "e.2.h", "e.2.h.f1-2", "e.2.h.f1", "e.2.h.f2", "e.2.h.f3", "e.2.h.f3.e"]);
    expect(t["e.2.h.f1-2"]).toMatchObject({ giac: "2*x", slot: "1d", roles: ["u'"], parent: "e.2.h", children: ["e.2.h.f1", "e.2.h.f2"] });
    // eˣ is both v and v′: one family, v's colour without the derivative's mark.
    expect(t["e.2.h.f3"]).toMatchObject({ giac: "e^x", slot: "2" });
    expect(t["e.2"].parent).toBeNull();
  });

  it("stay the same when a mark adds a run", () => {
    const plain = line("r.2", "y=a+u'*v+u*v'-b");
    const marked = line("r.2", "y=a+u'*v+u*v'-b", { dels: ["u'*v+u*v'"] });
    const before = new Map(plain.terms.map((t) => [t.path, t.giac]));
    for (const t of marked.terms) if (before.has(t.path)) expect(t.giac).toBe(before.get(t.path));
    expect(byPath(marked)["r.2.h.t2-3"]).toMatchObject({ giac: "u'*v+u*v'", children: ["r.2.h.t2", "r.2.h.t3"] });
    expect(byPath(marked)["r.2.h.t4"].giac).toBe("b");
  });

  it("8: never move, also when a run starts with a minus term", () => {
    const plain = line("a.1", "a-b+c");
    const marked = line("a.1", "a-b+c", { dels: ["-b+c"] });
    const after = new Map(marked.terms.map((t) => [t.path, t.giac]));
    for (const t of plain.terms) expect(after.get(t.path), t.path).toBe(t.giac);
    expect(after.get("a.1.t2-3")).toBe("-b+c");
    expect(plainLatex(marked.latex)).toBe(casToLatex("a-b+c"));
  });

  it("9: keep every addressable child when a run's own path is too long", () => {
    // y = f(f(…f(−(a+b+c+d))…)) with the terms at exactly 64 characters, the run «b+c» at 66.
    const source = `y=${"f(".repeat(18)}-(a+b+c+d)${")".repeat(18)}`;
    const plain = line("a.1", source);
    const marked = line("a.1", source, { dels: ["b+c"] });
    const deep = plain.terms.filter((t) => t.path.length === 64).map((t) => t.path);
    expect(deep.length).toBeGreaterThan(0);
    for (const p of deep) expect(marked.terms.some((t) => t.path === p), p).toBe(true);
  });

  it("hang a node the printer folds into its own notation on the nearest ancestor", () => {
    const l = line("a.1", "y=sin(x)^2");
    expect(byPath(l)["a.1.h.b"]).toBeUndefined();
    expect(byPath(l)["a.1.h.b.a1"].parent).toBe("a.1.h");
  });
});

describe("printAddressed", () => {
  const sources = ["f(x)=x^2*e^x", "f'(x)=(x^2-4)/(x-2)", "(u*v)'=u'*v+u*v'", "g(x)=e^(3*x^2)*sqrt(x+1)", "y=a-b+c-d", "f'(x)=2*x*e^x+x^2*e^x"];

  it("prints the same maths as the plain printer once the wrappers are off, runs included", () => {
    for (const src of sources) {
      const l = line("a.1", src, { roles: E1, dels: ["-b+c", "x*e^x"] });
      const [lhs, rhs] = src.split("=");
      // casToLatex refuses (u*v)' (only the board reads a prime after brackets).
      if (casToLatex(lhs) !== null) expect(plainLatex(l.align.lhs!)).toBe(casToLatex(lhs));
      expect(plainLatex(l.align.rest)).toBe(`= ${casToLatex(rhs)}`);
    }
  });

  it("sizes fractions as a book inside the wrappers: display size, small in an exponent", () => {
    const l = line("a.1", "f(x)=(x+1)/(x-1)+e^(x/2)");
    const book = bookFractions(l.latex);
    expect(book).toMatch(/\\dfrac\{\\htmlData\{t=a\.1\.h\.t1\.n\}/);
    expect(book).toMatch(/e\^\{\\htmlData\{t=a\.1\.h\.t2\.e\}\{\\frac/);
  });

  it("7: prints a one-sided limit with its direction", () => {
    const l = line("a.1", "y=limit(1/x,x,0,1)");
    expect(plainLatex(l.latex)).toBe(`y = ${casToLatex("limit(1/x,x,0,1)")}`);
  });

  it("aligns a continuation on its sign and boxes a gap in the gap's slot", () => {
    const c = line("r.4", "= 2*x*e^x");
    expect(c.align.lhs).toBeNull();
    expect(c.align.rest).toMatch(/^= /);
    const g = line("e.3", "f'(x)=2*x*e^x+□", { roles: E1, gap: true });
    expect(g.latex).toContain("\\htmlData{t=e.3.h.t2,r=luke}{\\boxed");
    expect(byPath(g)["e.3.h.t2"]).toMatchObject({ gap: true, speech: "luke" });
  });

  it("renders with KaTeX trusting only the board's own data", () => {
    const html = renderMath(line("e.2", "f'(x)=2*x*e^x", { roles: E1 }).latex, boardMathOptions());
    expect(html).toContain('data-t="e.2.h.f1-2"');
    expect(html).toContain('data-r="1d"');
    expect(html).not.toContain("#cc0000");
  });
});

describe("trust", () => {
  const render = (latex: string) => renderMath(latex, boardMathOptions());
  it("lets through only data-t paths and known role slots, and draws the rest in the text colour", () => {
    expect(render("\\htmlData{t=e.2.h,r=1d}{x}")).toContain('data-t="e.2.h"');
    expect(render("\\htmlData{t=e.2.h,r=evil}{x}")).not.toContain("data-r");
    expect(render("\\htmlData{onclick=alert(1)}{x}")).not.toContain("data-onclick");
    expect(render("\\htmlData{t=E.2}{x}")).not.toContain("data-t");
    expect(render("\\htmlClass{x}{y}")).not.toContain('class="enclosing x"');
    expect(render("\\htmlClass{x}{y}")).not.toContain("#cc0000");
    // The default options still trust nothing.
    expect(renderMath("\\htmlData{t=e.2}{x}")).not.toContain("data-t");
  });

  it("plainLatex takes off only the board's wrappers", () => {
    expect(plainLatex("\\htmlData{t=a.1,r=2}{x}+\\frac{1}{2}")).toBe("x+\\frac{1}{2}");
    expect(plainLatex("\\htmlData{onclick=x}{y}")).toBe("\\htmlData{onclick=x}{y}");
  });
});

describe("del", () => {
  it("finds a quoted term as a subtree, or lists the candidates", () => {
    const l = line("r.1", "(u*v)'=u'*v+u*v'", { roles: E1 });
    expect(findDel(l, "u'*v")).toMatchObject({ ok: true, path: "r.1.h.t1" });
    const miss = findDel(l, "v*u'");
    expect(miss.ok).toBe(false);
    if (!miss.ok) {
      expect(miss.message).toMatch(/^«v\*u'» står ikke i r\.1\. Deluttrykkene er: /);
      expect(miss.candidates).toContain("u'*v");
    }
  });

  it("makes a run for a stretch of a product or a sum, and hands back the re-addressed line", () => {
    const l = line("e.2", "f'(x)=2*x*e^x");
    const hit = findDel(l, "x*e^x");
    expect(hit).toMatchObject({ ok: true, path: "e.2.h.f2-3" });
    if (hit.ok) expect(hit.line.options.dels).toEqual(["x*e^x"]);
    expect(findDel(line("a.1", "y=a-b+c-d"), "-b+c")).toMatchObject({ ok: true, path: "a.1.h.t2-3" });
    expect(findDel(line("a.1", "y=a-b+c-d"), "b+c").ok).toBe(false);
  });

  it("explains a del it can't read", () => {
    const miss = findDel(line("e.1", "f(x)=x^2"), "2x+");
    expect(miss.ok).toBe(false);
    if (!miss.ok) expect(miss.message).toContain("kan ikke leses");
  });
});
