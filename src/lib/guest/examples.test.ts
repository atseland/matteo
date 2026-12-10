import { existsSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { buildFigure } from "@/lib/ai/tools/graph";
import { resolveBoardPointer } from "@/lib/board";
import { casEval, getGiac, giacPath } from "@/lib/cas/giac";
import { detectImageType } from "@/lib/images";
import type { ExampleConversation } from "@/lib/repo/guests";
import { MARKER, type Board, type MessageUi, type Pointer } from "@/lib/ui-types";
import { loadExampleConversations } from "./examples";

const isBoard = (u: MessageUi): u is Board => u.kind === "board";
const isPointer = (u: MessageUi): u is Pointer => u.kind === "pointer";
const boardsOf = (example: ExampleConversation) => example.messages.flatMap((m) => (m.ui ?? []).filter(isBoard));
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
      const roles = example.messages.map((m) => m.role);
      expect(roles.length % 2).toBe(0);
      expect(roles).toEqual(roles.map((_, i) => (i % 2 ? "assistant" : "user")));
      // The tutor answers on the board from the start: an old board in the answer, or the board v2's first steps.
      if (example.board) expect(example.board.steps[0].message).toBe(1);
      else expect(example.messages[1].ui?.some(isBoard)).toBe(true);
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

  it("start with the limit on the board v2: a graph with a hole at (1, 2), and the student finding the limit in a gap", async () => {
    const [limit] = await loadExampleConversations();
    const board = limit.board!;
    expect(boardsOf(limit)).toEqual([]);
    const graph = board.state.fields.find((f) => f.kind === "graf")!;
    expect(graph.objects.map((o) => o.view)).toContainEqual(expect.objectContaining({ kind: "hull", x: 1, y: 2 }));
    // The student answered the gap right, which finished the task: no gap is open, and the board ends on its check.
    const answer = limit.messages.findLast((m) => m.role === "user")!;
    expect(answer.ui).toContainEqual(expect.objectContaining({ kind: "luke", answer: "2", verdict: "ok", closed: true }));
    expect(Object.values(board.secrets.gaps).every((g) => g.answered)).toBe(true);
    expect(board.state.fields.flatMap((f) => ("lines" in f ? f.lines : [])).at(-1)).toMatchObject({ check: "ok" });
    // No answer before the student's writes the limit.
    const before = limit.messages.slice(0, limit.messages.indexOf(answer)).filter((m) => m.role === "assistant");
    expect(before.map((m) => m.content).join("\n")).not.toMatch(/=\s*2\b/);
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
    for (const graph of graphs) {
      const drawn = await buildFigure(graph.id, { functions: graph.curves, x: graph.x, y: graph.y, points: graph.points });
      expect(typeof drawn === "string" ? drawn : drawn.curves.map((c) => c.segments)).toEqual(graph.curves.map((c) => c.segments));
    }
  }, 60_000);

  it("put the holes on their boards v2 where the CAS finds the limit", async () => {
    const holes = (await loadExampleConversations()).flatMap((e) =>
      (e.board?.state.fields ?? []).flatMap((f) => {
        if (f.kind !== "graf") return [];
        return f.objects.flatMap(({ def, view }) => {
          if (def.type !== "hull") return [];
          const curve = f.objects.find((c) => c.def.type === "funksjon" && c.def.id === def.kurve)!;
          return [{ expr: (curve.def as { uttrykk: string }).uttrykk, x: def.x, view }];
        });
      })
    );
    expect(holes.length).toBeGreaterThan(0);
    for (const { expr, x, view } of holes) {
      expect(view).toMatchObject({ x });
      expect(await casEval(`limit(${expr},x,${x})`)).toMatchObject({ ok: true, output: String((view as { y: number }).y) });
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
