/**
 * Convert fetched NDLA content (scripts/ndla/fetch.ts) to Markdown with LaTeX.
 *
 *   npx tsx scripts/ndla/convert.ts
 *
 * Needs pandoc 3, pinned in mise.toml (`PANDOC` overrides the command).
 * pandoc turns NDLA's MathML and Word equations into `$...$` / `$$...$$`.
 *
 * Output in data/ndla/<slug>/content/:
 *   articles/<id>.md   one file per article, YAML front matter + body
 *   files/<id>.md      attached task sets and exams (from Word/ODT)
 *   index.json         metadata for every converted document
 *
 * Collapsible blocks (<details>) are kept as explicit markers, since a tutor
 * must be able to tell a task from its solution:
 *
 *   [[details: Løsning]]
 *   ...
 *   [[/details]]
 */
import { execFile } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { parse, type HTMLElement } from "node-html-parser";
import { ROOT } from "../env";

const run = promisify(execFile);
const SLUG = process.env.NDLA_SLUG ?? "r1";
const DIR = path.join(ROOT, "data/ndla", SLUG);
const OUT = process.env.NDLA_OUT ? path.resolve(process.env.NDLA_OUT) : path.join(DIR, "content");
const PANDOC = (process.env.PANDOC ?? "pandoc").split(" ");
const NDLA_WEB = "https://ndla.no";

type Node = {
  id: string;
  name: string;
  articleId: string | null;
  parentId: string | null;
  rank: number;
  resourceTypes: string[];
  url: string | null;
};
type Taxonomy = { subject: Node; topics: Node[]; resources: Node[] };
type Article = {
  id: number;
  title: { title: string };
  content: { content: string };
  introduction?: { introduction: string };
  copyright: {
    license: { license: string; url?: string };
    creators?: { type: string; name: string }[];
    rightsholders?: { type: string; name: string }[];
  };
  grepCodes?: string[];
  tags?: { tags: string[] };
  updated: string;
};
type FileEntry = { articleId: number; article: string; title: string; type: string; url: string; file: string };

export type DocMeta = {
  id: string;
  kind: "article" | "file";
  title: string;
  /** Topic path from the subject down, e.g. ["Potenser og logaritmer", "Logaritmer"]. */
  path: string[];
  /** "Fagstoff", "Oppgave", "Emne", "Eksamen", "Eksamensløsning" or "Oppgavesett". */
  type: string;
  grepCodes: string[];
  tags: string[];
  license: string;
  authors: string[];
  source: string;
  updated: string | null;
  chars: number;
  file: string;
};

const MARKDOWN = "gfm+tex_math_dollars-raw_html";

async function pandoc(
  input: string,
  from: string,
  { to = MARKDOWN, filePath }: { to?: string; filePath?: string } = {}
): Promise<string> {
  const [cmd, ...pre] = PANDOC;
  const args = [
    ...pre,
    "-f",
    from,
    "-t",
    to,
    ...(to === MARKDOWN ? ["--wrap=none"] : ["--mathml"]),
    ...(filePath ? [filePath] : []),
  ];
  const child = run(cmd, args, { maxBuffer: 64 * 1024 * 1024 });
  if (!filePath) {
    child.child.stdin?.end(input);
  }
  const { stdout } = await child;
  return stdout;
}

const attr = (el: HTMLElement, name: string) => el.getAttribute(`data-${name}`)?.trim() ?? "";
const decode = (s: string) =>
  s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, "&");
const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const MATH_FUNCTIONS = new Set([
  "sin", "cos", "tan", "cot", "lg", "ln", "log", "lim", "max", "min", "exp", "det", "mod", "arcsin", "arccos", "arctan",
]);

