import { describe, expect, it } from "vitest";
import { boardViewSchema, lineView, roleLegend, texLineView, type BoardView } from "./content";
import { parseRoles } from "./roles";
import { addressLine } from "./terms";

describe("the content model", () => {
  const { roles } = parseRoles({ u: "x^2", v: "e^x", "u'": "2*x" });

  it("holds what code built, and validates as a stored board", () => {
    const e1 = addressLine("e.1", "f(x)=x^2*e^x", { roles });
    const e2 = addressLine("e.2", "f'(x)=2*x*e^x", { roles });
    if (!e1.ok || !e2.ok) throw new Error("unreadable");
    const board: BoardView = {
      fields: [
        { kind: "elevarbeid", id: "e", column: "venstre", source: "bilde", confirmed: true, lines: [lineView(e1.line, { role: "elev", check: null }), lineView(e2.line, { role: "elev", check: "feil" })] },
        { kind: "utregning", id: "r", column: "høyre", lines: [texLineView("r.1", "\\mathbb{R}\\setminus\\{2\\}", { role: "regel" })] },
        { kind: "graf", id: "g", column: "høyre", x: [0, 4], y: [0, 6], parameters: [], objects: [{ kind: "hull", id: "H", curve: "f", x: 2, y: 4 }] },
      ],
      marks: [
        { kind: "ring", id: "m1", target: "e.2", byCode: true },
        { kind: "pil", id: "m2", from: "e.2.h", to: "r.1" },
      ],
      legend: roleLegend(roles),
    };
    expect(boardViewSchema.safeParse(JSON.parse(JSON.stringify(board))).success).toBe(true);
    expect(board.legend[2]).toMatchObject({ name: "u'", slot: "1d", latex: "u' = \\htmlData{r=1d}{2 x}", speech: "u derivert er 2 x" });
  });

  it("refuses a stored board with a path or slot code would never write", () => {
    const bad = { fields: [], marks: [{ kind: "ring", id: "m", target: "E.2<script>", byCode: false }], legend: [] };
    expect(boardViewSchema.safeParse(bad).success).toBe(false);
    const slot = { fields: [], marks: [], legend: [{ name: "u", slot: "red", latex: "u", speech: null }] };
    expect(boardViewSchema.safeParse(slot).success).toBe(false);
  });
});
