// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MessageBubble } from "@/components/chat/MessageBubble";
import type { StepSummary } from "@/lib/board/server/history";
import type { ChatUIMessage } from "@/lib/chat-types";
import { TavlaChatContext, type TavlaChat } from "./chat";

afterEach(cleanup);

const video = { kind: "video" as const, id: "v1", title: "Produktregelen", url: "https://players.brightcove.net/1/default_default/index.html?videoId=2", page: "Derivasjon" };
const sources = [{ id: "u1", title: "Den deriverte", kind: "Teori", url: "https://ndla.no/x" }];
const answer = (id: string, text: string): ChatUIMessage => ({
  id,
  role: "assistant",
  parts: [
    { type: "text", text },
    {
      type: "data-setninger",
      id: "setninger",
      data: [
        { at: 0, version: null },
        { at: text.indexOf("Her") - 2, version: 1 },
        { at: text.indexOf("Og her") - 2, version: 2 },
      ],
    },
    { type: "data-video", id: "v1", data: video },
    { type: "data-sources", data: sources },
    { type: "data-cas", data: 3 },
  ],
});
const said = (version: number, si: string, colours: StepSummary["colours"], messageId: string): StepSummary => ({ version, n: version, si, colours, messageId });

function show(message: ChatUIMessage, tavla: TavlaChat) {
  return render(
    <TavlaChatContext.Provider value={tavla}>
      <MessageBubble message={message} />
    </TavlaChatContext.Provider>
  );
}

describe("an answer beside the board v2", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const text = "Se på tavla.\n\nHer er $u$.\n\n[[video:v1]]\n\nOg her er $u$ igjen.";
  const steps = new Map([
    [1, said(1, "Her er $u$.", [{ math: "u", slot: "1" }], id)],
    [2, said(2, "Og her er $u$ igjen.", [{ math: "u", slot: "2" }], id)],
  ]);

  it("keeps the tutor's video, says nothing about CAS (the board's ✓ does), and has its sources as one line when newest", () => {
    show(answer(id, text), { latestId: id, played: 2, steps });
    expect(document.querySelector("iframe")?.getAttribute("title")).toBe("Produktregelen");
    expect(screen.queryByText(/sjekket med CAS/)).toBeNull();
    expect(screen.getByText("Kilder (1)")).toBeInTheDocument();
  });

  it("leaves the sources out under an earlier answer", () => {
    show(answer(id, text), { latestId: "other", played: 2, steps });
    expect(screen.queryByText(/Kilder/)).toBeNull();
  });

  it("colours each sentence's maths by its own step, and holds back what the board hasn't shown", () => {
    show(answer(id, text), { latestId: id, played: 2, steps });
    expect([...document.querySelectorAll(".rollefarger [data-r]")].map((e) => e.getAttribute("data-r"))).toEqual(["1", "2"]);
    cleanup();
    show(answer(id, text), { latestId: id, played: 1, steps });
    expect(screen.queryByText(/igjen/)).toBeNull();
    expect(document.querySelector("iframe")).not.toBeNull();
  });

  it("leaves out what went with steps taken away, when the student answered the task at the «Neste» before them", () => {
    show(answer(id, text), { latestId: id, played: 3, steps, dropped: [{ from: 2, to: 2 }] });
    expect(screen.getByText(/Her er/)).toBeInTheDocument();
    expect(screen.queryByText(/igjen/)).toBeNull();
  });
});

describe("the student's answer in a gap, once code has graded it", () => {
  const gapAnswer = (data: Record<string, unknown>): ChatUIMessage => ({
    id: "u2",
    role: "user",
    parts: [{ type: "data-luke", data: { kind: "luke", gap: "l", answer: "6*x", latex: "6 x", ...data } as never }],
  });

  it("has a ✓ named «riktig» when it is right", () => {
    show(gapAnswer({ verdict: "ok" }), { latestId: null, played: 0, steps: new Map() });
    expect(screen.getByRole("img", { name: "riktig" })).toBeInTheDocument();
    expect(screen.queryByText("stemmer ikke ennå")).toBeNull();
  });

  it("says «stemmer ikke ennå» in the focus colour when it isn't, never red", () => {
    show(gapAnswer({ verdict: "feil" }), { latestId: null, played: 0, steps: new Map() });
    const mark = screen.getByText("stemmer ikke ennå");
    expect(mark.closest(".lerret-farger")).not.toBeNull();
    expect(mark.className).toMatch(/fokus/);
    expect(mark.className).not.toMatch(/error|red|feil/);
    expect(screen.queryByRole("img", { name: "riktig" })).toBeNull();
  });

  it("has no mark before it is graded, or when the CAS couldn't decide, and says the mark politely when it comes", () => {
    const { rerender } = show(gapAnswer({ latex: undefined, kind: undefined }), { latestId: null, played: 0, steps: new Map() });
    const live = document.querySelector('[aria-live="polite"]');
    expect(live).not.toBeNull();
    expect(live).toBeEmptyDOMElement();
    rerender(
      <TavlaChatContext.Provider value={{ latestId: null, played: 0, steps: new Map() }}>
        <MessageBubble message={gapAnswer({ verdict: "uavklart" })} />
      </TavlaChatContext.Provider>
    );
    expect(document.querySelector('[aria-live="polite"]')).toBeEmptyDOMElement();
    rerender(
      <TavlaChatContext.Provider value={{ latestId: null, played: 0, steps: new Map() }}>
        <MessageBubble message={gapAnswer({ verdict: "ok" })} />
      </TavlaChatContext.Provider>
    );
    expect(document.querySelector('[aria-live="polite"]')).toContainElement(screen.getByRole("img", { name: "riktig" }));
  });
});

describe("the student's message beside the board v2", () => {
  it("typesets an answer button's maths as it was shown on the button", () => {
    const pressed: ChatUIMessage = { id: "u1", role: "user", parts: [{ type: "text", text: "$4$" }] };
    show(pressed, { latestId: null, played: 0, steps: new Map() });
    expect(document.querySelector(".katex")).not.toBeNull();
    expect(screen.queryByText("$4$")).toBeNull();
  });
});
