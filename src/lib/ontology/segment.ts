/**
 * Split a converted Markdown document (NDLA or a transcribed exam) into units:
 * sections, tasks and subtasks. A unit is what an annotation points at and,
 * later, what retrieval returns, so its id must be stable and readable:
 *
 *   ndla-32147#oppgave-1/a        subtask a) of "## Oppgave 1"
 *   udir-r1-v24#del-1/oppgave-4/b  subtask b) of "## Oppgave 4 (4 poeng)" under "# Del 1 – uten hjelpemidler"
 *   ndla-26804#kjerneregelen/eksempel-1
 *   ndla-26804#intro              text before the first heading
 *
 * Answers are taken out of the visible text so a tutor can hold them back.
 * NDLA hides them in three ways, and all three are handled:
 * - a [[details: …]] block after a task or a "Tenk over" question
 *   (Løsning, Fasit, Svar, Forklaring, …; hints and reference blocks are the exceptions)
 * - a "Løsninger" section with one block per task
 * - a whole document of solutions (type "Eksamensløsning")
 */
import { createHash } from "node:crypto";
import { isAllowedVideoUrl } from "../video-hosts";

export type UnitKind = "section" | "task" | "subtask";

export type Unit = {
  /** `<document id>#<path>` */
  id: string;
  path: string;
  kind: UnitKind;
  /** For a subtask: the id of its task, which holds the shared text (data, figures, instructions). */
  parent?: string;
  /** For a task under a section (a worked example, a theory section): that section, whose premises the task uses. */
  section?: string;
  /** For a worked example with its ways of solving merged in: the text before the first of them (the premises). */
  premise?: string;
  /** Heading texts from the document root down, for display. */
  headings: string[];
  text: string;
  solutions: string[];
  hints: string[];
  /** Solution material as a whole (a solution document or section): never shown to the student as content. */
  hidden: boolean;
  /** Part of the content is missing from the text, such as math that only exists as an image without a description. */
  incomplete: boolean;
  /** The document's type from its front matter ("Oppgave", "Fagstoff", "Eksamen", …). */
  docType: string;
  /** Set by the corpus loader when the same task exists in a better source (NDLA's copy of a Udir exam). */
  duplicateOf?: string;
  /** NDLA videos in the unit, with the player link: offered to the student as links, not read as text. */
  videos?: Video[];
  /**
   * Why the unit isn't teaching material, when it isn't: a topic page, a list of downloads, a video, page navigation,
   * or a page the subject's source list excludes. It stays in the content (ids, references) but isn't annotated or
   * retrieved.
   */
  excluded?: string;
  /** Set by the corpus loader: units this one points at ("the program in 2 g)"), which the student sees with it. */
  refers?: string[];
  /** Set by the corpus loader: references to something the student sees that couldn't be linked. */
  dangling?: string[];
};

export type Video = { title: string; url: string };

export type SegmentedDocument = {
  id: string;
  title: string;
  type: string;
  units: Unit[];
  /** Answers in a "Løsninger" section that couldn't be filed under a task. They stay hidden, but nobody can get them. */
  orphanSolutions: number;
  /** For exams: which sitting it is, "r1-h22" for autumn 2022, so copies of the same exam can be recognised. */
  examKey: string | null;
  /** Where the document comes from and on what terms, from its front matter. */
  source: string;
  license: string;
  authors: string[];
};

/** Unit ids as `segmentDocument` makes them: the source's document id (lowercase, may contain æøå), `#`, an ASCII path. */
export const UNIT_ID = /^[\p{Ll}\p{N}-]+#[a-z0-9]+(?:[/-][a-z0-9]+)*$/u;

const HINT_LABEL = /^tips\b/i;
/** Details blocks that are reference material, not answers. Everything else in a details block is an answer. */
const KEEP_LABEL =
  /^(vis innhold|vis (første|andre|tredje) kvadratsetning|definisjonen|hva var|du kan kopiere|kilde|kommentarer til koden)/i;
