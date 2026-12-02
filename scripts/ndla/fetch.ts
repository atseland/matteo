/**
 * Fetch a subject's curriculum from NDLA's open APIs into data/ndla/<slug>/.
 *
 *   npx tsx scripts/ndla/fetch.ts            (Matematikk R1)
 *
 * Saves raw API responses, so later steps can be rerun without the network:
 *   taxonomy.json          subject, topic tree and resources with ranks
 *   articles/<id>.json     article-api v2, Norwegian Bokmål
 *   concepts/<id>.json     concept-api, for concepts the articles refer to
 *   files/<article>/...    attached task sets and exams with solutions (Word
 *                          preferred over PDF, since its equations convert)
 *   files.json             manifest of the downloaded files
 *   grep.json              Udir LK20 competency goals and core elements
 *                          (with "builds on" relations) for the subject
 *
 * NDLA content is mostly CC BY-SA 4.0, but the license is set per article and
 * per embedded asset; it is kept in the raw data and must be honoured later.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "../env";

const API = "https://api.ndla.no";
const LANGUAGE = "nb";
const SUBJECT_ID = process.env.NDLA_SUBJECT ?? "urn:subject:1:734bd33b-da6d-49b0-bb34-c6df5b956f8e";
const SLUG = process.env.NDLA_SLUG ?? "r1";
const OUT = path.join(ROOT, "data/ndla", SLUG);
const CONCURRENCY = 4;
const UDIR = "https://data.udir.no/kl06/v201906";

// Teacher-facing material, not for students.
const SKIP_FILE_ARTICLES = new Set(["Årsplaner i matematikk"]);
// Formats the content step can turn into text, best first.
const FILE_PREFERENCE = ["docx", "odt", "pdf"];

class NotFound extends Error {}

async function getJson<T>(url: string, attempt = 1): Promise<T> {
  const res = await fetch(url, { headers: { accept: "application/json" } });
  if (res.ok) return res.json() as Promise<T>;
  if (res.status === 404) throw new NotFound(url);
  if (attempt < 4 && (res.status === 429 || res.status >= 500)) {
    await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    return getJson(url, attempt + 1);
  }
  throw new Error(`${res.status} ${url}`);
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const workers = Array.from({ length: limit }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return results;
}

type TaxonomyNode = {
  id: string;
  name: string;
  contentUri?: string | null;
  parentId?: string;
  rank?: number;
  relevanceId?: string;
  resourceTypes?: { id: string; name: string }[];
  url?: string;
};

const articleId = (contentUri?: string | null) =>
  contentUri?.startsWith("urn:article:") ? contentUri.slice("urn:article:".length) : null;

async function main() {
  await mkdir(path.join(OUT, "articles"), { recursive: true });
  await mkdir(path.join(OUT, "concepts"), { recursive: true });

  const q = `language=${LANGUAGE}`;
  const subject = await getJson<TaxonomyNode>(`${API}/taxonomy/v1/nodes/${SUBJECT_ID}?${q}`);
  const topics = await getJson<TaxonomyNode[]>(
    `${API}/taxonomy/v1/nodes/${SUBJECT_ID}/nodes?${q}&recursive=true`
  );
  const resources = await getJson<TaxonomyNode[]>(
    `${API}/taxonomy/v1/nodes/${SUBJECT_ID}/resources?${q}&recursive=true`
  );
  const pick = (n: TaxonomyNode) => ({
    id: n.id,
    name: n.name,
    articleId: articleId(n.contentUri),
    contentUri: n.contentUri ?? null,
    parentId: n.parentId ?? null,
    rank: n.rank ?? 0,
    relevance: n.relevanceId ?? null,
    resourceTypes: (n.resourceTypes ?? []).map((t) => t.name),
    url: n.url ?? null,
  });
  await writeFile(
    path.join(OUT, "taxonomy.json"),
    JSON.stringify(
      { fetchedAt: new Date().toISOString(), subject: pick(subject), topics: topics.map(pick), resources: resources.map(pick) },
      null,
      2
    )
  );
  console.log(`${subject.name}: ${topics.length} topics, ${resources.length} resources`);

  const ids = [
    ...new Set(
      [subject, ...topics, ...resources].map((n) => articleId(n.contentUri)).filter((id): id is string => !!id)
    ),
  ];
  const conceptIds = new Set<string>();
  const missing: string[] = [];
  let done = 0;
  await mapLimit(ids, CONCURRENCY, async (id) => {
    let article: { content?: { content: string }; conceptIds?: number[] };
    try {
      article = await getJson(`${API}/article-api/v2/articles/${id}?${q}&fallback=true`);
    } catch (error) {
      // Linked in the taxonomy but not published (or not public).
      if (error instanceof NotFound) return void missing.push(id);
      throw error;
    }
    await writeFile(path.join(OUT, "articles", `${id}.json`), JSON.stringify(article, null, 2));
    for (const c of article.conceptIds ?? []) conceptIds.add(String(c));
    // Inline concept embeds: <ndlaembed data-resource="concept" data-content-id="123">
    for (const m of (article.content?.content ?? "").matchAll(
      /data-resource="concept"[^>]*?data-content-id="(\d+)"|data-content-id="(\d+)"[^>]*?data-resource="concept"/g
    )) {
      conceptIds.add(m[1] ?? m[2]);
    }
    if (++done % 25 === 0) console.log(`  articles ${done}/${ids.length}`);
  });
  console.log(`  articles ${ids.length - missing.length}/${ids.length}`);
  if (missing.length) console.log(`  not available (404): ${missing.sort().join(", ")}`);
  await writeFile(path.join(OUT, "missing.json"), JSON.stringify(missing.sort(), null, 2));

  await mapLimit([...conceptIds], CONCURRENCY, async (id) => {
    try {
      const concept = await getJson(`${API}/concept-api/v1/concepts/${id}?${q}&fallback=true`);
      await writeFile(path.join(OUT, "concepts", `${id}.json`), JSON.stringify(concept, null, 2));
    } catch (error) {
      if (!(error instanceof NotFound)) throw error;
    }
  });
  console.log(`  concepts ${conceptIds.size}`);

  const articles = await Promise.all(
    ids
      .filter((id) => !missing.includes(id))
      .map(async (id) => JSON.parse(await readFile(path.join(OUT, "articles", `${id}.json`), "utf8")) as Article)
  );
  await fetchFiles(articles);
  await fetchGrep(articles);
  console.log(`Saved to ${path.relative(ROOT, OUT)}/`);
}

type Article = {
  id: number;
  title: { title: string };
  content: { content: string };
  grepCodes?: string[];
};

const attrs = (tag: string) =>
  Object.fromEntries([...tag.matchAll(/data-([a-z-_]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));

/**
 * Download attached files. Many articles offer the same document as Word and
 * PDF; keep one per title. Files that are printable copies of an article
 * (same title) are skipped, since the article itself is already fetched.
 */
