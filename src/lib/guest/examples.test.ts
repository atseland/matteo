import { existsSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { buildFigure } from "@/lib/ai/tools/graph";
import { resolveBoardPointer } from "@/lib/board";
import { casEval, getGiac, giacPath } from "@/lib/cas/giac";
import { detectImageType } from "@/lib/images";
import type { ExampleConversation } from "@/lib/repo/guests";
import { MARKER, type Board, type Figure, type MessageUi, type Pointer } from "@/lib/ui-types";
import { loadExampleConversations } from "./examples";

const isBoard = (u: MessageUi): u is Board => u.kind === "board";
const isPointer = (u: MessageUi): u is Pointer => u.kind === "pointer";
const boardsOf = (example: ExampleConversation) => example.messages.flatMap((m) => (m.ui ?? []).filter(isBoard));
/** The board on screen when the conversation is opened: the newest one. */
const newestBoard = (example: ExampleConversation) => boardsOf(example).at(-1)!;
/** All a board says: its title, each line with its note and the check shown under «Riktig», the marks, the graph's band. */
const boardText = (board: Board) => [
  board.title,
  ...board.lines.flatMap((l) => [l.latex, l.note, l.check]),
  ...board.marks.map((m) => m.label),
  board.graph?.title,
  board.graph?.band?.label,
];
/** All the tutor shows the student: the answers and everything on the boards. */
const everything = (example: ExampleConversation) =>
  [...example.messages.filter((m) => m.role === "assistant").map((m) => m.content), ...boardsOf(example).flatMap(boardText)]
    .filter(Boolean)
    .join("\n");
/** Maths with the ways of writing it evened out: no spaces, multiplication signs or braces, exp(x) as e^x. */
const compact = (text: string) => text.replace(/exp\(x\)/g, "e^x").replace(/\\cdot|[\s{}$*·]/g, "");

describe("the guests' example conversations", () => {
  it("are three complete conversations, the student and the tutor taking turns", async () => {
    const examples = await loadExampleConversations();
    expect(examples.map((e) => e.title)).toEqual([
      "Eksempel: Grenseverdier",
      "Eksempel: Derivere x²·eˣ",
      "Eksempel: Likningen e²ˣ = 5",
    ]);
    for (const example of examples) {
      expect(example.messages.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
      // The tutor answers on the board from the start.
      expect(example.messages[1].ui?.some(isBoard)).toBe(true);
    }
  });

  it("have everything their answers show: the item for every marker, sources on NDLA, the photo", async () => {
    const examples = await loadExampleConversations();
    for (const message of examples.flatMap((e) => e.messages)) {
      const markers = [...message.content.matchAll(MARKER)].map(([, , id]) => id);
      for (const id of markers) expect(message.ui?.some((u) => !isPointer(u) && "id" in u && u.id === id)).toBe(true);
      // Nothing is stored that the answer doesn't place.
      for (const item of message.ui ?? []) if (!isPointer(item) && "id" in item) expect(markers).toContain(item.id);
      for (const source of message.sources ?? []) {
        if (source.url) expect(source.url).toMatch(/^https:\/\/ndla\.no\//);
      }
    }
    const images = examples.flatMap((e) => e.messages).flatMap((m) => (m.image ? [m.image] : []));
    expect(images).toHaveLength(1);
    expect(images[0].mimeType).toBe("image/jpeg");
    expect(detectImageType(images[0].data)).toBe("image/jpeg");
    // Every new guest gets a copy, so it stays small.
    expect(images[0].data.byteLength).toBeLessThan(150 * 1024);
  });

  it("point only at what an earlier answer showed, exactly as the chat resolves a pointer", async () => {
    const examples = await loadExampleConversations();
    for (const example of examples) {
      for (const [i, message] of example.messages.entries()) {
        const pointers = (message.ui ?? []).filter(isPointer);
        if (message.role === "assistant") expect(pointers).toEqual([]);
        for (const pointer of pointers) {
          if (pointer.target !== "board" && pointer.target !== "board-graph") throw new Error("unexpected pointer");
          const board = example.messages
            .slice(0, i)
            .flatMap((m) => (m.ui ?? []).filter(isBoard))
            .findLast((b) => b.id === pointer.board);
          expect(board, JSON.stringify(pointer)).toBeDefined();
          // What the browser sends: which board, line or spot, never the content.
          const sent =
            pointer.target === "board"
              ? { target: pointer.target, board: pointer.board, line: pointer.line, start: pointer.start, end: pointer.end }
              : { target: pointer.target, board: pointer.board, label: pointer.label, x: pointer.x, y: pointer.y };
          expect(resolveBoardPointer(board!, sent)).toEqual(pointer);
        }
      }
    }
  });

  it("start with the limit: the graph with its hole at (2, 4) and a CAS table, which the student points at", async () => {
    const [limit] = await loadExampleConversations();
    const graph = boardsOf(limit)[0].graph as Figure;
    expect(graph.curves.map((c) => c.expression)).toEqual(["(x^2-4)/(x-2)"]);
    expect(graph.points).toContainEqual(expect.objectContaining({ x: 2, y: 4, open: true }));
    // The table was computed by the CAS when the graph was made: undefined at 2, close to 4 around it.
    expect(graph.table?.x).toContain(2);
    expect(graph.table?.values[0][graph.table.x.indexOf(2)]).toBeNull();
    expect(limit.messages[2].ui).toContainEqual(expect.objectContaining({ target: "board-graph", x: 2, y: 4 }));
    // The student finds the limit: the board leaves it as a gap, and no answer writes it.
    expect(newestBoard(limit).lines.at(-1)).toMatchObject({ status: "din_tur", latex: expect.stringContaining("\\square") });
    expect(everything(limit)).not.toMatch(/\\lim[^$\n]*=\s*4/);
  });

  it("check the photo of a derivative: u′ and v′ right by the CAS, the missing term marked, the student completing it", async () => {
    const [, derivative] = await loadExampleConversations();
    expect(derivative.messages[0].image).toBeDefined();
    const [first, last] = boardsOf(derivative);
    expect(first.lines.filter((l) => l.status === "riktig").map((l) => l.check)).toEqual([
      "diff(x^2,x) = 2*x",
      "diff(exp(x),x) = exp(x)",
    ]);
    expect(first.marks.length).toBeGreaterThan(0);
    expect(first.lines.at(-1)).toMatchObject({ status: "din_tur", latex: expect.stringContaining("\\square") });
    // The student's own term, x²·eˣ, is never written for them before they give it (line 1 is the function itself).
    const before = [derivative.messages[1].content, ...boardText({ ...first, lines: first.lines.slice(1) })];
    expect(compact(before.join("\n"))).not.toContain("x^2e^x");
    expect(derivative.messages[2].ui).toContainEqual(expect.objectContaining({ target: "board", board: first.id }));
    // Their term is confirmed on its own, and putting f′(x) together is left to them.
    expect(last.lines).toContainEqual(expect.objectContaining({ check: "x^2*diff(exp(x),x) = x^2*exp(x)", status: "riktig" }));
    expect(last.lines.at(-1)).toMatchObject({ status: "din_tur", latex: "f'(x)=\\square" });
    // No answer and nothing on a board writes the finished derivative, in any order or factored.
    expect(compact(everything(derivative))).not.toMatch(
      /2xe\^x\+x\^2e\^x|x\^2e\^x\+2xe\^x|\((x\^2\+2x|2x\+x\^2)\)e\^x|e\^x\((x\^2\+2x|2x\+x\^2)\)|xe\^x\((x\+2|2\+x)\)|x\((x\+2|2\+x)\)e\^x/
    );
  });

  it("solve e^(2x) = 5 a step at a time, never giving x", async () => {
    const [, , equation] = await loadExampleConversations();
    for (const board of boardsOf(equation)) {
      expect(board.lines[0].latex).toBe("e^{2x}=5");
      expect(board.lines.at(-1)).toMatchObject({ status: "din_tur", latex: expect.stringContaining("\\square") });
    }
    expect(everything(equation)).not.toMatch(/\\frac\s*\{\s*\\ln\s*\(?5\)?\s*\}\s*\{\s*2\s*\}|\\ln\s*\(?5\)?\s*\/\s*2|\\frac\s*12\s*\\ln/);
  });
});

// Needs Giac (scripts/fetch-giac.sh).
describe.skipIf(!existsSync(giacPath()))("the guests' example conversations, checked by the CAS", () => {
  afterAll(() => getGiac().close());

  it("draw their graphs as the CAS gives them now, so a hole is not drawn over", async () => {
    const graphs = (await loadExampleConversations()).flatMap(boardsOf).flatMap((b) => (b.graph ? [b.graph] : []));
    expect(graphs.length).toBeGreaterThan(0);
    for (const graph of graphs) {
      const drawn = await buildFigure(graph.id, { functions: graph.curves, x: graph.x, y: graph.y, points: graph.points });
      expect(typeof drawn === "string" ? drawn : drawn.curves.map((c) => c.segments)).toEqual(graph.curves.map((c) => c.segments));
    }
  }, 60_000);

  it("mark a line right only where the CAS confirms its check", async () => {
    const checks = (await loadExampleConversations())
      .flatMap(boardsOf)
      .flatMap((b) => b.lines)
      .filter((l) => l.status === "riktig");
    expect(checks.length).toBeGreaterThan(0);
    for (const { check } of checks) {
      const [left, right] = check!.split(" = ");
      expect(await casEval(`simplify((${left})-(${right}))`), check).toMatchObject({ ok: true, output: "0" });
    }
  }, 60_000);
});
