/**
 * Render every formula in the converted content with KaTeX, the renderer the
 * app uses, and report the ones that fail.
 *
 *   npx tsx scripts/ndla/check-math.ts [--verbose]
 *   npx tsx scripts/ndla/check-math.ts path/to/file.md ...   (only these files)
 */
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import katex from "katex";
import { ROOT } from "../env";

const SLUG = process.env.NDLA_SLUG ?? "r1";
const CONTENT = process.env.NDLA_OUT ? path.resolve(process.env.NDLA_OUT) : path.join(ROOT, "data/ndla", SLUG, "content");
const verbose = process.argv.includes("--verbose");

/** Display math first, then inline math outside it. Mirrors the app's delimiters. */
export function extractMath(md: string): { tex: string; display: boolean }[] {
  const out: { tex: string; display: boolean }[] = [];
  const withoutDisplay = md.replace(/\$\$([\s\S]+?)\$\$/g, (_, tex: string) => {
    out.push({ tex, display: true });
    return " ";
  });
  for (const m of withoutDisplay.matchAll(/(?<![\\$])\$(?!\s)([^$\n]+?)(?<!\s)\$/g)) {
    out.push({ tex: m[1], display: false });
  }
  return out;
}

function renderAll(file: string, md: string, failures: { file: string; tex: string; error: string }[]): number {
  const formulas = extractMath(md);
  for (const { tex, display } of formulas) {
    try {
      katex.renderToString(tex, { displayMode: display, throwOnError: true, strict: "ignore" });
    } catch (error) {
      failures.push({ file, tex, error: (error as Error).message.split("\n")[0] });
    }
  }
  return formulas.length;
}

/** `check-math.ts file.md ...` checks only the given Markdown files. */
async function checkFiles(files: string[]) {
  const failures: { file: string; tex: string; error: string }[] = [];
  let total = 0;
  for (const file of files) total += renderAll(file, await readFile(file, "utf8"), failures);
  console.log(`formulas: ${total}, failing: ${failures.length}`);
  for (const f of failures) console.log(`${f.file}\n  ${f.tex}\n  ${f.error}`);
  if (failures.length) process.exitCode = 1;
}

async function main() {
  const files = process.argv.slice(2).filter((a) => a.endsWith(".md"));
  if (files.length) return checkFiles(files);

  const failures: { file: string; tex: string; error: string }[] = [];
  let total = 0;
  for (const dir of ["articles", "files"]) {
    for (const name of await readdir(path.join(CONTENT, dir))) {
      const file = `${dir}/${name}`;
      const md = await readFile(path.join(CONTENT, file), "utf8");
      for (const { tex, display } of extractMath(md)) {
        total++;
        try {
          katex.renderToString(tex, { displayMode: display, throwOnError: true, strict: "ignore" });
        } catch (error) {
          failures.push({ file, tex, error: (error as Error).message.split("\n")[0] });
        }
      }
    }
  }

  const byError = new Map<string, number>();
  for (const f of failures) {
    const key = f.error.replace(/at position \d+.*/, "").replace(/'.*?'/g, "'…'").slice(0, 90);
    byError.set(key, (byError.get(key) ?? 0) + 1);
  }
  console.log(`formulas: ${total}, failing: ${failures.length} (${((failures.length / total) * 100).toFixed(2)}%)`);
  for (const [error, count] of [...byError].sort((a, b) => b[1] - a[1]).slice(0, 15)) {
    console.log(`  ${String(count).padStart(4)}  ${error}`);
  }
  if (verbose) for (const f of failures) console.log(`${f.file}\n  ${f.tex}\n  ${f.error}`);
  await writeFile(path.join(CONTENT, "math-failures.json"), JSON.stringify(failures, null, 2));

  // Lost math: compare formulas in each article's source with the Markdown.
  // pandoc may merge adjacent formulas, so only large drops are flagged.
  const lost: string[] = [];
  for (const name of await readdir(path.join(CONTENT, "articles"))) {
    const id = path.basename(name, ".md");
    const source = JSON.parse(await readFile(path.join(CONTENT, "..", "articles", `${id}.json`), "utf8"));
    const html: string = (source.introduction?.introduction ?? "") + source.content.content;
    const expected = [...html.matchAll(/<math\b[^>]*>([\s\S]*?)<\/math>/g)].filter((m) =>
      /<m[ion]\b/.test(m[1])
    ).length;
    const md = await readFile(path.join(CONTENT, "articles", name), "utf8");
    const found = extractMath(md).length;
    if (expected >= 5 && found < expected * 0.8) lost.push(`${id}: ${found}/${expected}`);
  }
  const tables = (
    await Promise.all(
      ["articles", "files"].map(async (dir) =>
        Promise.all(
          (await readdir(path.join(CONTENT, dir))).map(async (n) =>
            (await readFile(path.join(CONTENT, dir, n), "utf8")).includes("[TABLE]") ? `${dir}/${n}` : null
          )
        )
      )
    )
  )
    .flat()
    .filter(Boolean);
  console.log(`articles with lost math (<80% of source formulas): ${lost.length}${lost.length ? ` — ${lost.join(", ")}` : ""}`);
  console.log(`documents with dropped tables ([TABLE]): ${tables.length}${tables.length ? ` — ${tables.join(", ")}` : ""}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
