import { existsSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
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
const assistantText = (example: ExampleConversation) =>
  example.messages.filter((m) => m.role === "assistant").map((m) => m.content).join("\n");
/** All the LaTeX the student sees: the answers and every board line. */
const everything = (example: ExampleConversation) =>
  [assistantText(example), ...boardsOf(example).flatMap((b) => b.lines.map((l) => l.latex))].join("\n");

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
      for (const id of markers) expect(message.ui?.some((u) => !isPointer(u) && u.id === id)).toBe(true);
      // Nothing is stored that the answer doesn't place.
      for (const item of message.ui ?? []) if (!isPointer(item)) expect(markers).toContain(item.id);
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
    expect(assistantText(limit)).not.toMatch(/\\lim[^$]*=\s*4/);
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
    // The student's own term, x²·eˣ, is never written for them before they give it.
    expect(derivative.messages[1].content).not.toMatch(/x\^2\s*(\\cdot)?\s*e\^x/);
    expect(derivative.messages[2].ui).toContainEqual(expect.objectContaining({ target: "board", board: first.id }));
    expect(last.lines.find((l) => l.check?.startsWith("diff(x^2*exp(x),x)"))?.status).toBe("riktig");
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