/** Replace NDLA's custom elements with plain HTML that pandoc understands. */
function prepareHtml(html: string): string {
  // Split inline code (<code>plt.</code><code>show</code>) breaks Markdown code spans.
  const root = parse(html.replace(/<\/code>(\s*)<code>/g, "$1"), { comment: false });

  for (const details of root.querySelectorAll("details")) {
    const summary = details.querySelector("summary");
    const label = summary?.text.trim() || "Detaljer";
    summary?.remove();
    details.replaceWith(
      `<div><p>[[details: ${escapeHtml(label)}]]</p>${details.innerHTML}<p>[[/details]]</p></div>`
    );
  }

  // NDLA sometimes wraps a formula in a second <math> without xmlns, which
  // makes pandoc read it as plain text. Unwrap, and make every <math> MathML.
  for (let outer = findNestedMath(root); outer; outer = findNestedMath(root)) {
    outer.replaceWith(outer.querySelector("math")!.toString());
  }
  for (const math of root.querySelectorAll("math")) {
    math.setAttribute("xmlns", "http://www.w3.org/1998/Math/MathML");
  }
  // Words written as identifiers (<mi>og</mi>, <mi>hypotenus</mi>) would render
  // as italic variables; make them text.
  for (const mi of root.querySelectorAll("mi")) {
    const word = mi.text.trim();
    if (/^[a-zæøå]{2,}$/.test(word) && !MATH_FUNCTIONS.has(word)) {
      mi.replaceWith(`<mtext>${escapeHtml(word)}</mtext>`);
    }
  }

  // Line breaks that end a paragraph or sit in a table cell, and empty
  // paragraphs, become stray "\" lines or break tables.
  for (const br of root.querySelectorAll("td br, th br, h1 br, h2 br, h3 br, h4 br")) br.remove();
  for (const p of root.querySelectorAll("p")) {
    while (p.lastChild?.nodeType === 1 && (p.lastChild as HTMLElement).tagName === "BR") {
      p.lastChild.remove();
    }
    if (!p.text.trim() && !p.querySelector("math, ndlaembed, img")) p.remove();
  }
  for (const code of root.querySelectorAll("code")) {
    if (!code.text.trim()) code.remove();
  }

  for (const embed of root.querySelectorAll("ndlaembed")) {
    const resource = attr(embed, "resource");
    const caption = attr(embed, "caption");
    const title = attr(embed, "title");
    let replacement = "";
    switch (resource) {
      case "image": {
        if (attr(embed, "is-decorative") === "true") break;
        const text = [attr(embed, "alt"), caption].filter(Boolean).join(" — ");
        if (text) replacement = `<p>[Bilde: ${escapeHtml(text)}]</p>`;
        break;
      }
      case "brightcove": {
        // The player URL, so the tutor can offer the video as a link: "[Video: Kjerneregelen | https://…]".
        const player = `https://players.brightcove.net/${attr(embed, "account")}/${attr(embed, "player") || "default"}_default/index.html?videoId=${attr(embed, "videoid")}`;
        const name = (caption || title || "uten tittel").replace(/\s+/g, " ").trim();
        replacement = `<p>[Video: ${escapeHtml(name)} | ${escapeHtml(player)}]</p>`;
        break;
      }
      case "h5p":
      case "iframe":
      case "external": {
        const host = attr(embed, "url").includes("geogebra") ? "GeoGebra" : "uten tittel";
        replacement = `<p>[Interaktivt innhold: ${escapeHtml(title || caption || host)}]</p>`;
        break;
      }
      case "file":
        replacement = `<p>[Fil: ${escapeHtml(title)} (${escapeHtml(attr(embed, "type"))})]</p>`;
        break;
      case "code-block": {
        const language = attr(embed, "code-format") || "python";
        const code = decode(attr(embed, "code-content")).replace(/−/g, "-");
        replacement = `<pre><code class="language-${escapeHtml(language)}">${escapeHtml(code)}</code></pre>`;
        break;
      }
      case "uu-disclaimer":
      case "content-link":
      case "concept":
      case "symbol":
        // Inline wrappers: keep what they contain.
        replacement = embed.innerHTML;
        break;
      default:
        // related-content and unknown embeds carry no text.
        break;
    }
    embed.replaceWith(replacement);
  }

  // GitHub Markdown can't hold tables with merged or multi-block cells;
  // pandoc writes "[TABLE]" and drops them. Turn those into lists of rows.
  for (const table of root.querySelectorAll("table")) {
    if (isSimpleTable(table)) continue;
    const caption = table.querySelector("caption")?.innerHTML;
    const rows = table.querySelectorAll("tr").map((tr) => {
      const cells = tr.querySelectorAll("th, td").map((cell) => `<div>${cell.innerHTML}</div>`);
      return `<li>${cells.join("")}</li>`;
    });
    table.replaceWith(`${caption ? `<p><strong>${caption}</strong></p>` : ""}<ul>${rows.join("")}</ul>`);
  }
  return root.toString();
}

function findNestedMath(root: HTMLElement): HTMLElement | undefined {
  return root.querySelectorAll("math").find((m) => m.querySelector("math"));
}

const BLOCK_TAGS = "p + p, ul, ol, table, h1, h2, h3, h4, h5, h6, div, pre, blockquote";

function isSimpleTable(table: HTMLElement): boolean {
  if (table.querySelector("table")) return false;
  return table.querySelectorAll("th, td").every((cell) => {
    if (Number(cell.getAttribute("colspan") ?? 1) > 1 || Number(cell.getAttribute("rowspan") ?? 1) > 1) {
      return false;
    }
    return !cell.querySelector(BLOCK_TAGS) && cell.querySelectorAll("p").length <= 1;
  });
}

