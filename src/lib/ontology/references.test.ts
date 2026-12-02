import { describe, expect, it } from "vitest";
import { approvalFingerprint } from "./graph";
import { linkReferences } from "./references";
import { segmentDocument, withContext, type Unit } from "./segment";
import type { Annotation } from "./schema";

const doc = (id: string, title: string, body: string) =>
  segmentDocument(`---\nid: "${id}"\ntitle: "${title}"\ntype: "Oppgave"\n---\n# ${title}\n\n${body}\n`);

/** The units of `docs` with their references, the way the corpus loader gives them. */
function corpus(...docs: ReturnType<typeof doc>[]): Map<string, Unit> {
  const refs = linkReferences(docs);
  return new Map(docs.flatMap((d) => d.units).map((u) => [u.id, { ...u, ...refs.get(u.id) }]));
}

describe("linkReferences", () => {
  it("links an earlier task and its subtask by number, and the context shows it", () => {
    const units = corpus(
      doc(
        "ndla-1",
        "Funksjoner",
        "## Oppgave 2\n\nTabellen viser vannstand.\n\na) Finn toppunktet.\n\ng) Skriv kode som tegner grafen.\n\n## Oppgave 3\n\nTemperatur gjennom et døgn.\n\ne) Bruk programmet i oppgave 2 g) som utgangspunkt."
      )
    );
    const unit = units.get("ndla-1#oppgave-3/e")!;
    expect(unit.refers).toEqual(["ndla-1#oppgave-2/g"]);
    const { text } = withContext(unit, units);
    expect(text).toContain("[Viser til: Oppgave 2 › g)]");
    expect(text).toContain("Skriv kode som tegner grafen.");
    expect(text).toContain("Tabellen viser vannstand."); // the referenced subtask's task, so it can be read alone
    expect(text).not.toContain("Finn toppunktet."); // but not the other subtasks of that task
  });

  it("links earlier subtasks by letter, but not later ones", () => {
    const units = corpus(
      doc("ndla-1", "T", "## Oppgave 1\n\na) Deriver f.\n\nb) Bruk svaret i a) og d) til å skissere grafen.\n\nd) Finn vendepunktet.")
    );
    expect(units.get("ndla-1#oppgave-1/b")!.refers).toEqual(["ndla-1#oppgave-1/a"]);
  });

  it("links a numbered example on another page by its title, and reports a page that isn't here", () => {
    const theory = doc("ndla-2", "Eksponentiallikninger", "## Hva er en eksponentiallikning?\n\n### Eksempel 2\n\nBeløpet dobles.");
    const page = doc(
      "ndla-3",
      "Ulikheter",
      "## Eksempel 1\n\nI eksempel 2 på siden Eksponentiallikninger fant vi doblingstiden.\n\n## Eksempel 2\n\nSom i eksempel 4 på siden Logaritmer."
    );
    const units = corpus(theory, page);
    expect(units.get("ndla-3#eksempel-1")!.refers).toEqual(["ndla-2#hva-er-en-eksponentiallikning/eksempel-2"]);
    expect(units.get("ndla-3#eksempel-2")!.dangling).toEqual(["eksempel 4"]);
  });

  it("finds the previous example, not the one the unit stands in", () => {
    const units = corpus(
      doc(
        "ndla-4",
        "Deriverbarhet",
        "## Eksempel 1. Diskontinuerlig funksjon\n\n$$f(x)$$\n\n## Det første kravet\n\nTekst.\n\n## Eksempel 2. Knekkpunkt\n\nEn knekk.\n\n### Grafisk betraktning\n\nDa får vi den samme situasjonen som i det forrige eksempelet."
      )
    );
    expect(units.get("ndla-4#eksempel-2-knekkpunkt/grafisk-betraktning")!.refers).toEqual([
      "ndla-4#eksempel-1-diskontinuerlig-funksjon",
    ]);
  });

  it("leaves an example written out in the unit itself alone", () => {
    const units = corpus(doc("ndla-5", "T", "## Intro\n\nTekst.\n\n## Omvendt\n\n$$g(6) = 3$$\n\nI eksempelet ovenfor var det enkelt."));
    expect(units.get("ndla-5#omvendt")!.refers).toBeUndefined();
  });

  it("links a program far above, but treats a figure the text has lost as dangling", () => {
    const units = corpus(
      doc(
        "ndla-6",
        "Pyplot",
        "## Graftegning\n\n```python\nplot(x, y)\n```\n\n## Forklaring\n\nTekst.\n\n## Punkter\n\nSkriv linjene inn i programmet ovenfor.\n\n## Utforsk\n\n![Graf](a.png)\n\n## Videre\n\nPå figuren under ser du grafen. Dra i punktet på figuren over."
      )
    );
    expect(units.get("ndla-6#punkter")!.refers).toEqual(["ndla-6#graftegning"]);
    const lost = units.get("ndla-6#videre")!;
    expect(lost.refers).toEqual([]);
    expect(lost.dangling).toEqual(["figuren under", "figuren over"]);
  });

  it("ignores pointers onwards and a task label on its own line", () => {
    const units = corpus(
      doc("ndla-7", "T", "## Teori\n\nI eksempel 5 skal vi se mer på dette.\n\n## Eksempel 5\n\nTekst.\n\n## \n\nOppgave 5\n\nLøs likningen.")
    );
    for (const unit of units.values()) expect(unit.refers ?? [], unit.id).toEqual([]);
    for (const unit of units.values()) expect(unit.dangling ?? [], unit.id).toEqual([]);
  });

  it("makes an approval stale when the referenced text changes", () => {
    const build = (code: string) =>
      corpus(doc("ndla-1", "T", `## Oppgave 2\n\na) ${code}\n\n## Oppgave 3\n\na) Bruk programmet i oppgave 2 a).`));
    const annotation: Annotation = { unit: "ndla-1#oppgave-3/a", role: "exercise", targets: ["x"], uses: [], misconceptions: [] };
    const print = (units: Map<string, Unit>) => approvalFingerprint(annotation, units.get(annotation.unit)!, units);
    expect(print(build("Skriv et program."))).not.toBe(print(build("Skriv et annet program.")));
  });
});
