import { describe, expect, it } from "vitest";
import { annotatable, segmentDocument, slugify, UNIT_ID, withContext, type Unit } from "./segment";

const doc = (id: string, title: string, body: string, type = "Oppgave") =>
  `---\nid: "${id}"\ntitle: "${title}"\ntype: "${type}"\n---\n# ${title}\n\n${body}`;
const byId = (units: Unit[]) => new Map(units.map((u) => [u.id, u]));

describe("slugify", () => {
  it("drops points, part descriptions and math, and folds Norwegian letters", () => {
    expect(slugify("Oppgave 4 (4 poeng)")).toBe("oppgave-4");
    expect(slugify("Del 1 – uten hjelpemidler")).toBe("del-1");
    expect(slugify("Bevis for brøkregelen")).toBe("bevis-for-brokregelen");
    expect(slugify("Skjæring med $x$-aksen")).toBe("skjaering-med-aksen");
  });
});

describe("segmentDocument", () => {
  it("splits an exercise page into tasks and subtasks, holding back solutions and hints", () => {
    const md = doc(
      "ndla-1",
      "Kjerneregelen",
      [
        "Øv på kjerneregelen.",
        "## Oppgave 1",
        "Deriver.",
        "[[details: Tips til oppgavene]]",
        "Finn kjernen.",
        "[[/details]]",
        "a) $f(x) = (4x-1)^2$",
        "[[details: Løsning]]",
        "$f'(x) = 8(4x-1)$",
        "[[/details]]",
        "b) $f(x) = \\sqrt{x}$",
        "[[details: Forklaring]]",
        "Roten er en potens.",
        "[[/details]]",
      ].join("\n")
    );
    const { units } = segmentDocument(md);
    expect(units.map((u) => [u.id, u.kind])).toEqual([
      ["ndla-1#intro", "section"],
      ["ndla-1#oppgave-1", "task"],
      ["ndla-1#oppgave-1/a", "subtask"],
      ["ndla-1#oppgave-1/b", "subtask"],
    ]);
    const [, task, a, b] = units;
    expect(task.hints).toEqual(["Finn kjernen."]);
    expect(a.text).toBe("a) $f(x) = (4x-1)^2$");
    expect(a.solutions).toEqual(["$f'(x) = 8(4x-1)$"]);
    // "Forklaring" answers the subtask too, so it is held back.
    expect(b.text).toBe("b) $f(x) = \\sqrt{x}$");
    expect(b.solutions).toEqual(["Roten er en potens."]);
  });

  it("nests exam tasks under their part and ignores # inside code blocks", () => {
    const md = doc(
      "udir-r1-v24",
      "Eksamen R1 våren 2024",
      [
        "# Del 1 – uten hjelpemidler",
        "## Oppgave 1 (2 poeng)",
        "Deriver $f(x) = x^2$.",
        "# Del 2 – med hjelpemidler",
        "## Oppgave 1 (6 poeng)",
        "```python",
        "# a) not a subtask, and not a heading",
        "```",
        "a) Lag en modell.",
      ].join("\n")
    );
    const ids = segmentDocument(md).units.map((u) => u.id);
    expect(ids).toEqual(["udir-r1-v24#del-1/oppgave-1", "udir-r1-v24#del-2/oppgave-1", "udir-r1-v24#del-2/oppgave-1/a"]);
  });

  it("keeps ids unique when a heading repeats, also against a real heading with the same number", () => {
    const md = doc("ndla-2", "T", "## Eksempel\nen\n## Eksempel\nto\n## Eksempel 2\ntre");
    expect(segmentDocument(md).units.map((u) => u.path)).toEqual(["eksempel", "eksempel-2", "eksempel-2-2"]);
  });

  it("reads a subtask as part of its whole task, so shared data after it is included", () => {
    // Like V24 del 2 oppgave 5: the table comes after b), but a) needs it.
    const md = doc(
      "udir-r1-v24",
      "E",
      [
        "## Oppgave 5",
        "Tabellen viser antall biler.",
        "[[details: Tips]]",
        "Tegn.",
        "[[/details]]",
        "a) Lag en modell.",
        "b) Vurder modellen.",
        "| År | 2010 |",
        "|---|---|",
        "| El. | 2 |",
      ].join("\n")
    );
    const { units } = segmentDocument(md);
    const a = units.find((u) => u.path === "oppgave-5/a")!;
    expect(a.parent).toBe("udir-r1-v24#oppgave-5");
    const context = withContext(a, byId(units));
    expect(context.text).toContain("| El. | 2 |");
    expect(context.text).not.toContain("Vurder modellen");
    expect(context.focus).toBe("a) Lag en modell.");
    expect(context.hints).toEqual(["Tegn."]);
  });

  it("leaves out later subtasks' questions, which can give away the answer", () => {
    // Like NDLA 29871: 2c starts by stating what 2b asks the student to find.
    const md = doc(
      "ndla-12",
      "T",
      ["## Oppgave 2", "Gitt $f(x) = \\frac{1}{x-1}$.", "a) Finn $f(0)$.", "b) Hva skjer når $x = 1$?", "c) Siden $f$ er udefinert i $x = 1$, …"].join("\n")
    );
    const { units } = segmentDocument(md);
    const text = withContext(units.find((u) => u.path === "oppgave-2/b")!, byId(units)).text;
    expect(text).toContain("a) Finn $f(0)$.");
    expect(text).not.toContain("udefinert");
  });

  it("treats every details block as an answer except hints and reference material", () => {
    const md = doc(
      "ndla-3",
      "T",
      [
        "## Oppgave 1",
        "a) Lag en eske.",
        "[[details: Delvis fasit]]",
        "Volumet er 5 196 cm³.",
        "[[/details]]",
        "🤔 Tenk over: hva betyr det?",
        "  [[details: Forklaring]]",
        "  Det betyr noe.",
        "  [[/details]]",
        "[[details: Hva var en median, igjen?]]",
        "Den midterste verdien.",
        "[[/details]]",
      ].join("\n")
    );
    const a = segmentDocument(md).units.find((u) => u.path === "oppgave-1/a")!;
    expect(a.solutions).toEqual(["Volumet er 5 196 cm³.", "Det betyr noe."]);
    expect(a.text).not.toMatch(/5 196|betyr noe/);
    expect(a.text).toContain("Den midterste verdien.");
  });

  it("splits one answer covering several subtasks", () => {
    const md = doc(
      "ndla-4",
      "T",
      ["## Oppgave 1", "a) Første.", "b) Andre.", "[[details: Løsning]]", "a)\\", "$x = 1$", "b)\\", "$x = 2$", "[[/details]]"].join("\n")
    );
    const { units } = segmentDocument(md);
    expect(units.find((u) => u.path === "oppgave-1/a")!.solutions).toEqual(["$x = 1$"]);
    expect(units.find((u) => u.path === "oppgave-1/b")!.solutions).toEqual(["$x = 2$"]);
  });

  it("files a 'Løsninger' section under the tasks it answers and hides the rest", () => {
    const md = doc(
      "ndla-5",
      "T",
      [
        "## Oppgave 1",
        "a) Første.",
        "b) Andre.",
        "## Løsninger",
        "Her er løsningene.",
        "[[details: Oppgave 1]]",
        "a)\\",
        "$1$",
        "b)\\",
        "$2$",
        "[[/details]]",
      ].join("\n")
    );
    const { units } = segmentDocument(md);
    expect(units.find((u) => u.path === "oppgave-1/b")!.solutions).toEqual(["$2$"]);
    const rest = units.find((u) => u.path === "losninger")!;
    expect(rest.hidden).toBe(true);
    expect(rest.text).toBe("Her er løsningene.");
  });

  it("keeps a worked example whole and visible, but files a task's solution heading as its answer", () => {
    const md = doc(
      "ndla-6",
      "T",
      ["## Eksempel 1", "Regn ut.", "### Løsning", "Slik gjør vi det.", "## Oppgave 1", "Regn ut.", "### Løsning", "Svaret er 3."].join("\n")
    );
    const { units } = segmentDocument(md);
    expect(units.find((u) => u.path === "eksempel-1")).toMatchObject({
      hidden: false,
      text: "Regn ut.\n**Løsning**\nSlik gjør vi det.",
    });
    expect(units.find((u) => u.path === "oppgave-1")).toMatchObject({ text: "Regn ut.", solutions: ["Svaret er 3."] });
  });

  it("keeps an answer marked a)–e) whole when it belongs to a later subtask (a program's printout)", () => {
    // Like NDLA 30259 1h: "Løs a)–e) med Python", answered by one program whose printout is marked a)–e).
    const md = doc(
      "ndla-8",
      "T",
      [
        "## Oppgave 1",
        "a) Første.",
        "b) Andre.",
        "h) Løs a) og b) med Python.",
        "[[details: Løsning]]",
        "```python",
        'print("a) 3")',
        "```",
        "a) Svaret er 3.",
        "b) Svaret er 4.",
        "[[/details]]",
      ].join("\n")
    );
    const { units } = segmentDocument(md);
    expect(units.find((u) => u.path === "oppgave-1/h")!.solutions).toHaveLength(1);
    expect(units.find((u) => u.path === "oppgave-1/a")!.solutions).toEqual([]);
  });

  it("holds back a block describing a program, since it answers a 'Tenk over'", () => {
    const md = doc("ndla-9", "T", ["Hva gjør programmet?", "[[details: Beskrivelse av programmet]]", "Det halverer steglengden.", "[[/details]]"].join("\n"));
    const [intro] = segmentDocument(md).units;
    expect(intro.text).toBe("Hva gjør programmet?");
    expect(intro.solutions).toEqual(["Det halverer steglengden."]);
  });

  it("files textbook-numbered answers ('4.1 for hånd') under the task, keeping the method", () => {
    const md = doc(
      "ndla-10",
      "T",
      [
        "## Oppgave 1",
        "a) Første.",
        "b) Andre.",
        "## Løsninger",
        "[[details: 4.1 for hånd]]",
        "a)\\",
        "$1$",
        "b)\\",
        "$2$",
        "[[/details]]",
        "[[details: 4.1 med CAS]]",
        "a)\\",
        "$1$",
        "b)\\",
        "$2$",
        "[[/details]]",
        "[[details: 4.7]]",
        "Ingen oppgave 7.",
        "[[/details]]",
      ].join("\n")
    );
    const { units, orphanSolutions } = segmentDocument(md);
    expect(units.find((u) => u.path === "oppgave-1/a")!.solutions).toEqual(["for hånd:\n\n$1$", "med CAS:\n\n$1$"]);
    expect(orphanSolutions).toBe(1);
  });

  it("reads numbered subtasks in exam files", () => {
    const md = doc("ndla-file-eksamen", "E", ["## Oppgave 1", "Deriver.", "1.  $f(x) = x^2$", "2.  $g(x) = e^x$"].join("\n"), "Eksamen");
    expect(segmentDocument(md).units.map((u) => u.path)).toEqual(["oppgave-1", "oppgave-1/1", "oppgave-1/2"]);
    // In other documents a numbered list is just a list.
    const other = doc("ndla-11", "T", ["## Oppgave 1", "1.  Gjør dette.", "2.  Så dette."].join("\n"));
    expect(segmentDocument(other).units.map((u) => u.path)).toEqual(["oppgave-1"]);
  });

  it("hides a whole solution document", () => {
    const md = doc("ndla-file-løsning-eksamen-høsten-2023-26718", "L", "## Oppgave 1\nSvaret er 3.", "Eksamensløsning");
    const { units } = segmentDocument(md);
    expect(units.every((u) => u.hidden)).toBe(true);
    // Source ids keep their Norwegian letters, and annotations accept them.
    expect(units.every((u) => UNIT_ID.test(u.id))).toBe(true);
  });

  it("gives text after a subtask's answer to the next subtask, and keeps it from earlier ones", () => {
    // Like NDLA 30483 oppgave 5: after b)'s answer, new measurements introduce c).
    const md = doc(
      "ndla-16",
      "T",
      [
        "## Oppgave 5",
        "Uke 1–8.",
        "a) Finn en modell.",
        "[[details: Løsning]]",
        "Eksponentiell.",
        "[[/details]]",
        "b) Vurder modellen.",
        "[[details: Løsning]]",
        "Den holder ikke.",
        "[[/details]]",
        "Hun målte 4 uker til.",
        "| Uke | 12 |",
        "c) Finn en ny modell.",
        "d) Tegn den.",
      ].join("\n")
    );
    const { units } = segmentDocument(md);
    const context = (l: string) => withContext(units.find((u) => u.path === `oppgave-5/${l}`)!, byId(units));
    expect(context("a").text).not.toContain("| Uke | 12 |");
    expect(context("b").focus).toBe("b) Vurder modellen.");
    expect(context("c").focus).toBe("Hun målte 4 uker til.\n| Uke | 12 |\nc) Finn en ny modell.");
    expect(context("d").text).toContain("| Uke | 12 |");
  });

  it("gives a new premise after a finished question to the next subtask, also without an answer between", () => {
    // Like H25 del 2 oppgave 4 and V22 del 2 oppgave 7.
    const md = doc(
      "udir-r1-h25",
      "E",
      [
        "## Oppgave 4",
        "Ina går tur.",
        "a) Forklar at parameterframstillingen",
        "",
        "$$x = 1200s$$",
        "",
        "gir linja.",
        "",
        "Hele turen tar $20$ minutter.",
        "",
        "b) Bestem posisjonen etter $5$ minutter.",
        "",
        "Tabell: målinger.",
        "",
        "| t | 1 |",
      ].join("\n"),
      "Eksamen"
    );
    const { units } = segmentDocument(md);
    const context = (l: string) => withContext(units.find((u) => u.path === `oppgave-4/${l}`)!, byId(units));
    // A lowercase continuation and the formula stay with a); the new sentence goes to b).
    expect(context("a").focus).toBe("a) Forklar at parameterframstillingen\n\n$$x = 1200s$$\n\ngir linja.");
    expect(context("b").focus).toMatch(/^Hele turen tar \$20\$ minutter\.\n\nb\) Bestem/);
    // Captions and tables after the last subtask stay with it, and are shared back.
    expect(context("b").focus).toContain("| t | 1 |");
    expect(context("a").text).toContain("| t | 1 |");
  });

  it("asks for annotations on subtasks, not on their task or on exam instructions", () => {
    const md = doc("udir-r1-v23", "E", ["Eksamenstiden er 5 timer.", "## Oppgave 1", "Gitt $f$.", "a) Deriver $f$."].join("\n"), "Eksamen");
    const { units } = segmentDocument(md);
    const why = (path: string) => annotatable(units.find((u) => u.path === path)!, byId(units));
    expect(why("intro")).toMatch(/exam instructions/);
    expect(why("oppgave-1")).toMatch(/has subtasks/);
    expect(why("oppgave-1/a")).toBeNull();
  });

  it("gives a task under a worked example the example's premises, not its worked solutions", () => {
    // Like NDLA 31049 eksempel 2: "### Oppgave: Løs oppgaven med CAS" after a graphical and an algebraic solution.
    const md = doc(
      "ndla-17",
      "T",
      ["## Eksempel 2", "Høyden er $h(x)$.", "### Grafisk løsning", "Vi tegner.", "### Algebraisk løsning", "Vi deriverer.", "### Oppgave", "Løs oppgaven med CAS."].join("\n")
    );
    const { units } = segmentDocument(md);
    const task = units.find((u) => u.path === "eksempel-2/oppgave")!;
    const text = withContext(task, byId(units)).text;
    expect(text).toBe("Høyden er $h(x)$.\n\nLøs oppgaven med CAS.");
  });

  it("treats an interactive resource the text only names as missing content in a task", () => {
    const md = doc("ndla-18", "T", ["## Teori", "[Interaktivt innhold: Utforsk grafen]", "## Oppgave 3", "Finn uttrykket til grafen.", "[Interaktivt innhold: Grafen]"].join("\n"));
    const { units } = segmentDocument(md);
    expect(annotatable(units.find((u) => u.path === "teori")!, byId(units))).toBeNull();
    expect(annotatable(units.find((u) => u.path === "oppgave-3")!, byId(units))).toMatch(/missing content/);
  });

  it("gives an answer marked 'c) og d)' to both subtasks", () => {
    // Like NDLA 32406 oppgave 2.
    const md = doc(
      "ndla-13",
      "T",
      ["## Oppgave 2", "a) A.", "b) B.", "c) C.", "d) D.", "[[details: Løsning]]", "a)", "$1$", "b)", "$2$", "c) og d)", "$3$", "[[/details]]"].join("\n")
    );
    const { units } = segmentDocument(md);
    const solutions = (l: string) => units.find((u) => u.path === `oppgave-2/${l}`)!.solutions;
    expect([solutions("a"), solutions("b"), solutions("c"), solutions("d")]).toEqual([["$1$"], ["$2$"], ["$3$"], ["$3$"]]);
  });

  it("files every way of solving a worked example under the example", () => {
    // Like NDLA 47334: "Løsning uten hjelpemidler", "Grafisk løsning" and "Løsning med CAS" side by side.
    const md = doc(
      "ndla-14",
      "T",
      ["## Monotoni", "### Et eksempel", "Drøft $f$.", "#### Løsning uten hjelpemidler", "Regn.", "#### Grafisk løsning", "Tegn.", "#### Løsning med CAS", "Bruk CAS."].join("\n")
    );
    const { units } = segmentDocument(md);
    expect(units.map((u) => u.path)).toEqual(["monotoni/et-eksempel"]);
    expect(units[0].text).toContain("Bruk CAS.");
  });

  it("reads a number standing alone before its formula as a subtask in exam files", () => {
    const md = doc("ndla-file-eksamen-2", "E", ["## Oppgave 2", "Skriv enklere.", "1.  ", "    $$", "    \\frac{2}{x}", "    $$", "2.  $\\ln(4x)$"].join("\n"), "Eksamen");
    expect(segmentDocument(md).units.map((u) => u.path)).toEqual(["oppgave-2", "oppgave-2/1", "oppgave-2/2"]);
  });

  it("says why a unit can't be annotated", () => {
    const md = doc(
      "ndla-15",
      "T",
      ["## Oppgave 1", "a) Regn.", "## Oppgave 2", "Bestem grenseverdien.", "![](media/image1.wmf)", "## Oppgave 3", "Regn ut $2+2$."].join("\n")
    );
    const { units } = segmentDocument(md);
    const why = (path: string) => annotatable(units.find((u) => u.path === path)!, byId(units));
    expect(why("oppgave-1")).toMatch(/no text of its own/);
    expect(why("oppgave-1/a")).toBeNull();
    expect(why("oppgave-2")).toMatch(/missing content/);
    expect(why("oppgave-3")).toBeNull();
  });
});

