/**
 * Example boards for the dev page and the component tests: the examples of the board language, built by hand from the
 * engine core's pure parts. The server's executor builds real ones; here each ✓ and ring is written out, as Giac
 * judges it (`npm run cas`): diff(x^2*e^x,x) is 2x·eˣ + x²·eˣ, the solution of e^(2x) = 5 is ln(5)/2, the limit of
 * (x²−4)/(x−2) at 2 is 4, 3x² − 3 is 3(x−1)(x+1), and x² − 4 < 0 for −2 < x < 2.
 */
import { lineView, roleLegend, texLineView, type BoardView, type FieldView, type LineExtra, type LineView, type MarkView } from "@/lib/board/content";
import { parseRoles, type Role, type RoleSlot } from "@/lib/board/roles";
import { addressLine, findDel, type AddressedLine } from "@/lib/board/terms";
import type { Highlight } from "./marks";

export type Example = {
  id: string;
  title: string;
  /** What the student wrote, and what the tutor says first: context for the page, not part of the board. */
  student: string;
  tutor: string;
  view: BoardView;
  /** A glow the page can switch on, as the player will for «uthev». */
  highlight?: Highlight;
};

type Source = { source: string; dels?: string[] } & Partial<LineExtra>;

/** Lines of one field, and a lookup of the paths a mark quotes in them. */
function lines(field: string, sources: Source[], roles: readonly Role[], role: LineView["role"] = "steg") {
  const addressed: AddressedLine[] = [];
  const views = sources.map(({ source, dels, ...extra }, i) => {
    const res = addressLine(`${field}.${i + 1}`, source, { roles, dels, gap: source.includes("□") });
    if (!res.ok) throw new Error(res.message);
    addressed.push(res.line);
    // A gap's instance, as code gives each gap it makes.
    return lineView(res.line, { role, check: null, ...(extra.gap ? { gapKey: `${field}-${extra.gap}` } : {}), ...extra });
  });
  const at = (n: number, del: string) => {
    const found = findDel(addressed[n - 1], del);
    if (!found.ok) throw new Error(found.message);
    return found.path;
  };
  return { views, at };
}

/** Gives a term a fixed role (the operation done to both sides): its class in the formula, and in its data. */
function withSlot(line: LineView, path: string, slot: RoleSlot): LineView {
  const mark = (latex: string) => latex.replace(`\\htmlData{t=${path}}`, `\\htmlData{t=${path},r=${slot}}`);
  return {
    ...line,
    align: { lhs: line.align.lhs === null ? null : mark(line.align.lhs), rest: mark(line.align.rest) },
    terms: line.terms.map((t) => (t.path === path ? { ...t, slot } : t)),
  };
}

function roles(sett: Record<string, string>): Role[] {
  const res = parseRoles(sett);
  if (res.problems.length) throw new Error(res.problems.join("; "));
  return res.roles;
}

/** E1. The product rule, from a photo of the student's sheet. */
function productRule(): Example {
  const bound = roles({ u: "x^2", v: "e^x", "u'": "2*x", "v'": "e^x" });
  const sheet = lines(
    "e",
    [
      { source: "f(x)=x^2*e^x" },
      { source: "f'(x)=2*x*e^x", dels: ["2*x*e^x"], check: "feil" },
      { source: "f'(x)=2*x*e^x+□", dels: ["2*x*e^x"], gap: "l" },
    ],
    bound,
    "elev",
  );
  const rule = lines("r", [{ source: "(u*v)'=u'*v+u*v'", dels: ["u'*v"], role: "regel" }], bound, "regel");
  return {
    id: "e1",
    title: "E1 Produktregelen",
    student: "Jeg deriverte x²·eˣ og fikk 2x·eˣ.",
    tutor: "Du har derivert x² riktig, men ett ledd mangler.",
    view: {
      fields: [
        { kind: "elevarbeid", id: "e", column: "venstre", source: "bilde", confirmed: true, lines: sheet.views },
        { kind: "utregning", id: "r", column: "høyre", lines: rule.views },
      ],
      marks: [
        { kind: "ring", id: "ring1", target: "e.2", byCode: true },
        { kind: "pil", id: "pil1", from: sheet.at(2, "2*x*e^x"), to: rule.at(1, "u'*v") },
      ],
      legend: roleLegend(bound),
    },
    highlight: { id: "h1", target: rule.at(1, "u*v'") },
  };
}

