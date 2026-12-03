// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HeldQuestion } from "@/lib/client/held-question";
import { DemoLimitNotice } from "./DemoLimit";

const held = (guest: boolean): HeldQuestion => ({ text: "Hva gjør jeg nå?", limit: { scope: "student", limit: 15, guest } });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a guest with a question that wasn't sent", () => {
  it("can copy it before making an account, which starts empty", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const question = held(true);
    render(<DemoLimitNotice limit={question.limit} held={question} sources={[]} />);
    expect(screen.getByText(/En ny konto starter tom/)).toBeTruthy();
    const copy = screen.getByRole("button", { name: "Kopier spørsmålet" });
    // Before the way to the new account.
    expect(copy.compareDocumentPosition(screen.getByRole("link", { name: "Lag en konto" }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    fireEvent.click(copy);
    await waitFor(() => expect(screen.getByText(/^Kopiert/)).toBeTruthy());
    expect(writeText).toHaveBeenCalledWith("Hva gjør jeg nå?");
  });

  it("is told when it couldn't be copied", async () => {
    vi.stubGlobal("navigator", {});
    const question = held(true);
    render(<DemoLimitNotice limit={question.limit} held={question} sources={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Kopier spørsmålet" }));
    await waitFor(() => expect(screen.getByText(/Kunne ikke kopiere/)).toBeTruthy());
  });

  it("is not offered to a student with an account", () => {
    const question = held(false);
    render(<DemoLimitNotice limit={question.limit} held={question} sources={[]} />);
    expect(screen.queryByRole("button", { name: "Kopier spørsmålet" })).toBeNull();
  });
});
