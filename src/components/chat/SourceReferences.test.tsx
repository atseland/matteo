// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { MessageSource } from "@/lib/repo/conversations";
import { plainTitle, shortSources, SourceReferences } from "./SourceReferences";

const source = (id: string, title: string, kind: string, url: string | null = `https://ndla.no/${id}`): MessageSource => ({
  id,
  title,
  kind,
  url,
});

describe("SourceReferences", () => {
  it("strips markdown and a trailing colon from titles", () => {
    expect(plainTitle("Hva gjør vi når eksponenten er en funksjon av *x*?")).toBe("Hva gjør vi når eksponenten er en funksjon av x?");
    expect(plainTitle("**Eksempel**:")).toBe("Eksempel");
  });

  it("shows the topic and the kind, each once, at most three", () => {
    const shown = shortSources([
      source("1", "Kjerneregelen › Eksempel 1", "eksempel"),
      source("2", "Kjerneregelen › Eksempel 2", "eksempel"),
      source("3", "Kjerneregelen", "teori"),
      source("4", "Utforsking av grenseverdier › Presis definisjon av grenseverdi", "teori"),
      source("5", "Den deriverte › Prøv selv", "oppgave"),
    ]);
    expect(shown.map((s) => `${s.title} · ${s.kind}`)).toEqual([
      "Kjerneregelen · Eksempel",
      "Kjerneregelen · Teori",
      "Utforsking av grenseverdier · Teori",
    ]);
    expect(shown[0].path).toBe("Kjerneregelen › Eksempel 1");
  });

  it("drops a source whose page is already listed", () => {
    expect(shortSources([source("1", "A", "teori", "https://ndla.no/x"), source("2", "B", "oppgave", "https://ndla.no/x")])).toHaveLength(1);
  });

  it("links to NDLA with the short title as the link's name", () => {
    const { getAllByRole } = render(<SourceReferences sources={[source("1", "Kjerneregelen › Eksempel 1", "eksempel")]} />);
    const [link] = getAllByRole("link");
    expect(link.textContent).toBe("Kjerneregelen · Eksempel");
    expect(link.getAttribute("href")).toBe("https://ndla.no/1");
  });
});