async function fetchFiles(articles: Article[]) {
  const articleTitles = new Set(articles.map((a) => a.title.title.trim().toLowerCase()));
  const wanted: { articleId: number; article: string; title: string; type: string; url: string; file: string }[] = [];

  for (const article of articles) {
    if (SKIP_FILE_ARTICLES.has(article.title.title)) continue;
    const byTitle = new Map<string, { type: string; url: string }[]>();
    for (const m of article.content.content.matchAll(/<ndlaembed[^>]*data-resource="file"[^>]*>/g)) {
      const a = attrs(m[0]);
      if (!FILE_PREFERENCE.includes(a.type)) continue;
      const title = (a.title ?? "").trim();
      byTitle.set(title, [...(byTitle.get(title) ?? []), { type: a.type, url: a.url }]);
    }
    for (const [title, options] of byTitle) {
      const best = [...options].sort(
        (x, y) => FILE_PREFERENCE.indexOf(x.type) - FILE_PREFERENCE.indexOf(y.type)
      )[0];
      if (articleTitles.has(title.toLowerCase())) continue;
      const slug = title.toLowerCase().replace(/[^a-z0-9æøå]+/g, "-").replace(/^-|-$/g, "") || "fil";
      wanted.push({
        articleId: article.id,
        article: article.title.title,
        title,
        type: best.type,
        url: best.url,
        file: `files/${article.id}/${slug}.${best.type}`,
      });
    }
  }

  await mapLimit(wanted, CONCURRENCY, async (f) => {
    const res = await fetch(f.url);
    if (!res.ok) throw new Error(`${res.status} ${f.url}`);
    await mkdir(path.join(OUT, path.dirname(f.file)), { recursive: true });
    await writeFile(path.join(OUT, f.file), Buffer.from(await res.arrayBuffer()));
  });
  await writeFile(path.join(OUT, "files.json"), JSON.stringify(wanted, null, 2));
  console.log(`  files ${wanted.length} (${[...new Set(wanted.map((f) => f.type))].join(", ")})`);
}

