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

  it("returns null when the content isn't here", async () => {
    expect(await loadCorpus(contentDirs("/nonexistent", "r1"))).toBeNull();
  });
});
