// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReadingReview, type ReadingReviewState } from "@/components/canvas/ReadingReview";
import { EmptyState } from "@/components/chat/EmptyState";
import { MessageList } from "@/components/chat/MessageList";
import { PhotoPreviewProvider } from "@/components/chat/PhotoPreview";
import type { ChatUIMessage } from "@/lib/chat-types";
import { TavlaLayout } from "./TavlaLayout";

const scrolledTo: Element[] = [];

beforeEach(() => {
  // A phone, with what jsdom lacks: scrolling and modal dialogs.
  window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
  scrolledTo.length = 0;
  Element.prototype.scrollTo = () => {};
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolledTo.push(this);
  };
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(window, "matchMedia");
});

const frame = () => act(() => vi.advanceTimersByTime(100));

const photo = (id: string): ChatUIMessage => ({
  id,
  role: "user",
  parts: [
    { type: "data-image", data: "image-1" },
    { type: "text", text: "Har jeg regnet riktig?" },
  ],
});

const review: ReadingReviewState = {
  field: "ark",
  lines: ["f(x)=x^2"],
  editing: false,
  unreadable: [],
  busy: false,
  onEdit() {},
  onCancel() {},
  onLine() {},
  onAdd() {},
  onRemove() {},
  onConfirm() {},
};

type Props = { empty?: boolean; awaitsReading?: boolean; messages?: ChatUIMessage[] };
const page = ({ empty = false, awaitsReading = false, messages = [photo("q1")] }: Props = {}) => (
  <TavlaLayout
    empty={empty}
    count={messages.length}
    caption={<p>teksting</p>}
    awaitsReading={awaitsReading}
    board={awaitsReading ? <ReadingReview state={review} names={[]} /> : <p>tavle</p>}
  >
    <MessageList messages={messages} />
    <p />
    <textarea aria-label="Melding" />
  </TavlaLayout>
);

const toggle = () => screen.getByRole("button", { name: /^Samtalen \(|Tilbake til tavla/ });
const openDialog = () => document.querySelector("dialog[open]");

describe("a photo open while the board takes the screen", () => {
  it("stays in view with its way out, and gives focus to something in view when it closes", () => {
    const { rerender } = render(page({ empty: true }));
    const thumbnail = screen.getByRole("button", { name: "Vis bildet i full størrelse" });
    thumbnail.focus();
    fireEvent.click(thumbnail);
    expect(openDialog()).not.toBeNull();
    // Matteo's board arrives: the list of messages goes out of sight, the open photo must not go with it.
    rerender(page());
    expect(openDialog()).not.toBeNull();
    expect(openDialog()!.closest("[hidden], .tavla2")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Lukk" }));
    expect(openDialog()).toBeNull();
    expect(toggle()).toHaveFocus();
  });
});

describe("a photo open while the messages are redrawn", () => {
  it("stays open when the stored copy of the message replaces the page's own", () => {
    const view = (id: string) => <PhotoPreviewProvider>{page({ messages: [photo(id)] })}</PhotoPreviewProvider>;
    const { rerender } = render(view("local"));
    fireEvent.click(toggle());
    fireEvent.click(screen.getByRole("button", { name: "Vis bildet i full størrelse" }));
    rerender(view("stored"));
    expect(openDialog()).not.toBeNull();
    // The thumbnail it was opened from is gone: the same photo's new one gets the focus.
    fireEvent.click(screen.getByRole("button", { name: "Lukk" }));
    expect(screen.getByRole("button", { name: "Vis bildet i full størrelse" })).toHaveFocus();
  });
});

describe("a reading to approve while the board is out of sight", () => {
  it("can be reached from the history: the board opens at the review", () => {
    const { rerender } = render(page());
    fireEvent.click(toggle());
    expect(screen.queryByRole("button", { name: "Kontroller avlesningen" })).toBeNull();
    // The reading arrives behind the open history.
    rerender(page({ awaitsReading: true }));
    fireEvent.click(screen.getByRole("button", { name: "Kontroller avlesningen" }));
    frame();
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
    const asked = screen.getByRole("group", { name: "Stemmer avlesningen?" });
    expect(asked).toHaveFocus();
    expect(scrolledTo).toContain(asked);
    expect(screen.queryByRole("button", { name: "Kontroller avlesningen" })).toBeNull();
  });

  it("can be reached with the board folded away too", () => {
    render(page({ awaitsReading: true }));
    fireEvent.click(screen.getByRole("button", { name: "Skjul tavla" }));
    fireEvent.click(screen.getByRole("button", { name: "Kontroller avlesningen" }));
    frame();
    expect(screen.getByRole("button", { name: "Skjul tavla" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Stemmer avlesningen?" })).toHaveFocus();
  });
});

describe("the conversation's tab stop", () => {
  it("is on the element that scrolls, so Page Down moves the conversation", () => {
    const { container } = render(page());
    fireEvent.click(toggle());
    const region = screen.getByRole("region", { name: "Samtalen" });
    expect(region).toHaveAttribute("tabindex", "0");
    expect(region.className).toContain("overflow-y-auto");
    expect(container.querySelector(".tavla2-meldinger")).not.toHaveAttribute("tabindex");
  });

  it("is on the empty conversation's scrolling element too", () => {
    render(
      <TavlaLayout empty board={null}>
        <EmptyState onPromptClick={() => {}} onSendFromPhone={() => {}} />
        <p />
        <textarea aria-label="Melding" />
      </TavlaLayout>
    );
    const region = screen.getByRole("region", { name: "Samtalen" });
    expect(region).toHaveAttribute("tabindex", "0");
    expect(region.className).toContain("overflow-y-auto");
  });
});
