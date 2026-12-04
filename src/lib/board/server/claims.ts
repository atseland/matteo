/**
 * The guard on what the tutor says about the student's work: a sentence may not call the student's work, or one of
 * its lines, right when code has found that it doesn't hold (CAS: `feil`). Only code sets «holder»/«holder ikke»; the
 * tutor's sentence must not contradict it.
 *
 * The guard reads claims, not words: «Riktig!», «Svaret ditt er riktig», «Du har helt rett», «Linje 2 stemmer». A
 * question («Er linje 2 riktig?»), a negation («ikke helt riktig») and praise of a part («du deriverte x² riktig»)
 * are not claims about the work as a whole.
 */
import { lineId } from "../terms";
import { isLineField, type BoardState } from "./state";

const CORRECT = String.raw`(?:helt\s+|fullstendig\s+|aldeles\s+)?(?:riktig|rett|korrekt|feilfri|feilfritt)`;
const NEGATION = /\b(?:ikke|nesten|delvis|halvveis|ikkje|aldri)\s+(?:\S+\s+){0,2}$/i;

/** Claims about the student's work as a whole. */
const WHOLE = [
  new RegExp(String.raw`^\s*(?:ja[,!.]?\s+)?(?:helt\s+)?(?:riktig|rett|korrekt|stemmer|flott|perfekt|supert?)\s*[!.]?\s*$`, "i"),
  new RegExp(String.raw`^\s*(?:ja[,!.]?\s+)?(?:helt\s+)?(?:riktig|korrekt|perfekt)\s*[!.,:]`, "i"),
  new RegExp(String.raw`\bdu\s+har\s+(?:helt\s+)?rett\b`, "i"),
  new RegExp(String.raw`\b(?:svaret|utregningen|regningen|løsningen|derivasjonen|derivasjonen\s+din|arbeidet|alt|alle\s+stegene|hvert\s+steg|det\s+du\s+har\s+gjort|det\s+du\s+skrev)(?:\s+(?:ditt|din|di|dine))?\s+(?:er|ser\s+ut\s+til\s+å\s+være|blir|var|ble)\s+${CORRECT}\b`, "i"),
  new RegExp(String.raw`\b(?:svaret|utregningen|regningen|løsningen|alt)(?:\s+(?:ditt|din|di))?\s+stemmer\b`, "i"),
  new RegExp(String.raw`\b(?:det|dette)\s+(?:er|ble)\s+${CORRECT}\s*[!.]?$`, "i"),
  new RegExp(String.raw`\bdet\s+stemmer\b`, "i"),
  new RegExp(String.raw`\bdu\s+har\s+(?:regnet|derivert|løst|gjort|funnet)\s+(?:alt|det|dette|oppgaven|den|riktig)(?:\s+\S+){0,2}?\s+${CORRECT}\b`, "i"),
  new RegExp(String.raw`\bdu\s+har\s+(?:regnet|derivert|løst|gjort)\s+${CORRECT}\b`, "i"),
  new RegExp(String.raw`\bingen\s+feil\b`, "i"),
  /✓|✔/,
];

const ORDINALS: Record<string, number> = { første: 1, andre: 2, tredje: 3, fjerde: 4, femte: 5, sjette: 6, sjuende: 7, syvende: 7, åttende: 8 };

/** A claim that a numbered line holds: «linje 2 er riktig», «den andre linja stemmer», «siste linje holder». */
const LINE = new RegExp(
  String.raw`\b(?:(?<ord>første|andre|tredje|fjerde|femte|sjette|sjuende|syvende|åttende|siste)\s+)?linj(?:en|e|a)(?:\s+(?<num>\d{1,2}))?\s+(?:din\s+|di\s+)?(?:er\s+${CORRECT}|stemmer|holder)\b`,
  "gi"
);

/** Sentences of a text, each without its end mark; questions are left out (they claim nothing). */
function statements(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s && !s.endsWith("?"));
}

const negated = (sentence: string, index: number) => NEGATION.test(sentence.slice(0, index));

/** The student's lines that don't hold, as field and line number. */
function wrongLines(state: BoardState): { field: string; n: number; count: number }[] {
  const out: { field: string; n: number; count: number }[] = [];
  for (const f of state.fields) {
    if (!isLineField(f) || f.kind !== "elevarbeid") continue;
    f.lines.forEach((l, i) => {
      if (l.check === "feil") out.push({ field: f.id, n: i + 1, count: f.lines.filter((x) => !x.gap).length });
    });
  }
  return out;
}