/** E2. The chain rule: outer and inner function, a rule with the letter u, and the missing factor as a gap. */
function chainRule(): Example {
  const bound = roles({ ytre: "e^u", indre: "3*x^2", "indre'": "6*x" });
  const sheet = lines(
    "e",
    [
      { source: "f(x)=e^(3*x^2)" },
      { source: "f'(x)=e^(3*x^2)", check: "feil" },
      { source: "f'(x)=e^(3*x^2)*□", gap: "l" },
    ],
    bound,
    "elev",
  );
  const rule = lines("r", [{ source: "(e^u)'=e^u*u'", role: "regel" }], bound, "regel");
  return {
    id: "e2",
    title: "E2 Kjerneregelen",
    student: "Jeg deriverte $e^{3x^2}$ og fikk $e^{3x^2}$. Stemmer det?",
    tutor: "Den ytre funksjonen er riktig, men kjernen mangler.",
    view: {
      fields: [
        { kind: "elevarbeid", id: "e", column: "venstre", source: "tekst", confirmed: true, lines: sheet.views },
        { kind: "utregning", id: "r", column: "høyre", lines: rule.views },
      ],
      marks: [
        { kind: "ring", id: "ring1", target: "e.2", byCode: true },
        { kind: "pil", id: "pil1", from: sheet.at(2, "e^(3*x^2)"), to: rule.at(1, "e^u") },
        { kind: "lapp", id: "l1", target: "e.3.h", text: "den deriverte av kjernen" },
      ],
      legend: roleLegend(bound),
    },
  };
}

/** E5. An exponential equation: the operation on both sides, the hidden step beside it, and the answer as a gap. */
function exponential(): Example {
  const main = lines(
    "r",
    [
      { source: "e^(2*x)=5", role: "gitt" },
      { source: "ln(e^(2*x))=ln(5)", check: "ok", fordi: "ln på begge sider" },
      { source: "2*x=ln(5)", check: "ok" },
      { source: "x=□", gap: "svar" },
    ],
    [],
  );
  const side = lines("s", [{ source: "ln(e^(2*x))=2*x*ln(e)", dels: ["ln(e)"], check: "ok" }, { source: "=2*x", check: "ok" }], []);
  // «ln» on both sides, in the operation's frame.
  const operated = withSlot(withSlot(main.views[1], "r.2.v", "operasjon"), "r.2.h", "operasjon");
  const rows = [main.views[0], operated, main.views[2], main.views[3]];
  return {
    id: "e5",
    title: "E5 Eksponentiallikning",
    student: "Hvordan løser jeg e²ˣ = 5?",
    tutor: "Gjør det samme på begge sider, så kommer x ned fra eksponenten.",
    view: {
      fields: [
        { kind: "oppgave", id: "o", column: "venstre", text: "Løs likningen $e^{2x} = 5$. Gi et eksakt svar." },
        { kind: "utregning", id: "r", column: "venstre", lines: rows },
        { kind: "utregning", id: "s", column: "høyre", lines: side.views },
        { kind: "notat", id: "n", column: "høyre", text: "La $\\ln 5$ stå: det er det eksakte svaret." },
      ],
      marks: [
        { kind: "tusj", id: "t1", target: side.at(1, "ln(e)"), byCode: false },
        { kind: "stryk", id: "s1", target: side.at(1, "ln(e)"), byCode: false },
        { kind: "lapp", id: "l1", target: side.at(1, "ln(e)"), text: "$\\ln e = 1$, så den faller bort" },
        { kind: "understrek", id: "u1", target: main.at(1, "e^(2*x)"), byCode: false },
        { kind: "pil", id: "p1", from: main.at(2, "ln(e^(2*x))"), to: side.at(1, "ln(e^(2*x))") },
        { kind: "ring", id: "r1", target: main.at(3, "ln(5)"), byCode: false },
      ],
      legend: [],
    },
    highlight: { id: "h5", target: "o", word: "eksakt" },
  };
}

