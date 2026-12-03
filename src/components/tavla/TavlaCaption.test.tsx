// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StepSummary } from "@/lib/board/server/history";
import type { ChatUIMessage } from "@/lib/chat-types";
import { TavlaChatContext, type TavlaChat } from "./chat";
import { TavlaCaption } from "./TavlaCaption";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const text = "Se på tavla.\n\nHer er $u$.\n\nHva er $u$?";
const asked: ChatUIMessage = { id: "q1", role: "user", parts: [{ type: "text", text: "Hva er produktregelen?" }] };
const answered: ChatUIMessage = {
  id: "a1",
  role: "assistant",
  parts: [
    { type: "text", text },
    {
      type: "data-setninger",
      id: "setninger",
      data: [
        { at: 0, version: null },
        { at: text.indexOf("Her") - 2, version: 1 },
        { at: text.indexOf("Hva") - 2, version: 2 },
      ],
    },
    { type: "data-sources", data: [{ id: "u1", title: "Den deriverte", kind: "teori", url: "https://ndla.no/x" }] },
  ],
};
const said = (version: number, slot: "1" | "2"): StepSummary => ({ version, n: version, si: "", colours: [{ math: "u", slot }], messageId: "a1" });
const tavla = (played: number): TavlaChat => ({ latestId: "a1", played, steps: new Map([[1, said(1, "1")], [2, said(2, "2")]]) });

const view = (played: number, props: Partial<Parameters<typeof TavlaCaption>[0]> = {}) => (
  <TavlaChatContext.Provider value={tavla(played)}>
    <TavlaCaption messages={[asked, answered]} {...props} />
  </TavlaChatContext.Provider>
);
const settle = () => act(() => vi.advanceTimersByTime(200));
const region = () => screen.getByRole("region", { name: "Matteo sier" });
const roles = () => [...region().querySelectorAll("[data-r]")].map((e) => e.getAttribute("data-r"));

describe("the captions under the board on a phone", () => {
  it("is a polite live region that is in the page before it is filled, so its first words are read out", () => {
    render(view(1));
    expect(region()).toHaveAttribute("aria-live", "polite");
    expect(region().textContent).toBe("");
    settle();
    expect(region().textContent).toContain("Se på tavla.");
  });

  it("follows the player step by step, in the colours of each step's roles, replacing what was there", () => {
    const { rerender } = render(view(1));
    settle();
    expect(region().textContent).toContain("Her er");
    expect(region().textContent).not.toContain("Hva er");
    expect(roles()).toEqual(["1"]);
    rerender(view(2));
    expect(region().textContent).not.toContain("Her er");
    expect(region().textContent).not.toContain("Se på tavla.");
    expect(region().textContent).toContain("Hva er");
    expect(roles()).toEqual(["2"]);
    expect(region()).toHaveAttribute("tabindex", "0");
  });

  it("keeps the student's own message in view, and the sources one press away, outside what is read out", () => {
    render(view(2));
    settle();
    expect(screen.getByText("Hva er produktregelen?")).toBeInTheDocument();
    expect(region().contains(screen.getByText("Hva er produktregelen?"))).toBe(false);
    const button = screen.getByRole("button", { name: "Kilder (1)" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: /Den deriverte/ })).toBeNull();
    fireEvent.click(button);
    expect(screen.getByRole("link", { name: /Den deriverte/ })).toBeVisible();
  });

  it("shows a new question with the tutor at work, not the answer before it", () => {
    const next: ChatUIMessage = { id: "q2", role: "user", parts: [{ type: "text", text: "$4$" }] };
    render(view(2, { messages: [asked, answered, next], writing: true, waiting: { progress: { busy: true, steps: [{ id: "search", label: "Slår opp i NDLA", state: "active" }] } } }));
    settle();
    expect(region().textContent).toBe("");
    expect(region()).toHaveAttribute("tabindex", "-1");
    expect(screen.getAllByText(/Slår opp i NDLA/).length).toBeGreaterThan(0);
    // Only what is happening now: the whole list would take the board's place.
    expect(screen.queryByText(/jobber med svaret/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Kilder/ })).toBeNull();
  });

  it("gives an answer without board steps whole, as it is", () => {
    const thanks: ChatUIMessage = { id: "a2", role: "assistant", parts: [{ type: "text", text: "Bare hyggelig!\n\nSpør igjen når du vil." }] };
    render(view(2, { messages: [{ ...asked, parts: [{ type: "text", text: "Takk" }] }, thanks] }));
    settle();
    expect(region()).toHaveAttribute("data-fri");
    expect(region().textContent).toContain("Spør igjen når du vil.");
  });

  it("offers to send an unanswered message again", () => {
    const onRetry = vi.fn();
    render(view(2, { messages: [asked], onRetry }));
    fireEvent.click(screen.getByRole("button", { name: "Send på nytt" }));
    expect(onRetry).toHaveBeenCalled();
  });

  it("shows a question that wasn't sent where the student's message stands", () => {
    render(view(2, { held: { text: "Og kjerneregelen?", limit: { scope: "student", limit: 5, guest: false } } }));
    expect(screen.getByText("Og kjerneregelen?")).toBeInTheDocument();
    expect(screen.getByText(/Ikke sendt/)).toBeInTheDocument();
    expect(screen.queryByText("Hva er produktregelen?")).toBeNull();
  });
});