describe("teaching material", () => {
  const url = "https://players.brightcove.net/1/p_default/index.html?videoId=2";
  const units = (body: string, type = "Fagstoff") => byId(segmentDocument(doc("ndla-9", "Kjerneregelen", body, type)).units);
  const why = (all: Map<string, Unit>, id: string) => annotatable(all.get(`ndla-9#${id}`)!, all);

  it("keeps a video's link out of the text, and offers a film section as a link instead", () => {
    const all = units(
      `## Regelen\n\nTekst om regelen.\n\n[Video: Kjerneregelen forklart | ${url}]\n\n## Film: Kjerneregelen\n\nI filmen under får du en gjennomgang av eksempel 1.\n\n[Video: Eksempel 1 | ${url}]`
    );
    const rule = all.get("ndla-9#regelen")!;
    expect(rule.text).toBe("Tekst om regelen.\n\n[Video: Kjerneregelen forklart]");
    expect(rule.videos).toEqual([{ title: "Kjerneregelen forklart", url }]);
    expect(why(all, "regelen")).toBeNull();
    expect(all.get("ndla-9#film-kjerneregelen")!.videos).toEqual([{ title: "Eksempel 1", url }]);
    expect(why(all, "film-kjerneregelen")).toBe("is a video; the tutor offers it as a link");
  });

  it("leaves out downloads, page navigation, topic pages and decorative photos", () => {
    const page = units(
      "Øv på kjerneregelen. Nederst på siden kan du laste ned oppgavene.\n\n## Oppgave 1\n\n[Bilde: Laptop og eple. Foto.]\n\nDeriver $(2x+1)^3$.\n\n## Nedlastbare filer\n\n[Fil: Kjerneregelen (pdf)]",
      "Oppgave"
    );
    expect(why(page, "intro")).toBe("only says what the page holds");
    expect(why(page, "nedlastbare-filer")).toBe("is a list of files to download");
    expect(page.get("ndla-9#oppgave-1")!.text).toBe("Deriver $(2x+1)^3$.");
    const topic = units("Her lærer du å derivere sammensatte funksjoner.", "Emne");
    expect(why(topic, "intro")).toBe("is a topic page that only leads to other pages");
    // An opening that teaches something stays.
    expect(why(units("Når en funksjon er satt sammen av to funksjoner, bruker vi kjerneregelen."), "intro")).toBeNull();
  });
});