/**
 * Word equations carry spacing that KaTeX can't parse: `\mspace` (amsmath
 * only) and explicit spaces (`\ `) at the edges, which break once trimmed.
 */
function tidyTex(tex: string): string {
  let out = tex
    .replace(/\\mspace\{([^}]*)\}/g, "\\mkern$1")
    // Word writes multiplication dots as bullets.
    .replace(/\\bullet\b/g, "\\cdot")
    // Horizontal line extension (⎯) used as a minus sign.
    .replace(/⎯/g, "-")
    // Word function names swallow what follows: "\lg{7 + 1)}" means "\lg 7 + 1)".
    .replace(/\\(lg|ln|log|sin|cos|tan)\{([^{}]*)\}/g, (match, fn: string, arg: string) =>
      /[=<>+\-)(]/.test(arg) ? `\\${fn} ${arg}` : match
    );
  // A trailing `\ ` may already have lost its space, leaving a lone backslash.
  for (let prev = ""; prev !== out; ) {
    prev = out;
    out = out.replace(/^(?:\s|\\ |~)+/, "").replace(/(?:\s|\\ |~)+$/, "").replace(/(?<!\\)\\$/, "");
  }
  return out;
}

/**
 * Normalize pandoc's GitHub-style output: math to `$...$` / `$$...$$` (the
 * only delimiters the app renders), unescape the bracket markers, and drop
 * leftover blank lines.
 */
function tidyMarkdown(md: string): string {
  return md
    .replace(
      /^([ \t]*)``` math[ \t]*\n([\s\S]*?)\n[ \t]*```/gm,
      (_, indent: string, tex: string) => `${indent}$$\n${indent}${tidyTex(tex)}\n${indent}$$`
    )
    // Multi-line formulas (matrices, aligned steps) are blocks in practice.
    .replace(/\$`([^`]*?)`\$/g, (_, tex: string) =>
      tex.includes("\n") ? `\n\n$$\n${tidyTex(tex)}\n$$\n\n` : `$${tidyTex(tex)}$`
    )
    .replace(/\\\[\\\[/g, "[[")
    .replace(/\\\]\\\]/g, "]]")
    .replace(/\\\[(Bilde|Video|Interaktivt innhold|Fil): /g, "[$1: ")
    .replace(/(\[(?:Bilde|Video|Interaktivt innhold|Fil): [^\n]*?)\\\]/g, "$1]")
    .replace(/(\[Video: [^\n]*?) \\\| (https:)/g, "$1 | $2")
    .replace(/^[ \t]*\\[ \t]*$/gm, "")
    // Odd parts are math or code, even parts prose.
    .split(/(\$\$[\s\S]*?\$\$|\$[^$\n]+\$|`[^`\n]*`)/)
    .map((part, i, parts) => {
      if (i % 2) return part;
      // Undo escapes pandoc adds for list-like "a)" and for "<", ">".
      let prose = part.replace(/\\([<>)])/g, "$1");
      // Keep a space between inline math and the word after it ("$t$ sekunder").
      if (i > 0 && /^\$[^$]/.test(parts[i - 1]) && /^[A-Za-zÆØÅæøå]/.test(prose)) prose = ` ${prose}`;
      return prose;
    })
    .join("")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function frontMatter(meta: Omit<DocMeta, "chars" | "file">): string {
  const yaml = (v: unknown) => JSON.stringify(v);
  return [
    "---",
    `id: ${yaml(meta.id)}`,
    `title: ${yaml(meta.title)}`,
    `path: ${yaml(meta.path)}`,
    `type: ${yaml(meta.type)}`,
    `grepCodes: ${yaml(meta.grepCodes)}`,
    `license: ${yaml(meta.license)}`,
    `authors: ${yaml(meta.authors)}`,
    `source: ${yaml(meta.source)}`,
    "---",
    "",
  ].join("\n");
}

function fileType(title: string): string {
  const t = title.toLowerCase();
  if (/løsning|losning|fasit/.test(t)) return "Eksamensløsning";
  if (/eksamen|eksempel/.test(t)) return "Eksamen";
  return "Oppgavesett";
}

/**
 * Which attachments to convert. Exams before 2021 follow the previous
 * curriculum (LK06), and their equations are MathType images that pandoc
 * can't read. Task sets are printable copies of exercises in the articles.
 */
function shouldConvert(entry: FileEntry): boolean {
  if (entry.type === "pdf") return false; // equations can't be recovered from PDF text
  if (fileType(entry.title) === "Oppgavesett") return false;
  const year = Number(entry.title.match(/\b(20\d\d)\b/)?.[1]);
  return !year || year >= 2021;
}

