/**
 * A sample of annotations for the teacher to review before approving them: each unit with what the student sees, the
 * nodes it was given, and the command to approve. Written to data/review/ (gitignored: it quotes the exams).
 *
 *   npm run kg:review                       30 unapproved annotations, random
 *   npm run kg:review -- --n 50 --seed 7
 *   npm run kg:review -- --doc udir-r1-v24  all of one document
 *
 * Approve the ones that are right with `npm run ontology:check -- --stamp <unit id>...`; fix the others in
 * ontology/r1/annotations.yaml first.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "../env";
import { unitTitle } from "../../src/lib/kg/build";
import { approvalFingerprint } from "../../src/lib/ontology/graph";
import { loadOntology } from "../../src/lib/ontology/load";
import { withContext } from "../../src/lib/ontology/segment";

const SUBJECT = "r1";

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at === -1 ? undefined : process.argv[at + 1];
}

/** A small seeded generator, so a sample can be drawn again. */
function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

async function main() {
  const ontology = await loadOntology(ROOT, SUBJECT);
  const corpus = ontology.corpus;
  if (!corpus) throw new Error("the content isn't here");
  const label = new Map(ontology.nodes.map((n) => [n.id, n.label]));
  const names = (ids: string[]) => ids.map((id) => `${label.get(id) ?? id} \`${id}\``).join(", ") || "–";

  const doc = arg("--doc");
  const n = Number(arg("--n") ?? 30);
  const seed = Number(arg("--seed") ?? Date.now() % 100000);
  let pool = ontology.annotations.filter((a) => {
    const unit = corpus.units.get(a.unit);
    return unit && a.fingerprint !== approvalFingerprint(a, unit, corpus.units);
  });
  if (doc) pool = pool.filter((a) => a.unit.startsWith(`${doc}#`));
  else {
    const next = random(seed);
    pool = pool
      .map((a) => ({ a, r: next() }))
      .sort((x, y) => x.r - y.r)
      .slice(0, n)
      .map(({ a }) => a)
      .sort((x, y) => x.unit.localeCompare(y.unit));
  }

  const sections = pool.map((a, i) => {
    const unit = corpus.units.get(a.unit)!;
    const docInfo = corpus.docs.get(a.unit.split("#")[0]);
    const { text, focus } = withContext(unit, corpus.units);
    const source = docInfo?.source.startsWith("https://") ? ` ([NDLA](${docInfo.source}))` : "";
    const shown =
      text === focus
        ? focus
        : `${focus}\n\n<details><summary>Det eleven ser i tillegg</summary>\n\n${text.replace(focus, "*(oppgaven over)*")}\n\n</details>`;
    return `## ${i + 1}. ${unitTitle(unit, docInfo)}${source}

\`${a.unit}\` · ${a.role}

${shown}

- **Mål:** ${names(a.targets)}
- **Bruker:** ${names(a.uses)}
- **Typiske feil:** ${names(a.misconceptions)}
`;
  });

  const ids = pool.map((a) => a.unit).join(" ");
  const out = path.join(ROOT, "data/review", `annotations-${doc ?? `seed-${seed}`}.md`);
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(
    out,
    `# Gjennomgang av merkinger

${pool.length} merkinger som ikke er godkjent${doc ? `, fra ${doc}` : `, trukket tilfeldig (seed ${seed})`}. For hver: stemmer målet, er det eleven trenger underveis med, og er de typiske feilene sannsynlige her?

Godkjenn de som stemmer (rett de andre i \`ontology/r1/annotations.yaml\` først):

\`\`\`sh
npm run ontology:check -- --stamp ${ids}
\`\`\`

${sections.join("\n")}`
  );
  console.log(`Wrote ${path.relative(ROOT, out)} (${pool.length} annotations)`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
