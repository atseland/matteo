import { existsSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { resolveBoardPointer } from "@/lib/board";
import type { BoardState } from "@/lib/board/server/state";
import { casEval, getGiac, giacPath } from "@/lib/cas/giac";
import { detectImageType } from "@/lib/images";
import type { ExampleConversation } from "@/lib/repo/guests";
import { MARKER, type Board, type MessageUi, type Pointer } from "@/lib/ui-types";
import { loadExampleConversations } from "./examples";

const isBoard = (u: MessageUi): u is Board => u.kind === "board";
const isPointer = (u: MessageUi): u is Pointer => u.kind === "pointer";
const boardsOf = (example: ExampleConversation) => example.messages.flatMap((m) => (m.ui ?? []).filter(isBoard));
/** Every line of a board v2, field by field. */
const lines = (state: BoardState) => state.fields.flatMap((f) => (f.kind === "utregning" || f.kind === "elevarbeid" ? f.lines : []));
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

  it("each end on a finished board v2: every gap answered, none left open, the task's answer right in the last message", async () => {
    for (const example of await loadExampleConversations()) {
      const board = example.board!;
      expect(board, example.title).toBeDefined();
      expect(boardsOf(example)).toEqual([]);
      const gaps = Object.values(board.secrets.gaps);
      expect(gaps.length).toBeGreaterThan(0);
      expect(gaps.every((g) => g.answered)).toBe(true);
      expect(lines(board.state).filter((l) => l.gap)).toEqual([]);
      const last = example.messages.findLast((m) => m.role === "user")!;
      expect(last.ui).toContainEqual(expect.objectContaining({ kind: "luke", verdict: "ok", closed: true }));
      // The last answer is the tutor's, and no «Prøv en lignende» offer is copied.
      expect(example.messages.at(-1)!.role).toBe("assistant");
      expect(example.messages.flatMap((m) => m.ui ?? []).some((u) => u.kind === "ovelse")).toBe(false);
    }
  });

  it("start with the limit: a graph with a hole at (1, 2), a calm wrong answer, and the factorisation before the limit", async () => {
    const [limit] = await loadExampleConversations();
    const board = limit.board!;
    const graph = board.state.fields.find((f) => f.kind === "graf")!;
    expect(graph.objects.map((o) => o.view)).toContainEqual(expect.objectContaining({ kind: "hull", x: 1, y: 2 }));
    const answers = limit.messages.flatMap((m) => (m.role === "user" ? (m.ui ?? []) : []));
    expect(answers).toContainEqual(expect.objectContaining({ kind: "luke", answer: "1", verdict: "feil" }));
    const sources = lines(board.state).map((l) => l.source);
    expect(sources).toContain("(1^2-1)/(1-1)=0/0");
    expect(sources.indexOf("=((x-1)*(x+1))/(x-1)")).toBeLessThan(sources.indexOf("=x+1"));
    expect(sources.indexOf("=x+1")).toBeGreaterThanOrEqual(0);
  });

  it("check the photo of a derivative: the reading approved, the missing term marked, the student completing it", async () => {
    const [, derivative] = await loadExampleConversations();
    expect(derivative.messages[0].image).toBeDefined();
    expect(derivative.messages[2].ui).toContainEqual(expect.objectContaining({ kind: "avlesning", corrected: false }));
    const work = derivative.board!.state.fields.find((f) => f.kind === "elevarbeid")!;
    expect(work).toMatchObject({ source: "bilde", confirmed: true });
    const ark = work.kind === "elevarbeid" ? work.lines : [];
    expect(ark).toContainEqual(expect.objectContaining({ source: "f'(x)=2*x*e^x", check: "feil", missing: expect.objectContaining({ kind: "ledd" }) }));
    expect(ark.at(-1)).toMatchObject({ check: "ok" });
    // The tutor never wrote the finished derivative before the student gave the missing term.
    const before = derivative.messages.slice(0, 4).filter((m) => m.role === "assistant").map((m) => compact(m.content));
    expect(before.join("\n")).not.toMatch(/x\^2e\^x|x\^2\\cdote\^x/);
  });

  it("solve e^(2x) = 5 with the rule ln(eᵃ) = a on the board, the student giving x", async () => {
    const [, , equation] = await loadExampleConversations();
    const sources = lines(equation.board!.state).map((l) => l.source);
    expect(sources).toContain("ln(e^a)=a");
    expect(sources[1]).toBe("e^(2*x)=5");
    // x is the student's: nothing the tutor said before writes it.
    const before = equation.messages.slice(0, -1).filter((m) => m.role === "assistant").map((m) => m.content);
    expect(before.join("\n")).not.toMatch(/\\ln\s*\(?5\)?\s*\}?\s*\{?\s*2|\\frac\s*\{\s*\\ln/);
  });
});

// Needs Giac (scripts/fetch-giac.sh).
describe.skipIf(!existsSync(giacPath()))("the guests' example conversations, checked by the CAS", () => {
  afterAll(() => getGiac().close());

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

  it("give the student's final answers the CAS finds: the limit, the derivative's missing term, and x", async () => {
    const finals = (await loadExampleConversations()).map((e) => Object.values(e.board!.secrets.gaps).find((g) => g.final)!.fasit);
    const expected = ["limit((x^2-1)/(x-1),x,1)", "diff(x^2*exp(x),x)-2*x*exp(x)", "solve(exp(2*x)=5,x)[0]"];
    for (const [i, fasit] of finals.entries()) {
      expect(await casEval(`simplify((${fasit})-(${expected[i]}))`), fasit!).toMatchObject({ ok: true, output: "0" });
    }
  }, 60_000);
});