async function main() {
  const taxonomy: Taxonomy = JSON.parse(await readFile(path.join(DIR, "taxonomy.json"), "utf8"));
  const missing = new Set<string>(JSON.parse(await readFile(path.join(DIR, "missing.json"), "utf8")));
  const files: FileEntry[] = JSON.parse(await readFile(path.join(DIR, "files.json"), "utf8"));

  await rm(OUT, { recursive: true, force: true });
  await mkdir(path.join(OUT, "articles"), { recursive: true });
  await mkdir(path.join(OUT, "files"), { recursive: true });

  const nodes = new Map([taxonomy.subject, ...taxonomy.topics].map((n) => [n.id, n]));
  const topicPath = (parentId: string | null): string[] => {
    const out: string[] = [];
    for (let n = parentId ? nodes.get(parentId) : undefined; n && n.id !== taxonomy.subject.id; ) {
      out.unshift(n.name);
      n = n.parentId ? nodes.get(n.parentId) : undefined;
    }
    return out;
  };

  // One entry per article; a resource listed under several topics keeps its first placement.
  const placements = new Map<string, { node: Node; path: string[]; type: string }>();
  for (const topic of taxonomy.topics) {
    if (topic.articleId) {
      placements.set(topic.articleId, { node: topic, path: [...topicPath(topic.parentId), topic.name], type: "Emne" });
    }
  }
  for (const res of taxonomy.resources) {
    if (!res.articleId || placements.has(res.articleId)) continue;
    const type = res.resourceTypes.includes("Oppgave") ? "Oppgave" : "Fagstoff";
    placements.set(res.articleId, { node: res, path: topicPath(res.parentId), type });
  }

  const index: DocMeta[] = [];

  for (const [articleId, placement] of placements) {
    if (missing.has(articleId)) continue;
    const article: Article = JSON.parse(await readFile(path.join(DIR, "articles", `${articleId}.json`), "utf8"));
    const intro = article.introduction?.introduction ? `<p>${article.introduction.introduction}</p>` : "";
    const body = tidyMarkdown(await pandoc(prepareHtml(intro + article.content.content), "html"));
    if (!body) continue; // topic pages that are only a heading

    const meta = {
      id: `ndla-${articleId}`,
      kind: "article" as const,
      title: article.title.title,
      path: placement.node === undefined ? [] : placement.path,
      type: placement.type,
      grepCodes: article.grepCodes ?? [],
      tags: article.tags?.tags ?? [],
      license: article.copyright.license.license,
      authors: (article.copyright.creators ?? []).map((c) => c.name),
      source: placement.node.url ? `${NDLA_WEB}${new URL(placement.node.url, NDLA_WEB).pathname}` : `${NDLA_WEB}/article/${articleId}`,
      updated: article.updated,
    };
    const file = `articles/${articleId}.md`;
    await writeFile(path.join(OUT, file), `${frontMatter(meta)}# ${meta.title}\n\n${body}\n`);
    index.push({ ...meta, chars: body.length, file });
  }
  console.log(`articles: ${index.length}`);

  let converted = 0;
  for (const entry of files) {
    if (!shouldConvert(entry)) continue;
    const parent = placements.get(String(entry.articleId));
    // Via HTML, so Word documents get the same table and math clean-up as articles.
    const html = await pandoc("", entry.type, { to: "html5", filePath: path.join(DIR, entry.file) });
    const md = tidyMarkdown(await pandoc(prepareHtml(html), "html"))
      // Reference lists and appendices at the end are noise for a tutor.
      .replace(/\n#+\s*(Kilder|Vedlegg)\b[\s\S]*$/i, "")
      .trim();
    if (!md) continue;
    const id = `ndla-file-${path.basename(entry.file, path.extname(entry.file))}-${entry.articleId}`;
    // Files inherit the license of the article they are attached to.
    const parentArticle = index.find((d) => d.id === `ndla-${entry.articleId}`);
    const meta: Omit<DocMeta, "chars" | "file"> = {
      id,
      kind: "file",
      title: entry.title,
      path: parent?.path ?? [],
      type: fileType(entry.title),
      grepCodes: [],
      tags: [],
      license: parentArticle?.license ?? "",
      authors: parentArticle?.authors ?? [],
      source: entry.url,
      updated: null,
    };
    const file = `files/${id}.md`;
    await writeFile(path.join(OUT, file), `${frontMatter(meta)}# ${meta.title}\n\n${md}\n`);
    index.push({ ...meta, chars: md.length, file });
    converted++;
  }
  console.log(`files: ${converted} of ${files.length} (skipped PDFs, task sets, exams before 2021)`);

  await writeFile(path.join(OUT, "index.json"), JSON.stringify(index, null, 2));
  const total = index.reduce((sum, d) => sum + d.chars, 0);
  console.log(`total: ${index.length} documents, ${(total / 1000).toFixed(0)}k characters`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
