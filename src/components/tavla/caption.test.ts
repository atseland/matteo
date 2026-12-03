import { describe, expect, it } from "vitest";
import type { ChatUIMessage } from "@/lib/chat-types";
import { captionOf, exchangeOf, historyCount } from "./caption";
import type { Chunk } from "./timeline";

const intro: Chunk = { text: "Se på grafen.", version: null };
const one: Chunk = { text: "Grafen har et hull.", version: 1 };
const two: Chunk = { text: "Tabellen viser begge sider.\n\n[[video:v1]]", version: 2 };
const three: Chunk = { text: "Hvilket tall nærmer den seg?", version: 3 };
const chunks = [intro, one, two, three];

describe("the caption under the board", () => {
  it("shows what the tutor said before the first step, until and with that step", () => {
    expect(captionOf(chunks, 0)).toEqual({ current: [intro], media: [], free: true, lead: false });
    expect(captionOf(chunks, 1)).toEqual({ current: [intro, one], media: [], free: false, lead: true });
  });

  it("replaces the sentence as the next step plays", () => {
    expect(captionOf(chunks, 2).current).toEqual([{ text: "Tabellen viser begge sider.", version: 2 }]);
    expect(captionOf(chunks, 3)).toMatchObject({ current: [three], free: false, lead: false });
  });

  it("keeps graphs and videos apart from the sentences, from when they come and after the board moves on", () => {
    expect(captionOf(chunks, 1).media).toEqual([]);
    expect(captionOf(chunks, 2).media).toEqual(["[[video:v1]]"]);
    expect(captionOf(chunks, 3).media).toEqual(["[[video:v1]]"]);
    expect(captionOf([{ text: "Se her.\n\n[[figur:g1]]", version: null }], 0)).toMatchObject({ current: [{ text: "Se her." }], media: ["[[figur:g1]]"] });
  });

  it("holds back what the board hasn't shown, so at a «Neste» stop the caption stays", () => {
    // Steps 2 and 3 wait behind the stop: the board has played 1.
    expect(captionOf(chunks, 1).current.map((c) => c.version)).toEqual([null, 1]);
  });

  it("gives the first step the lead's room when what was said before it waited for the board and goes with it", () => {
    // The direct answer waited for the first board content: the server marked it with the first step's version.
    const waited: Chunk[] = [{ ...intro, version: 1 }, one, two];
    expect(captionOf(waited, 1)).toMatchObject({ current: [{ ...intro, version: 1 }, one], lead: true });
    expect(captionOf(waited, 2)).toMatchObject({ lead: false });
    // The chat joins pieces of one step into one: two sentences in it are a lead too.
    expect(captionOf([{ text: `${intro.text}\n\n${one.text}`, version: 1 }, two], 1)).toMatchObject({ lead: true });
    // A first step with one sentence only is an ordinary caption.
    expect(captionOf([one, two], 1)).toMatchObject({ lead: false });
  });

  it("keeps a step's sentence while the later parts of the step are drawn", () => {
    // The first step shown in three parts (versions 1–3): the later parts say nothing, so they have no piece of text.
    const parts: Chunk[] = [intro, one, { ...three, version: 4 }];
    for (const played of [2, 3]) expect(captionOf(parts, played)).toEqual(captionOf(parts, 1));
    expect(captionOf(parts, 4).current).toEqual([{ ...three, version: 4 }]);
  });

  it("counts the answer's own first step, whatever the board's version is", () => {
    const later: Chunk[] = [intro, { ...one, version: 7 }, { ...two, version: 8 }];
    expect(captionOf(later, 7)).toMatchObject({ lead: true });
    expect(captionOf(later, 8).current.map((c) => c.version)).toEqual([8]);
  });

  it("gives an answer without steps whole", () => {
    const plain: Chunk[] = [{ text: "Bare hyggelig!", version: null }];
    expect(captionOf(plain, 4)).toEqual({ current: plain, media: [], free: true, lead: false });
    expect(captionOf([], 4).current).toEqual([]);
  });
});

const message = (id: string, role: "user" | "assistant", text = id): ChatUIMessage => ({ id, role, parts: text ? [{ type: "text", text }] : [] });

describe("the newest exchange", () => {
  it("is the student's last message and the answer to it, if it has started", () => {
    const earlier = [message("q1", "user"), message("a1", "assistant")];
    expect(exchangeOf(earlier)).toMatchObject({ asked: { id: "q1" }, answer: { id: "a1" } });
    // A new question: the answer before it belongs to the history, also while the new one has only data parts.
    expect(exchangeOf([...earlier, message("q2", "user")])).toMatchObject({ asked: { id: "q2" }, answer: null });
    expect(exchangeOf([...earlier, message("q2", "user"), message("a2", "assistant", "")])).toMatchObject({ answer: null });
    expect(exchangeOf([])).toEqual({ asked: null, answer: null });
  });

  it("counts the messages the history shows", () => {
    expect(historyCount([message("q1", "user"), message("a1", "assistant"), message("q2", "user", ""), message("a2", "assistant", "")])).toBe(3);
  });
});
