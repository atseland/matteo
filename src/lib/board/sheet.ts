/**
 * The student's sheet read from a photo (board v2), the parts the browser and the server share: the limits, how a line
 * typed or read is normalised, and how a line of the sheet is drawn before the student has approved the reading.
 *
 * Until the student says the reading is right, code shows no verdict on it (no ✓, no ring): the student and the
 * reading must agree on what is written first. Nothing may point at the sheet, mark it or describe it to the tutor
 * before then either (`isPendingSheet`).
 */
import { lineView, texLineView, type LineView } from "./content";
import { addressLine, lineId } from "./terms";

/** The field the reading of a photo stands in. A new photo replaces it. */
export const READING_FIELD = "ark";
/** At most this many lines, of at most this many characters (the inputs allow the same). */
export const MAX_READING_LINES = 16;
export const MAX_READING_LINE = 200;

/** What a line that can't be read shows on the board until the student writes it again. */
export const UNREADABLE_TEX = "\\text{(jeg klarte ikke å lese denne linja)}";

/** What a student or a reader may write, as the board reads it: Giac's ASCII for what a keyboard or phone offers. */
export function normaliseLine(raw: string): string {
  return raw
    .replace(/[′’ʹ`´]/g, "'")
    .replace(/″/g, "''")
    .replace(/²/g, "^2")
    .replace(/³/g, "^3")
    .replace(/[⋅∙•]/g, "*")
    .replace(/\s+/g, " ")
    .trim();
}

/** The sheet read from a photo while the student hasn't approved the reading. */
export const isPendingSheet = (f: { kind: string; source?: string; confirmed?: boolean }): boolean =>
  f.kind === "elevarbeid" && f.source === "bilde" && f.confirmed === false;

/**
 * A line of the sheet as read: the line as the board keeps it (Giac, normalised), or, when it can't be read (or is
 * longer than a line may be), the text as read, for the student to write again.
 */
export function readSheetLine(text: string): { source: string } | { source: null; raw: string } {
  const source = normaliseLine(text);
  if (!source || text.length > MAX_READING_LINE || !addressLine("x.1", source).ok) return { source: null, raw: text.trim().slice(0, MAX_READING_LINE) };
  return { source };
}

/** The sheet's lines as drawn before the reading is approved: addressed, unchecked. The server draws the same. */
export function pendingLineViews(field: string, texts: readonly string[]): LineView[] {
  return texts.map((text, i) => {
    const id = lineId(field, i + 1);
    const line = readSheetLine(text);
    const addressed = line.source === null ? null : addressLine(id, line.source);
    if (!addressed?.ok) return { ...texLineView(id, UNREADABLE_TEX, { role: "elev" }), source: line.source ?? ("raw" in line ? line.raw : "") };
    return lineView(addressed.line, { role: "elev", check: null });
  });
}
