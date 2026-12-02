import { describe, expect, it } from "vitest";
import { overlap, parseSolutionDocument } from "./solutions";

describe("parseSolutionDocument", () => {
  it("files answers by part and task, numbering subtasks in order", () => {
    const parts = parseSolutionDocument(
      [
        "# Løsning eksamen våren 2022",
        "# Del 1 – uten hjelpemidler – 1 time",
        "## Oppgave 1",
        "Deriver funksjonene.",
        "1.  $f(x) = x^3$",
        "Løsning",
        "$f'(x) = 3x^2$",
        "2.  $g(x) = e^{2x}$",
        "### Løsning",
        "$g'(x) = 2e^{2x}$, med en liste:",
        "1.  første steg",
        "# Del 2 – med hjelpemidler",
        "# Oppgave 1",
        "Løs likningen $e^x = 2$.",
        "**Løsning:**",
        "$x = \\ln 2$",
      ].join("\n")
    );
    expect(parts.map((p) => [p.task, p.subtask])).toEqual([
      ["del-1/oppgave-1", 1],
      ["del-1/oppgave-1", 2],
      ["del-2/oppgave-1", null],
    ]);
    expect(parts[1]).toMatchObject({ question: "2.  $g(x) = e^{2x}$", solution: "$g'(x) = 2e^{2x}$, med en liste:\n1.  første steg" });
    expect(parts[2].solution).toBe("$x = \\ln 2$");
  });
});

describe("overlap", () => {
  it("tells the same task apart from another", () => {
    const exam = "Løs likningen $\\mathrm{e}^{2x} - \\mathrm{e}^{x} = 2$";
    expect(overlap("Løs likningen $$ e^{2x} - e^{x} = 2 $$", exam)).toBeGreaterThan(0.5);
    expect(overlap("Bestem grenseverdien når x går mot 3", exam)).toBeLessThan(0.3);
  });
});