/** A top-level section of answers ("## Løsninger"). */
const SOLUTION_HEADING = /^(løsning|løsninger|løsningsforslag|fasit)\b/i;
/** A heading that names a way of solving ("Løsning med CAS", "Grafisk løsning") inside a task or a worked example. */
const SOLUTION_VARIANT_HEADING = /(^|\s)løsning(er|sforslag)?\b|^fasit\b/i;
/** An image with no description: whatever it shows (often a formula, in older Word files) is lost to the reader. */
const UNDESCRIBED_IMAGE = /!\[\s*\]\(/;
/** An interactive resource (GeoGebra, H5P) that the conversion could only name. In a task it often is the task. */
const INTERACTIVE = /\[Interaktivt innhold:/;
const SOLUTION_DOCUMENT_TYPES = new Set(["Eksamensløsning"]);
const TASK_SLUG = /^(oppgave|sporsmal)(-\d+[a-z]?)?$/;
const SUBTASK_LINE = /^([a-z])\)(?:\\|\s|$)/;
/** One or more subtask markers at the start of a line in an answer: "a)", "c) og d)", "a), b)". */
const SUBTASK_MARKERS = /^([a-z])\)((?:\s*(?:,|og|&)\s*[a-z]\))*)(?:\\|\s|$)/;
/** NDLA's exam files number their subtasks as a list ("1.  $f(x) = …$"). Only used in documents of these types. */
const NUMBERED_SUBTASK_LINE = /^(\d{1,2})\.(?:\s+\S|\s*$)/;
const NUMBERED_SUBTASK_TYPES = new Set(["Eksamen"]);
/** A solution block labelled with a textbook number, "4.1 for hånd" or "4.10": task 1 or 10 in this document. */
const NUMBERED_LABEL = /^\d+\.(\d+)\b\s*(.*)$/;
/** A video as the conversion writes it: "[Video: Kjerneregelen | https://players.brightcove.net/…]". */
const VIDEO = /\[Video: ([^\]\n|]*?)(?: \| (https:\/\/[^\]\s]+))?\]/g;
/** A photo with only a description ("[Bilde: Laptop og eple. Foto.]"): decoration, noise to a reader of the text. */
const PHOTO_LINE = /^\[Bilde: [^\]\n]*\bFoto\.\]\s*$/gm;
/** Pages that only lead to other pages. */
const NAVIGATION_TYPES = new Set(["Emne"]);
const DOWNLOAD_HEADING = /^nedlastbare\b/i;
const VIDEO_HEADING = /^(film|video)\b/i;
/** The opening of an exercise page that only says what the page holds ("Her finner du oppgaver til …", "Øv på …"). */
const NAVIGATION_INTRO =
  /^(Her finner du|Her får du|Her kan du (laste ned|jobbe|øve)|Øv på|Tren på|I disse oppgavene|På denne (oppgavesida|sida)|Til disse oppgavene|Oppgavene skal løses)\s/;
const NAVIGATION_HEADING = /^om oppgavene$/i;
const DETAILS_OPEN = /^\s*\[\[details:\s*(.*?)\]\]\s*$/;
const DETAILS_CLOSE = /^\s*\[\[\/details\]\]\s*$/;

/** "Del 1 – uten hjelpemidler" -> "del-1", "Oppgave 4 (4 poeng)" -> "oppgave-4". ASCII only. */
export function slugify(heading: string): string {
  return heading
    .replace(/\s+[–—-]\s+.*$/, "")
    .replace(/\([^)]*\)/g, "")
    .replace(/\$[^$]*\$/g, "")
    .toLowerCase()
    .replace(/æ/g, "ae")
    .replace(/ø/g, "o")
    .replace(/å/g, "a")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function frontMatter(md: string): { fields: Record<string, string>; lists: Record<string, string[]>; body: string } {
  const match = md.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!match) return { fields: {}, lists: {}, body: md };
  const fields: Record<string, string> = {};
  const lists: Record<string, string[]> = {};
  for (const line of match[1].split("\n")) {
    const field = line.match(/^(\w+):\s*"(.*)"\s*$/);
    if (field) fields[field[1]] = field[2];
    // Lists are written as JSON by the converters: authors: ["A","B"].
    const list = line.match(/^(\w+):\s*(\[.*\])\s*$/);
    if (list) {
      try {
        lists[list[1]] = (JSON.parse(list[2]) as unknown[]).map(String);
      } catch {
        // Not a list we can read; leave it out.
      }
    }
  }
  return { fields, lists, body: md.slice(match[0].length) };
}

