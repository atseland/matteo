/**
 * Links between units: where a unit's text points at something outside it
 * ("use the program in 2 g)", "as in example 2 on the page Eksponentiallikninger",
 * "the table above"). The student sees what is pointed at on the page or a click
 * away; the annotator, retrieval and the tutor only see the unit, so they need the
 * link to read it too.
 *
 * Only references a unit depends on are linked: backwards in the same document,
 * or a named example, task or heading on another page. Pointers onwards ("you will
 * explore this in example 5") and "see also" links to a whole page are left out.
 * A reference that should be linked but can't be is reported as dangling.
 */
import type { Unit } from "./segment";

export type References = {
  /** Units this one points at, in the order the text names them. */
  refers: string[];
  /** The phrases of references that couldn't be linked: something the student sees that we can't show. */
  dangling: string[];
};

type Doc = { id: string; title: string; units: Unit[] };

/** "oppgave 2", "oppgave 1 b)", "oppgave 2 g)", "oppgavene 1 og 2". Not textbook numbers like "oppgave 1.2.10". */
const TASK_REF = /\b(?:del)?oppgave(?:ne)?\s+(\d+)(?![.,]?\d)((?:\s*(?:,|og)?\s*[a-h]\))*)/gi;
/** "oppgave b", "deloppgave c)", "oppgavene a) og b)", "i a)", "fra b) og c)". Resolved among the unit's siblings. */
const LETTER_REF =
  /\b(?:(?:del)?oppgave(?:ne)?\s+|(?:i|fra|av|med|og)\s+)([a-h])(?:\)|(?=[\s,.?!]|$))((?:\s*(?:,|og)\s*[a-h]\)?(?=[\s,.?!)]|$))*)/gi;
