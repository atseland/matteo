// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { WaitingSteps } from "./WaitingSteps";

describe("the waiting steps", () => {
  it("list what is done, what happens now and what is left, and say how long it may take", () => {
    render(
      <WaitingSteps
        status={{
          busy: true,
          steps: [
            { id: "pensum", label: "Slo opp i pensum", state: "done", source: { id: "u", title: "Derivasjonsregler › Regler", kind: "teori", url: "https://ndla.no/x" } },
            { id: "cas", label: "Regner med CAS", state: "active" },
            { id: "svar", label: "Skriver svaret", state: "todo" },
          ],
        }}
      />
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByRole("link", { name: /Derivasjonsregler.*Teori/ }).getAttribute("href")).toBe("https://ndla.no/x");
    expect(screen.getByRole("status").textContent).toBe("Regner med CAS …");
    expect(screen.getAllByRole("listitem")[1].getAttribute("aria-current")).toBe("step");
    expect(screen.getByText(/opptil 40 sekunder/)).toBeTruthy();
  });
});
