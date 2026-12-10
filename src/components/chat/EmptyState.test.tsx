// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { EmptyState } from "./EmptyState";

afterEach(cleanup);

const empty = (guest?: boolean) => render(<EmptyState onPromptClick={() => {}} onSendFromPhone={() => {}} guest={guest} />);

describe("the empty conversation", () => {
  it("offers a student with an account to send a photo from the phone", () => {
    empty();
    expect(screen.getByRole("button", { name: "Send bilde fra mobilen" })).toBeInTheDocument();
    expect(screen.queryByText(/eksempelsamtaler/)).toBeNull();
  });

  it("tells a guest to add the photo here, since their phone can't open the conversation, and where the examples are", () => {
    empty(true);
    expect(screen.queryByRole("button", { name: "Send bilde fra mobilen" })).toBeNull();
    expect(screen.queryByText(/Ta bilde med mobilen/)).toBeNull();
    expect(screen.getByText("Ta bilde av utregningen med + ved skrivefeltet.")).not.toHaveClass("md:hidden");
    expect(screen.getByText(/Tre ferdige eksempelsamtaler/)).toBeInTheDocument();
  });
});