/**
 * Split an answer that covers several subtasks ("a)\ … b)\ …") into one part
 * per letter. A part marked "c) og d)" goes to both. Text before the first
 * marker is common to all of them. Markers inside code are ignored.
 */
export function splitBySubtask(text: string): { common: string; parts: Map<string, string> } {
  const parts = new Map<string, string[]>();
  const common: string[] = [];
  let letter: string | null = null;
  let fence = false;
  for (const line of text.split("\n")) {
    if (/^\s*```/.test(line)) fence = !fence;
    const marker = fence ? null : line.match(SUBTASK_MARKERS);
    const letters = marker ? [marker[1], ...[...marker[2].matchAll(/([a-z])\)/g)].map((m) => m[1])] : [];
    if (marker && !letters.some((l) => parts.has(l))) {
      // Letters marked together share one array, so the part goes to each of them.
      const shared: string[] = [];
      for (const l of letters) parts.set(l, shared);
      letter = letters[0];
      const rest = line.replace(SUBTASK_MARKERS, "").trim();
      if (rest) shared.push(rest);
      continue;
    }
    (letter ? parts.get(letter)! : common).push(line);
  }
  return {
    common: common.join("\n").trim(),
    parts: new Map([...parts].map(([k, v]) => [k, v.join("\n").trim()])),
  };
}

type Draft = Omit<
  Unit,
  | "text"
  | "id"
  | "parent"
  | "section"
  | "premise"
  | "incomplete"
  | "docType"
  | "duplicateOf"
  | "refers"
  | "dangling"
  | "videos"
  | "excluded"
> & {
  lines: string[];
  parent?: Draft;
  section?: Draft;
  premiseEnd?: number;
};

export function segmentDocument(md: string): SegmentedDocument {
  const { fields, lists, body } = frontMatter(md);
  const docId = fields.id;
  if (!docId) throw new Error("document has no id in its front matter");
  const title = fields.title ?? "";
  const type = fields.type ?? "";
  const solutionDocument = SOLUTION_DOCUMENT_TYPES.has(type);
  const numberedSubtasks = NUMBERED_SUBTASK_TYPES.has(type);

  const drafts: Draft[] = [];
  const used = new Set<string>();
  const stack: { level: number; slug: string; text: string }[] = [];

  const open = (kind: UnitKind, path: string, headings: string[], hidden: boolean, parent?: Draft): Draft => {
    let unique = path;
    for (let n = 2; used.has(unique); n++) unique = `${path}-${n}`;
    used.add(unique);
    // A task's section is the heading it stands under, when that is not the document root.
    const section = kind === "task" ? drafts.find((d) => d.path === unique.split("/").slice(0, -1).join("/")) : undefined;
    const draft: Draft = { path: unique, kind, headings, lines: [], solutions: [], hints: [], hidden, parent, section };
    drafts.push(draft);
    return draft;
  };

  /**
   * The task a block in a "Løsninger" section answers: "Oppgave 3", or a textbook number like "4.3 med CAS" whose last
   * part is the task number. Only when exactly one task matches. `method` is what the label says beyond the number.
   */
  const taskByLabel = (label: string): { task: Draft; method: string } | undefined => {
    const numbered = label.match(NUMBERED_LABEL);
    const slug = numbered ? `oppgave-${numbered[1]}` : slugify(label);
    if (!TASK_SLUG.test(slug)) return undefined;
    const matches = drafts.filter((d) => d.kind === "task" && d.path.split("/").at(-1) === slug);
    return matches.length === 1 ? { task: matches[0], method: numbered?.[2]?.trim() ?? "" } : undefined;
  };
  let orphanSolutions = 0;

  /**
   * File an answer under the unit it answers, split per subtask when it covers several. `method` ("for hånd",
   * "med CAS") is kept in front of every part, so two ways of solving the same subtask stay apart.
   */
  const addSolution = (target: Draft, text: string, method = "") => {
    if (!text) return;
    const label = (part: string) => (method ? `${method}:\n\n${part}` : part);
    const task = target.kind === "subtask" ? target.parent! : target;
    const { common, parts } = splitBySubtask(text);
    const subtasks = new Map(
      drafts.filter((d) => d.parent === task).map((d) => [d.path.split("/").at(-1)!, d] as const)
    );
    const covered = [...parts.keys()].filter((letter) => subtasks.has(letter));
    // After subtask h), an answer marked a)–e) is h)'s own answer (for example a program's printout for a–e), not a
    // shared one. It is shared only when it covers the subtask it follows, or when it was given for the whole task.
    const ownLetter = target.kind === "subtask" ? target.path.split("/").at(-1)! : null;
    if (task.kind !== "task" || covered.length < 2 || (ownLetter !== null && !parts.has(ownLetter))) {
      target.solutions.push(label(text));
      return;
    }
    for (const [letter, part] of parts) {
      const sub = subtasks.get(letter);
      if (sub && part) sub.solutions.push(label(part));
      else if (part) task.solutions.push(label(`${letter})\n${part}`));
    }
    if (common) task.solutions.push(label(common));
  };

  let current = open("section", "intro", [], solutionDocument);
  let task: Draft | null = null; // the task whose subtasks we are reading
  let taskLevel = 0;
  let fence = false;
  let details: { kind: "solution" | "hint" | "keep"; label: string; lines: string[] } | null = null;
  // A solution heading ("### Løsning", "## Løsninger"): everything under it, down to the next heading at its level
  // or above, is an answer. Inside a task it belongs to the task; elsewhere it becomes a hidden section.
  let solution: { level: number; target: Draft | null; lines: string[] } | null = null;
  let titleSkipped = false;
  // After a subtask's answer, text up to the next subtask introduces that next subtask (NDLA 30483 5: "Sol Sikke
  // fortsatte å måle …" and a new table come after b)'s answer and belong to c)).
  let pending: string[] | null = null;
  const flushPending = () => {
    if (pending) current.lines.push(...pending);
    pending = null;
  };

  const closeSolution = () => {
    if (!solution) return;
    if (solution.target) addSolution(solution.target, solution.lines.join("\n").trim());
    solution = null;
  };

  for (const line of body.split("\n")) {
    if (/^\s*```/.test(line)) fence = !fence;

    if (!fence && !details) {
      const opening = line.match(DETAILS_OPEN);
      if (opening) {
        const label = opening[1];
        const kind = HINT_LABEL.test(label) ? "hint" : KEEP_LABEL.test(label) ? "keep" : "solution";
        details = { kind, label, lines: kind === "keep" ? [line] : [] };
        continue;
      }
    }
    if (details) {
      if (!fence && DETAILS_CLOSE.test(line)) {
        const text = details.lines.join("\n").trim();
        if (details.kind === "keep") (solution && solution.target ? solution.lines : current.lines).push(...details.lines, line);
        else if (details.kind === "hint") {
          if (text) current.hints.push(text);
        } else {
          const labelled = solution ? taskByLabel(details.label) : undefined;
          if (labelled) addSolution(labelled.task, text, labelled.method);
          else {
            if (current.hidden && !solutionDocument && text) orphanSolutions++;
            addSolution(solution?.target ?? current, text);
            if (!solution && current.kind === "subtask" && pending === null) pending = [];
          }
        }
        details = null;
      } else {
        details.lines.push(line);
      }
      continue;
    }

    const heading = fence ? null : line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (heading) {
      const level = heading[1].length;
      const text = heading[2];
      if (!titleSkipped && level === 1 && text === title) {
        titleSkipped = true;
        continue;
      }
      flushPending();
      if (solution?.target && level > solution.level) {
        // A sub-heading inside a task's solution ("#### Løsning med CAS"): still part of the answer.
        solution.lines.push(line);
        continue;
      }
      // Sub-headings of a "## Løsninger" section stay hidden sections under it.
      if (!(solution && !solution.target && level > solution.level)) closeSolution();
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
      const slug = slugify(text) || "seksjon";
      if (SOLUTION_VARIANT_HEADING.test(text) && task && level > taskLevel) {
        // "### Løsning" or "### Grafisk løsning" under a task answers the task or the subtask just before it.
        solution = { level, target: current, lines: [] };
        continue;
      }
      // A "Løsning" heading inside a worked example ("## Eksempel 1 / ### Løsning", or several ways of solving it side by
      // side) is the rest of the example: it goes into the unit of the heading it stands under, so the example is
      // retrieved whole with every way of solving it.
      if (SOLUTION_VARIANT_HEADING.test(text) && stack.length > 0 && !task && !solutionDocument && !solution) {
        const ownerPath = stack.map((s) => s.slug).join("/");
        current = drafts.find((d) => d.path === ownerPath) ?? current;
        current.premiseEnd ??= current.lines.length;
        current.lines.push(`**${text}**`);
        continue;
      }
      // A top-level "## Løsninger" collects the answers to the tasks above it.
      const solutionSection = SOLUTION_HEADING.test(text) && stack.length === 0;
      stack.push({ level, slug, text });
      const path = stack.map((s) => s.slug).join("/");
      const hidden = solutionDocument || solutionSection || (solution !== null && solution.target === null);
      current = open(TASK_SLUG.test(slug) && !hidden ? "task" : "section", path, stack.map((s) => s.text), hidden);
      task = current.kind === "task" ? current : null;
      taskLevel = level;
      if (solutionSection) solution = { level, target: null, lines: [] };
      continue;
    }

    if (solution?.target) {
      solution.lines.push(line);
      continue;
    }

    const subtask =
      !fence && task ? (line.match(SUBTASK_LINE) ?? (numberedSubtasks ? line.match(NUMBERED_SUBTASK_LINE) : null)) : null;
    if (subtask && task) {
      current = open("subtask", `${task.path}/${subtask[1]}`, [...task.headings, `${subtask[1]})`], task.hidden, task);
      current.lines.push(...(pending ?? []));
      pending = null;
    } else if (pending) {
      pending.push(line);
      continue;
    } else if (current.kind === "subtask" && !fence && startsNewPremise(line, current.lines)) {
      // Without an answer block between them, a new premise after a finished question introduces the next subtask
      // (H25 del 2 oppgave 4: "Hele turen tar 20 minutter." after a), used from b) on). Flushed back if no subtask
      // follows.
      pending = [line];
      continue;
    }
    current.lines.push(line);
  }
  flushPending();
  closeSolution();

  const units = drafts
    .map(({ lines, parent, section, premiseEnd, ...draft }) => {
      const raw = lines.join("\n");
      const videos = [...raw.matchAll(VIDEO)].map((m) => ({ title: m[1].trim(), url: m[2] ?? "" })).filter((v) => isAllowedVideoUrl(v.url));
      const text = tidy(raw);
      const unit = {
        ...draft,
        id: `${docId}#${draft.path}`,
        ...(parent ? { parent: `${docId}#${parent.path}` } : {}),
        ...(section ? { section: `${docId}#${section.path}` } : {}),
        ...(premiseEnd !== undefined ? { premise: tidy(lines.slice(0, premiseEnd).join("\n")) } : {}),
        text,
        incomplete: UNDESCRIBED_IMAGE.test(raw) || (draft.kind !== "section" && INTERACTIVE.test(raw)),
        docType: type,
        ...(videos.length ? { videos } : {}),
      };
      const excluded = notTeaching(unit);
      return excluded ? { ...unit, excluded } : unit;
    })
    // Empty sections (a "# Del 1" heading with only tasks under it) carry nothing; tasks stay as parents.
    .filter((unit) => unit.kind !== "section" || unit.text || unit.solutions.length || unit.hints.length);
  return {
    id: docId,
    title,
    type,
    units,
    orphanSolutions,
    examKey: examKey(docId, title, type),
    source: fields.source ?? "",
    license: fields.license ?? "",
    authors: lists.authors ?? [],
  };
}

