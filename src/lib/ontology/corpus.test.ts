import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { contentDirs, loadCorpus } from "./corpus";
import { annotatable } from "./segment";

const md = (id: string, title: string, type: string, body: string) =>
  `---\nid: "${id}"\ntitle: "${title}"\ntype: "${type}"\n---\n# ${title}\n\n${body}\n`;

describe("loadCorpus", () => {
  it("keeps NDLA's copy of an exam we have from Udir out of annotation", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "corpus-"));
    const [, files, exams] = contentDirs(root, "r1");
    await mkdir(files, { recursive: true });
    await mkdir(exams, { recursive: true });
    await writeFile(path.join(exams, "udir-r1-v22.md"), md("udir-r1-v22", "Eksamen R1 våren 2022", "Eksamen", "## Oppgave 1\nRegn."));
    await writeFile(path.join(files, "a.md"), md("ndla-file-eksamen-våren-2022-1", "Eksamen våren 2022", "Eksamen", "## Oppgave 1\nRegn."));
    await writeFile(path.join(files, "b.md"), md("ndla-file-eksamen-høsten-2021-1", "Eksamen høsten 2021", "Eksamen", "## Oppgave 1\nRegn."));

    const { units, errors } = (await loadCorpus(contentDirs(root, "r1")))!;
    expect(errors).toEqual([]);
    const why = (id: string) => annotatable(units.get(id)!, units);
    expect(why("ndla-file-eksamen-våren-2022-1#oppgave-1")).toBe("is a copy of udir-r1-v22; annotate that");
    expect(why("udir-r1-v22#oppgave-1")).toBeNull();
    // An exam we only have from NDLA stays in.
    expect(why("ndla-file-eksamen-høsten-2021-1#oppgave-1")).toBeNull();
  });

  it("leaves out the pages the source list excludes, and reports a listed page that isn't there", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "corpus-"));
    const [articles] = contentDirs(root, "r1");
    await mkdir(articles, { recursive: true });
    await writeFile(path.join(articles, "1.md"), md("ndla-1", "Om faget", "Fagstoff", "Her er faget."));
    const exclude = new Map([
      ["ndla-1", "Om faget"],
      ["ndla-2", "Årsplaner"],
    ]);
    const { units, errors } = (await loadCorpus(contentDirs(root, "r1"), exclude))!;
    expect(annotatable(units.get("ndla-1#intro")!, units)).toBe("is not teaching material: Om faget");
    expect(errors).toEqual(["sources.yaml excludes ndla-2, which isn't in the content"]);
  });

  it("files NDLA's worked solutions under the matching Udir exam tasks", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "corpus-"));
    const [, files, exams] = contentDirs(root, "r1");
    await mkdir(files, { recursive: true });
    await mkdir(exams, { recursive: true });
    await writeFile(
      path.join(exams, "udir-r1-v22.md"),
      md(
        "udir-r1-v22",
        "Eksamen R1 våren 2022",
        "Eksamen",
        "# Del 1\n\n## Oppgave 1\n\nDeriver funksjonene.\n\na) $f(x) = x^3 + 2x$\n\nb) $g(x) = x \\cdot e^{2x}$\n\n## Oppgave 2\n\nLøs likningen $e^x = 5$."
      )
    );
    await writeFile(
      path.join(files, "s.md"),
      md(
        "ndla-file-løsning-eksamen-våren-2022-1",
        "Løsning eksamen våren 2022",
        "Eksamensløsning",
        [
          "# Del 1 – uten hjelpemidler",
          "## Oppgave 1",
          "Deriver funksjonene.",
          "1.  $f(x) = x^3 + 2x$",
          "Løsning",
          "$f'(x) = 3x^2 + 2$",
          "2.  $g(x) = x \\cdot e^{2x}$",
          "Løsning",
          "$g'(x) = (1 + 2x)e^{2x}$",
          "## Oppgave 2",
          "Bestem grenseverdien når x går mot 3.",
          "1.  Første del",
          "Løsning",
          "Svar 1.",
          "2.  Andre del",
          "Løsning",
          "Svar 2.",
        ].join("\n\n")
      )
    );
    const { units, warnings } = (await loadCorpus(contentDirs(root, "r1")))!;
    expect(units.get("udir-r1-v22#del-1/oppgave-1/a")!.solutions).toEqual(["NDLA løsningsforslag:\n\n$f'(x) = 3x^2 + 2$"]);
    expect(units.get("udir-r1-v22#del-1/oppgave-1/b")!.solutions).toEqual(["NDLA løsningsforslag:\n\n$g'(x) = (1 + 2x)e^{2x}$"]);
    // The exam's task 2 is something else, with no subtasks: its answers aren't filed.
    expect(units.get("udir-r1-v22#del-1/oppgave-2")!.solutions).toEqual([]);
    expect(warnings).toEqual([
      "ndla-file-løsning-eksamen-våren-2022-1: 2 answers filed under udir-r1-v22; tasks not matched: del-1/oppgave-2",
    ]);
  });

  it("returns null when the content isn't here", async () => {
    expect(await loadCorpus(contentDirs("/nonexistent", "r1"))).toBeNull();
  });
});