describe("a video in the captions", () => {
  const clip = (id: string, title: string) => ({ type: "data-video" as const, id, data: { kind: "video" as const, id, title, url: `https://players.brightcove.net/1/default_default/index.html?videoId=${id}`, page: "Derivasjon" } });
  const words = "Se videoen.\n\n[[video:v1]]\n\nHer er neste.\n\n[[video:v2]]\n\nOg til slutt.";
  const withVideos: ChatUIMessage = {
    id: "a1",
    role: "assistant",
    parts: [
      { type: "text", text: words },
      {
        type: "data-setninger",
        id: "setninger",
        data: [
          { at: 0, version: 1 },
          { at: words.indexOf("Her") - 2, version: 2 },
          { at: words.indexOf("Og til") - 2, version: 3 },
        ],
      },
      clip("v1", "Produktregelen"),
      clip("v2", "Kjerneregelen"),
    ],
  };

  it("is the same player, with its focus, as the board moves on", () => {
    const { rerender } = render(view(1, { messages: [asked, withVideos] }));
    settle();
    const first = screen.getByTitle("Produktregelen");
    first.focus();
    expect(first).toHaveFocus();
    rerender(view(2, { messages: [asked, withVideos] }));
    expect(screen.getByTitle("Produktregelen")).toBe(first);
    const second = screen.getByTitle("Kjerneregelen");
    rerender(view(3, { messages: [asked, withVideos] }));
    expect(screen.getByTitle("Produktregelen")).toBe(first);
    expect(screen.getByTitle("Kjerneregelen")).toBe(second);
    expect(first).toHaveFocus();
    expect(document.querySelectorAll("iframe")).toHaveLength(2);
    // A player is not something to read out with the sentence.
    expect(region().querySelector("iframe")).toBeNull();
    expect(region().textContent).toContain("Og til slutt.");
  });

  it("shows that a caption goes on below when it is taller than its room, until it is scrolled to the end", () => {
    render(view(1));
    settle();
    const box = region();
    expect(box).not.toHaveAttribute("data-mer");
    // A layout jsdom doesn't have: the sentences are taller than the room.
    Object.defineProperty(box, "scrollHeight", { configurable: true, value: 200 });
    Object.defineProperty(box, "clientHeight", { configurable: true, value: 84 });
    fireEvent.scroll(box);
    expect(box).toHaveAttribute("data-mer");
    // The cue is its own layer beside the caption, hidden from screen readers.
    const cue = box.parentElement?.querySelector(".tavla2-mer");
    expect(cue).not.toBeNull();
    expect(cue).toHaveAttribute("aria-hidden", "true");
    box.scrollTop = 116;
    fireEvent.scroll(box);
    expect(box).not.toHaveAttribute("data-mer");
  });
});