type GrepItem = {
  kode: string;
  tittel: { tekst: { spraak: string; verdi: string }[] };
  beskrivelse?: { tekst: { spraak: string; verdi: string }[] };
  "tilhoerer-kompetansemaalsett"?: { kode: string; "url-data": string };
  "tilknyttede-kjerneelementer"?: { referanse: { kode: string } }[];
  "bygger-paa"?: { kode?: string; referanse?: { kode: string } }[];
};

const text = (t?: { tekst: { spraak: string; verdi: string }[] }) =>
  t?.tekst.find((x) => x.spraak === "default")?.verdi ?? t?.tekst[0]?.verdi ?? "";

/**
 * Resolve the articles' grep codes with Udir's API, and fetch the complete
 * competency goal set they belong to, so goals NDLA doesn't tag are included.
 */
async function fetchGrep(articles: Article[]) {
  const codes = new Set(articles.flatMap((a) => a.grepCodes ?? []));
  const url = (code: string) =>
    `${UDIR}/${code.startsWith("KE") ? "kjerneelementer-lk20" : "kompetansemaal-lk20"}/${code}`;
  const items = new Map<string, GrepItem>();
  await mapLimit([...codes], CONCURRENCY, async (code) => {
    if (!/^K[EM]\d+$/.test(code)) return;
    items.set(code, await getJson<GrepItem>(url(code)));
  });

  // The competency goal set used by most of the subject's goals.
  const sets = new Map<string, number>();
  for (const item of items.values()) {
    const set = item["tilhoerer-kompetansemaalsett"]?.["url-data"];
    if (set) sets.set(set, (sets.get(set) ?? 0) + 1);
  }
  const mainSet = [...sets].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (mainSet) {
    const set = await getJson<{ kompetansemaal?: { kode: string }[] }>(mainSet);
    await mapLimit(set.kompetansemaal ?? [], CONCURRENCY, async ({ kode }) => {
      if (!items.has(kode)) items.set(kode, await getJson<GrepItem>(url(kode)));
    });
  }

  const goals = [...items.values()]
    .sort((a, b) => a.kode.localeCompare(b.kode, "en", { numeric: true }))
    .map((item) => ({
      code: item.kode,
      kind: item.kode.startsWith("KE") ? "core-element" : "competency-goal",
      title: text(item.tittel),
      description: item.beskrivelse ? text(item.beskrivelse) : null,
      set: item["tilhoerer-kompetansemaalsett"]?.kode ?? null,
      coreElements: (item["tilknyttede-kjerneelementer"] ?? []).map((k) => k.referanse.kode),
      buildsOn: (item["bygger-paa"] ?? []).map((b) => b.referanse?.kode ?? b.kode).filter(Boolean),
      taggedByNdla: codes.has(item.kode),
    }));
  await writeFile(path.join(OUT, "grep.json"), JSON.stringify(goals, null, 2));
  console.log(`  grep ${goals.length} (${mainSet ? "set " + mainSet.split("/").pop() : "no set"})`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
