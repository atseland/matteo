/**
 * Text with formulas in it, as `$…$` (and `$$…$$`), split into text and math: for short texts the app writes or the
 * student types (graph descriptions, the student's own message) that aren't run through Markdown. A `$` opens a
 * formula only when a non-space follows it and closes one only when a non-space precedes it and no digit follows
 * (Pandoc's rule), so «5$ og 3$» stays text; `\$` is a dollar sign. Client-safe and pure.
 */

export type MathPiece = { kind: "text"; text: string } | { kind: "math"; latex: string; display: boolean };

export function splitMath(text: string): MathPiece[] {
  const out: MathPiece[] = [];
  const pushText = (t: string) => {
    if (!t) return;
    const last = out.at(-1);
    if (last?.kind === "text") last.text += t;
    else out.push({ kind: "text", text: t });
  };
  let i = 0;
  let from = 0;
  while (i < text.length) {
    if (text[i] === "\\" && text[i + 1] === "$") {
      pushText(`${text.slice(from, i)}$`);
      i += 2;
      from = i;
      continue;
    }
    if (text[i] !== "$") {
      i++;
      continue;
    }
    const display = text[i + 1] === "$";
    const open = display ? "$$" : "$";
    const start = i + open.length;
    const close = findClose(text, start, open);
    if (close === -1 || (!display && /\s/.test(text[start] ?? " "))) {
      i += open.length;
      continue;
    }
    pushText(text.slice(from, i));
    out.push({ kind: "math", latex: text.slice(start, close).trim(), display });
    i = close + open.length;
    from = i;
  }
  pushText(text.slice(from));
  return out;
}

/** Where the formula opened at `start` closes, or -1. */
function findClose(text: string, start: number, open: string): number {
  for (let j = start; j < text.length; j++) {
    if (text[j] === "\\") {
      j++;
      continue;
    }
    if (!text.startsWith(open, j) || j === start) continue;
    if (open === "$" && (/\s/.test(text[j - 1]) || /\d/.test(text[j + 1] ?? ""))) continue;
    return j;
  }
  return -1;
}