/** E3. A limit at a hole: the graph (a placeholder here), a table of values, and the steps with their exception. */
function limit(): Example {
  const steps = lines(
    "r",
    [
      { source: "(x^2-4)/(x-2)", role: "gitt" },
      { source: "((x-2)*(x+2))/(x-2)", check: "ok" },
      { source: "x+2", check: "ok", domain: { variable: "x", excluded: ["2"] } },
    ],
    [],
  );
  const x = ["1{,}9", "1{,}99", "1{,}999", "2{,}001", "2{,}01", "2{,}1"];
  const y = ["3{,}9", "3{,}99", "3{,}999", "4{,}001", "4{,}01", "4{,}1"];
  const table: FieldView = { kind: "tabell", id: "t", column: "venstre", header: ["x", "f(x)"], rows: x.map((v, i) => ({ x: v, cells: [y[i]] })) };
  return {
    id: "e3",
    title: "E3 Grenseverdi",
    student: "Hva er grenseverdien til (x² − 4)/(x − 2) når x går mot 2?",
    tutor: "Se hva f(x) nærmer seg når x kommer nær 2.",
    view: {
      fields: [
        {
          kind: "graf",
          id: "g",
          column: "høyre",
          x: [0, 4],
          y: [0, 6],
          parameters: [],
          objects: [
            { kind: "kurve", id: "f", giac: "(x^2-4)/(x-2)", label: "f(x) = \\dfrac{x^{2} - 4}{x - 2}" },
            { kind: "hull", id: "H", curve: "f", x: 2, y: 4 },
          ],
        },
        table,
        { kind: "utregning", id: "r", column: "venstre", lines: steps.views },
      ],
      marks: [
        { kind: "tusj", id: "t1", target: "t.r3.c1", byCode: false },
        { kind: "tusj", id: "t2", target: "t.r4.c1", byCode: false },
        { kind: "lapp", id: "l1", target: "t.r3", text: "fra begge sider mot 4" },
        { kind: "pil", id: "p1", from: "t.r4.c1", to: "g.f" },
      ],
      legend: [],
    },
    highlight: { id: "h3", target: "t.r4" },
  };
}

/** E7. A sign chart with its factors, the solution set of an inequality on a number line, and a line in the tutor's own LaTeX. */
function signChart(): Example {
  const bound = roles({ u: "x-1", v: "x+1" });
  const work = lines("r", [{ source: "f(x)=x^3-3*x", role: "gitt" }, { source: "f'(x)=3*x^2-3", check: "ok" }, { source: "f'(x)=3*(x-1)*(x+1)", check: "ok" }], bound);
  const marks: MarkView[] = [{ kind: "lapp", id: "l1", target: "fl.r4.p2", text: "Fra minus til pluss: et bunnpunkt." }, { kind: "ring", id: "r1", target: "fl.r4.p2", byCode: false }];
  return {
    id: "e7",
    title: "E7 Fortegnslinje",
    student: "Hvor har f(x) = x³ − 3x et bunnpunkt?",
    tutor: "Fortegnet til den deriverte forteller hvor grafen snur.",
    view: {
      fields: [
        { kind: "utregning", id: "r", column: "venstre", lines: work.views },
        {
          kind: "fortegnslinje",
          id: "fl",
          column: "venstre",
          points: ["-1", "1"],
          rows: [
            { label: "3", signs: ["+", "+", "+"], at: ["", ""] },
            { label: "\\htmlData{r=1}{x - 1}", signs: ["-", "-", "+"], at: ["", "0"] },
            { label: "\\htmlData{r=2}{x + 1}", signs: ["-", "+", "+"], at: ["0", ""] },
            { label: "f'(x)", signs: ["+", "-", "+"], at: ["0", "0"] },
          ],
        },
        { kind: "utregning", id: "q", column: "høyre", lines: [texLineView("q.1", "x^2 - 4 < 0 \\iff x \\in \\langle -2,\\, 2 \\rangle", { role: "regel" })] },
        {
          kind: "tallinje",
          id: "tl",
          column: "høyre",
          points: [{ x: -2, label: "-2", open: true }, { x: 2, label: "2", open: true }],
          intervals: [{ from: -2, to: 2, openFrom: true, openTo: true }],
        },
        { kind: "notat", id: "n", column: "høyre", at: "r.3", text: "Her kan faktorene leses rett av." },
      ],
      marks,
      legend: roleLegend(bound),
    },
  };
}

export const EXAMPLES: readonly Example[] = [productRule(), chainRule(), exponential(), limit(), signChart()];