const EXAMPLE_REF = /\beksempel(?:et)?\s+(\d+)\b/gi;
/** "eksempelet om ørretbestand på teorisiden …": an unnumbered example named by its subject. */
const EXAMPLE_ABOUT = /\beksempelet\s+om\s+([\p{L}-]{4,})/giu;
/** "under overskriften "Monotoniegenskapene …" på teorisiden …". */
const HEADING_REF = /\bunder\s+overskriften\s+["«]([^"»]+)["»]/gi;
const RELATIVE_REF =
  /\b(?:(?:det|den)\s+forrige|fra\s+forrige)\s+(eksempel(?:et)?|oppgave(?:n)?|deloppgave(?:n)?|avsnitt(?:et)?)\b|\b(eksempelet)\s+(?:over|ovenfor|lenger\s+opp(?:\s+på\s+sid(?:en|a))?|øverst\s+på\s+sid(?:en|a))\b/gi;
/** "figuren over", "programmet ovenfor", "tabellen nedenfor". */
const DEICTIC_REF =
  /\b(figuren|grafen|tabellen|bildet|appleten|programmet|koden|skissen)\s+(over|ovenfor|lenger\s+opp|nedenfor|under)\b(?!\s+(?:x|y|\$|null|grafen|kurven|linja|linjen|aksen))/gi;

type Item = "image" | "table" | "code";
const ITEMS: Record<string, Item[]> = {
  figuren: ["image"],
  grafen: ["image"],
  bildet: ["image"],
  skissen: ["image"],
  appleten: ["image"],
  tabellen: ["table", "image"],
  programmet: ["code"],
  koden: ["code"],
};
/** Worked material in a unit: displayed math or a formula on its own line, a figure, a table, an "Eksempel" label. */
const WORKED = /\$\$|^\s*\$[^$\n]+\$\s*$|!\[|\[(Bilde|Figur)\b|^\s*\||^\s*(\*\*|#+\s*)?eksempel\b/im;
/** An example written out in a unit's own text: displayed math, a figure, an "Eksempel" label. */
const OWN_EXAMPLE = /\$\$|!\[|\[(Bilde|Figur)\b|^\s*(\*\*|#+\s*)?eksempel\b/im;
const HAS_ITEM: Record<Item, RegExp> = {
  image: /!\[|\[(Bilde|Figur|Interaktivt innhold)\b/,
  table: /^\s*\|/m,
  code: /^\s*```/m,
};

const lastSegment = (unit: Unit) => unit.path.split("/").at(-1)!;
const lastHeading = (unit: Unit) => unit.headings.at(-1) ?? "";
const norm = (s: string) => s.toLowerCase().replace(/[*_"«»]/g, "").trim();

/** Link every unit in `docs`. Units without references are left out of the result. */
export function linkReferences(docs: Doc[]): Map<string, References> {
  const byTitle = new Map<string, Doc[]>();
  for (const doc of docs) byTitle.set(norm(doc.title), [...(byTitle.get(norm(doc.title)) ?? []), doc]);
  const titles = [...byTitle.keys()].sort((a, b) => b.length - a.length);
  const out = new Map<string, References>();

  for (const doc of docs) {
    const order = new Map(doc.units.map((u, i) => [u.id, i]));
    const byId = new Map(doc.units.map((u) => [u.id, u]));

    for (const unit of doc.units) {
      if (unit.hidden) continue;
      const at = order.get(unit.id)!;
      const own = new Set([unit.id, unit.parent, unit.section].filter(Boolean));
      const refers: string[] = [];
      const dangling: string[] = [];
      const add = (id: string | undefined) => {
        if (id && !own.has(id) && !refers.includes(id)) refers.push(id);
      };
      // Something earlier in this document, or anything on another page.
      const before = (u: Unit) => (order.get(u.id) ?? -1) < at;

      /**
       * The page a reference at `index` names right after it ("… på siden Eksponentiallikninger", "… på teorisiden
       * "Logistisk vekst""): its documents, null when the page isn't in the content, undefined when none is named.
       */
      const pageAfter = (index: number, length: number): Doc[] | null | undefined => {
        const rest = unit.text.slice(index + length, index + length + 120);
        const page = rest.match(/^[^.\n]{0,25}?\bp[åa]\s+(?:teori|fagstoff|oppgave)?sid(?:en|a)\s+(?:om\s+)?["«]?/i);
        if (!page) return undefined;
        const named = norm(rest.slice(page[0].length));
        const title = titles.find((t) => named.startsWith(t));
        return title ? byTitle.get(title)!.filter((d) => d !== doc) : null;
      };

      // Tasks by number: the nearest task with that number, in the same part of an exam.
      for (const m of unit.text.matchAll(TASK_REF)) {
        // "Oppgave 5" alone on a line is a label (a heading the conversion lost), not a reference.
        const lineStart = unit.text.lastIndexOf("\n", m.index) + 1;
        const alone =
          !unit.text.slice(lineStart, m.index).trim() && /^\s*(\n|$)/.test(unit.text.slice(m.index + m[0].length));
        if (alone) continue;
        const letters = [...m[2].matchAll(/([a-h])\)/g)].map((x) => x[1]);
        const pages = pageAfter(m.index, m[0].length);
        if (pages === null) {
          dangling.push(m[0].trim());
          continue;
        }
        const candidates = (pages ?? [doc]).flatMap((d) =>
          d.units.filter((u) => u.kind === "task" && lastSegment(u) === `oppgave-${m[1]}`)
        );
        const task = nearest(candidates, unit);
        if (!task) {
          dangling.push(m[0].trim());
          continue;
        }
        if (task.id === (unit.kind === "subtask" ? unit.parent : unit.id) && !letters.length) continue;
        if (!pages && !before(task)) continue;
        const subtasks = (pages ?? [doc]).flatMap((d) => d.units).filter((u) => u.parent === task.id);
        if (!letters.length) add(task.id);
        for (const letter of letters) add(subtaskByLetter(subtasks, letter)?.id ?? task.id);
      }

      // Subtasks by letter, among this unit's siblings (or its own subtasks, for a task's shared text).
      const task = unit.kind === "subtask" ? unit.parent : unit.id;
      const siblings = doc.units.filter((u) => u.parent === task);
      if (siblings.length) {
        for (const m of unit.text.matchAll(LETTER_REF)) {
          // "i oppgave 2 g)" is a task reference, handled above.
          if (/\d\s*$/.test(unit.text.slice(Math.max(0, m.index - 4), m.index + 1))) continue;
          for (const letter of [m[1], ...[...m[2].matchAll(/([a-h])/g)].map((x) => x[1])]) {
            const sibling = subtaskByLetter(siblings, letter);
            if (sibling && before(sibling)) add(sibling.id);
          }
        }
      }

      // Examples by number: in this document before the unit, or on a named page.
      for (const m of unit.text.matchAll(EXAMPLE_REF)) {
        const pages = pageAfter(m.index, m[0].length);
        if (pages === null) {
          dangling.push(m[0].trim());
          continue;
        }
        const named = (u: Unit) => new RegExp(`^eksempel\\s+${m[1]}\\b`, "i").test(lastHeading(u));
        const example = pages
          ? pages.flatMap((d) => d.units).find(named)
          : nearest(doc.units.filter((u) => named(u) && before(u)), unit);
        if (example) add(example.id);
        else if (pages) dangling.push(m[0].trim());
      }

      for (const m of unit.text.matchAll(EXAMPLE_ABOUT)) {
        const pages = pageAfter(m.index, m[0].length);
        if (!pages) {
          if (pages === null) dangling.push(m[0].trim());
          continue;
        }
        const stem = m[1].toLowerCase().slice(0, 6);
        const candidates = pages.flatMap((d) => d.units);
        const example =
          candidates.find((u) => u.headings.some((h) => h.toLowerCase().includes(stem))) ??
          candidates.find((u) => u.text.toLowerCase().includes(stem));
        if (example) add(example.id);
        else dangling.push(m[0].trim());
      }

      for (const m of unit.text.matchAll(HEADING_REF)) {
        const pages = pageAfter(m.index, m[0].length);
        const heading = norm(m[1]);
        const target = (pages ?? docs)
          .flatMap((d) => d.units)
          .find((u) => u.id !== unit.id && norm(lastHeading(u)) === heading);
        if (target) add(target.id);
        else dangling.push(m[0].trim());
      }

      // "det forrige eksempelet", "eksempelet over", "forrige oppgave", "forrige avsnitt".
      for (const m of unit.text.matchAll(RELATIVE_REF)) {
        const kind = (m[1] ?? m[2]).toLowerCase();
        const earlier = doc.units.slice(0, at).reverse();
        const ownTask = unit.kind === "subtask" ? unit.parent : unit.id;
        let target: Unit | undefined;
        if (kind.startsWith("eksempel")) {
          // "Eksempelet over" can be one written out earlier in the unit's own text; "det forrige" is never the unit.
          if (!/forrige/i.test(m[0]) && OWN_EXAMPLE.test(unit.text.slice(0, m.index))) continue;
          const isAncestor = (u: Unit) => unit.path.startsWith(`${u.path}/`);
          const candidates = earlier.filter((u) => !u.hidden && u.text && !(/forrige/i.test(m[0]) && isAncestor(u)));
          const examples = candidates.filter((u) => /eksempel/i.test(lastHeading(u)));
          const worked = candidates.filter((u) => WORKED.test(u.text));
          if (/øverst/i.test(m[0])) target = examples.at(-1) ?? worked.at(-1);
          // "Det forrige eksempelet" is the last headed example; "eksempelet over" one in the same part of the page.
          // Otherwise it is the nearest worked material before ("Divisjon av potenser" is the example "Negative
          // eksponenter" calls the previous one).
          else if (/forrige/i.test(m[0])) target = examples[0] ?? worked[0];
          else target = examples.find((u) => u.headings[0] === unit.headings[0]) ?? worked[0];
        } else if (kind.startsWith("deloppgave")) {
          target = earlier.find((u) => u.kind === "subtask" && u.parent === ownTask);
        } else if (kind.startsWith("oppgave")) {
          target = earlier.find((u) => u.kind === "task" && u.id !== ownTask);
        } else {
          target = earlier.find((u) => u.kind === "section");
        }
        if (target) add(target.id);
        else dangling.push(m[0].trim());
      }

      // "figuren over", "programmet nedenfor": fine when the unit (or what it is shown with) has one. Otherwise a
      // program is the nearest one before (pages build on one program); a figure or table only the unit right before
      // or after, since further away it is more likely one the conversion lost.
      const lost = new Set<string>();
      // "under" first, so a lost figure is known before "figuren over" is looked for.
      const pointsUp = (m: RegExpMatchArray) => Number(!/^(nedenfor|under)$/i.test(m[2]));
      const deictic = [...unit.text.matchAll(DEICTIC_REF)].sort((a, b) => pointsUp(a) - pointsUp(b));
      for (const m of deictic) {
        const noun = m[1].toLowerCase();
        const items = ITEMS[noun];
        const has = (text: string) => items.some((item) => HAS_ITEM[item].test(text));
        const above = pointsUp(m) === 1;
        const ownText = above ? unit.text.slice(0, m.index) : unit.text.slice(m.index);
        const shownWith = [unit.parent, unit.section, ...siblings.filter((s) => before(s)).map((s) => s.id)]
          .map((id) => (id ? byId.get(id)?.text : undefined))
          .filter(Boolean)
          .join("\n");
        if (has(ownText) || has(shownWith) || (!above && has(unit.text))) continue;
        let target: Unit | undefined;
        // "På figuren under … Dra i punktet på figuren over": the same figure, missing from the text.
        if (!(above && lost.has(noun))) {
          const visible = (u: Unit) => !u.hidden && u.text;
          const near = above ? doc.units.slice(0, at).reverse() : doc.units.slice(at + 1);
          target = above && items.includes("code") ? near.find((u) => visible(u) && has(u.text)) : near.find(visible);
        }
        if (target && has(target.text)) add(target.id);
        else {
          dangling.push(m[0].trim());
          lost.add(noun);
        }
      }

      if (refers.length || dangling.length) out.set(unit.id, { refers, dangling: [...new Set(dangling)] });
    }
  }
  return out;
}

/** The candidate whose path shares the most with `unit`'s ("del-2/oppgave-1" for a reference in del 2). */
function nearest(candidates: Unit[], unit: Unit): Unit | undefined {
  const shared = (u: Unit) => {
    const a = u.id.split(/[#/]/);
    const b = unit.id.split(/[#/]/);
    let n = 0;
    while (n < a.length && a[n] === b[n]) n++;
    return n;
  };
  return [...candidates].sort((x, y) => shared(y) - shared(x))[0];
}

/** Subtask "b": by its letter, or the second one where the subtasks are numbered (NDLA's exam files). */
function subtaskByLetter(subtasks: Unit[], letter: string): Unit | undefined {
  const byLetter = subtasks.find((u) => lastSegment(u) === letter);
  if (byLetter) return byLetter;
  if (subtasks.length && subtasks.every((u) => /^\d+$/.test(lastSegment(u))))
    return subtasks[letter.charCodeAt(0) - "a".charCodeAt(0)];
  return undefined;
}