/** A unit's text as a reader takes it in: videos by title only (the link is in `videos`), decorative photos left out. */
function tidy(text: string): string {
  return text
    .replace(VIDEO, (_, title: string) => `[Video: ${title.trim()}]`)
    .replace(PHOTO_LINE, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Why a unit isn't teaching material, judged from the unit alone (see `Unit.excluded`). */
function notTeaching(unit: Pick<Unit, "kind" | "headings" | "text" | "docType" | "path">): string | undefined {
  if (NAVIGATION_TYPES.has(unit.docType)) return "is a topic page that only leads to other pages";
  if (unit.kind !== "section") return undefined;
  const heading = unit.headings.at(-1) ?? "";
  if (DOWNLOAD_HEADING.test(heading)) return "is a list of files to download";
  // A film section ("Film: …", or under "Videoer om …") is a video and a line about it; the video is offered as a
  // link instead. A video in a section that teaches something stays, by title.
  const prose = unit.text.replace(/\[Video: [^\]\n]*\]/g, "").trim();
  if (/\[Video: /.test(unit.text) && (unit.headings.some((h) => VIDEO_HEADING.test(h)) || !prose))
    return "is a video; the tutor offers it as a link";
  const opening = unit.path === "intro" || NAVIGATION_HEADING.test(heading);
  if (opening && NAVIGATION_INTRO.test(unit.text) && unit.text.split(/\s+/).length < 50)
    return "only says what the page holds";
  return undefined;
}

/** "udir-r1-h22", or an NDLA exam titled "Eksamen høsten 2022", is the sitting "r1-h22". Example sets have none. */
function examKey(docId: string, title: string, type: string): string | null {
  const udir = docId.match(/^udir-(r1-[hv]\d{2})$/);
  if (udir) return udir[1];
  const ndla = type === "Eksamen" ? title.match(/^Eksamen\b.*\b(høsten|våren)\s+20(\d{2})$/) : null;
  return ndla ? `r1-${ndla[1] === "høsten" ? "h" : "v"}${ndla[2]}` : null;
}

/**
 * Whether `line` starts a new premise rather than continuing the subtask's question: prose that begins a sentence,
 * after a blank line that follows a finished sentence. Tables, figures, captions and math stay with the question.
 */
function startsNewPremise(line: string, before: string[]): boolean {
  const t = line.trim();
  if (!/^[A-ZÆØÅ]/.test(t) || /^(Tabell|Figur|Kilde|Fotnote)\b/.test(t)) return false;
  if (before.length === 0 || before.at(-1)!.trim() !== "") return false;
  const lastContent = [...before].reverse().find((l) => l.trim() !== "");
  return lastContent !== undefined && /[.?!]$/.test(lastContent.trim());
}

/**
 * Tables, figures and captions in a subtask's text after its own question line: data the whole task shares. Lines
 * of the question itself are left out.
 */
function sharedMaterial(text: string): string[] {
  const lines = text.split("\n").slice(1);
  const shared = lines.filter((line) => {
    const t = line.trim();
    return t.startsWith("|") || /^(!\[|\[Bilde:|\[Figur)/.test(t) || /^(Tabell|Figur|Kilde|Fotnote)\b/.test(t);
  });
  return shared.length ? [shared.join("\n")] : [];
}

/** The premises a task gets from the section it stands under: a worked example's question, or the section's text. */
function sectionPrefix(task: Unit, byId: Map<string, Unit>): string {
  const section = task.section ? byId.get(task.section) : undefined;
  return section ? (section.premise ?? section.text) : "";
}

/** A unit another one points at, with what it needs to be read on its own: its task's text, or its own subtasks. */
function referencedText(ref: Unit, byId: Map<string, Unit>): string {
  const parent = ref.parent ? byId.get(ref.parent) : undefined;
  const subtasks = ref.kind === "task" ? [...byId.values()].filter((u) => u.parent === ref.id) : [];
  const body = [parent?.text, ref.text, ...subtasks.map((s) => s.text)].filter(Boolean).join("\n\n");
  return `[Viser til: ${ref.headings.join(" › ")}]\n${body}`;
}

/**
 * What a student sees when working on a unit.
 * - What the unit (or its task) refers to elsewhere: an earlier task, a worked example on another page, the figure
 *   above (`refers`, from the corpus loader).
 * - A task under a section gets the section's premises (NDLA 31049: "### Oppgave: Løs oppgaven med CAS" refers to
 *   the example above it), but not the example's worked solutions.
 * - A subtask gets its task (with those premises), the subtasks before it (later ones build on earlier ones), and
 *   shared data from the end of the task (V24 del 2 oppgave 5 puts the table after the last subtask).
 * - Later subtasks' questions, and data that introduces a later subtask, are left out: they can give away an answer
 *   or change the task (NDLA 29871 2c states what 2b asks for; NDLA 30483 5c's table shows growth levelling off).
 * `focus` is the unit itself. Annotation, retrieval and the tutor all read units through this.
 */
export function withContext(unit: Unit, byId: Map<string, Unit>): { text: string; focus: string; hints: string[] } {
  const parent = unit.parent ? byId.get(unit.parent) : undefined;
  const siblings = parent ? [...byId.values()].filter((u) => u.parent === parent.id) : [];
  const at = siblings.findIndex((u) => u.id === unit.id);
  const earlier = siblings.slice(0, Math.max(at, 0));
  const shown = new Set([unit.id, parent?.id, (parent ?? unit).section, ...earlier.map((u) => u.id)]);
  const refs = [...new Set([...(parent?.refers ?? []), ...(unit.refers ?? [])])]
    .filter((id) => !shown.has(id))
    .map((id) => byId.get(id))
    .filter((ref): ref is Unit => ref !== undefined && !ref.hidden && !ref.excluded)
    .map((ref) => referencedText(ref, byId));
  if (!parent) {
    return {
      text: [...refs, sectionPrefix(unit, byId), unit.text].filter(Boolean).join("\n\n"),
      focus: unit.text,
      hints: unit.hints,
    };
  }
  const last = siblings.at(-1);
  const after = last && last.id !== unit.id ? sharedMaterial(last.text) : [];
  return {
    text: [...refs, sectionPrefix(parent, byId), parent.text, ...earlier.map((u) => u.text), unit.text, ...after]
      .filter(Boolean)
      .join("\n\n"),
    focus: unit.text,
    hints: [...parent.hints, ...unit.hints],
  };
}

/**
 * Whether a unit can be annotated: the place a student is asked to do one thing
 * (a subtask, or a task without subtasks, or a section of theory), shown to
 * students, from the best source, and with nothing missing from what the
 * student sees. Returns the reason when it can't, otherwise null.
 */
export function annotatable(unit: Unit, byId: Map<string, Unit>): string | null {
  if (unit.hidden) return "is solution material";
  if (unit.excluded) return unit.excluded;
  if (unit.duplicateOf) return `is a copy of ${unit.duplicateOf}; annotate that`;
  if (!unit.text) return "has no text of its own; annotate its subtasks";
  // A task with subtasks only gives the premises; what the student is asked to do is in the subtasks.
  if (unit.kind === "task" && [...byId.values()].some((u) => u.parent === unit.id)) return "has subtasks; annotate them";
  if (unit.docType === "Eksamen" && unit.kind === "section") return "is exam instructions, not a task";
  const parent = unit.parent ? byId.get(unit.parent) : undefined;
  if (unit.incomplete || parent?.incomplete)
    return "is missing content (an image without a description, or an interactive resource the text only names)";
  return null;
}

/** Short hash used to notice when something an approval covered has changed. */
export function shortHash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 12);
}