/**
 * Why the texts can't be shown, or null: one calls the student's work (or a line of it) right where code found a line
 * that doesn't hold.
 */
export function claimProblem(texts: readonly string[], state: BoardState): string | null {
  const wrong = wrongLines(state);
  if (!wrong.length) return null;
  const where = wrong.map((w) => lineId(w.field, w.n)).join(", ");
  for (const text of texts) {
    for (const s of statements(text)) {
      for (const re of WHOLE) {
        const m = re.exec(s);
        if (m && !negated(s, m.index)) {
          return `«${s}» sier at elevens arbeid er riktig, men koden fant at ${where} ikke holder (CAS). Si hva som holder og hva som ikke gjør det`;
        }
      }
      for (const m of s.matchAll(LINE)) {
        if (negated(s, m.index ?? 0)) continue;
        const num = m.groups?.num;
        const ord = m.groups?.ord?.toLowerCase();
        const n = num ? Number(num) : ord && ord !== "siste" ? ORDINALS[ord] : undefined;
        const hit = wrong.find((w) => (ord === "siste" ? w.n === w.count : w.n === n));
        if (hit) return `«${s}» sier at linje ${hit.n} holder, men koden fant at ${lineId(hit.field, hit.n)} ikke holder (CAS)`;
      }
    }
  }
  return null;
}

/**
 * Why the texts can't be shown yet, or null: one calls the student's work right while code hasn't checked that it holds
 * (a line of it after the first is unsettled, or not checked at all). The work being on the board is not enough.
 */
export function unsupportedClaim(texts: readonly string[], state: BoardState): string | null {
  const open = state.fields.flatMap((f) =>
    isLineField(f) && f.kind === "elevarbeid" ? f.lines.flatMap((l, i) => (i > 0 && !l.gap && l.check !== "ok" ? [lineId(f.id, i + 1)] : [])) : []
  );
  const claim = open.length ? texts.find(claimsCorrect) : undefined;
  return claim === undefined
    ? null
    : `«${claim.slice(0, 80)}» sier at elevens arbeid er riktig, men koden har ikke vist at ${open.join(", ")} holder. Si bare det koden har vist`;
}

/** A short acknowledgement on its own: «Riktig!», «Bra!», «Stemmer.», «Ja, helt riktig.». */
const ACKNOWLEDGEMENT = /^\s*(?:ja[,!.]?\s+)?(?:det\s+)?(?:helt\s+)?(?:riktig|rett|korrekt|stemmer|bra|flott|fint|supert?|perfekt|nettopp|akkurat)\s*[!.]*\s*$/i;

/** A claim about the answer in the gap itself: «Svaret ditt (i luka) er riktig», «Det du skrev i luka stemmer». */
const ABOUT_ANSWER = new RegExp(
  String.raw`^\s*(?:ja[,!.]?\s+)?(?:svaret(?:\s+(?:ditt|i\s+luka|ditt\s+i\s+luka))?|det\s+du\s+skrev\s+i\s+luka|luka)\s+(?:er\s+${CORRECT}|stemmer|holder)\s*[!.]*\s*$`,
  "i"
);

/**
 * Whether what the texts call right can only be the answer the student just gave in a gap, which code checked to hold
 * (that check backs it): a short acknowledgement on its own («Riktig!») or a claim about the answer itself («Svaret ditt
 * er riktig»). Anything that claims more («Du har derivert riktig!», «Alt er riktig», «Linje 2 stemmer») is checked as
 * before: an earlier line that doesn't hold is not made right by the gap.
 */
export function claimsOnlyAnswer(texts: readonly string[]): boolean {
  return texts.every((t) => statements(t).every((s) => !claimsCorrect(s) || ACKNOWLEDGEMENT.test(s) || ABOUT_ANSWER.test(s)));
}

/** Whether a text claims something is right at all: such a text waits until the board shows what code found. */
export function claimsCorrect(text: string): boolean {
  return statements(text).some((s) => WHOLE.some((re) => re.test(s)) || new RegExp(LINE.source, "i").test(s));
}

/**
 * Whether a text names the CAS to the student: the student is told that Matteo has checked something (or that it
 * holds), never by what. The CAS is the code's tool, and a name the student would have to look up.
 */
export function casMention(texts: readonly string[]): string | null {
  for (const text of texts) {
    if (/(?<![\p{L}\p{N}])CAS(?![\p{L}\p{N}])/iu.test(text)) {
      return `«${text.slice(0, 80)}» nevner CAS for eleven. Si at du har sjekket det, eller bare at det holder`;
    }
  }
  return null;
}
