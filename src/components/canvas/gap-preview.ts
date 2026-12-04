/**
 * What the student writes as an answer, read as the board reads expressions, so what is shown is exactly what would be
 * checked. CAS syntax is fine to type (x^2, sqrt, *), and so is what a keyboard or a phone offers (x², ·, 0,8).
 */
import type { LineView } from "@/lib/board/content";
import { GAP_NAME, parseExpr, parseLine, type CasNode } from "@/lib/board/expr";
import { gapExpression } from "@/lib/board/gap-input";
import { readGapAnswer, type OpenGap } from "@/lib/board/gap-reading";
import { GAP_TEX, REL_TEX } from "@/lib/board/terms";
import { printDecorated } from "@/lib/math/cas-latex";

export { gapExpression };

/** Role names as the parser takes them: u′ is u's derivative, not a name of its own. */
const nameSet = (names: readonly string[]) => new Set(names.map((n) => n.replace(/'$/, "")));

const latexOf = (node: CasNode) => printDecorated(node, (_, latex) => latex);

/** The answer typeset, or null while it can't be read. `names` are the board's role names (u, v′, ytre). */
export function gapPreview(typed: string, names: readonly string[] = []): string | null {
  const set = nameSet(names);
  const parsed = parseExpr(gapExpression(typed, set), { names: set });
  return parsed.ok ? latexOf(parsed.node) : null;
}

/** What the student wrote as an answer, typeset: an expression or an equation (f'(x) = …, = …); null if unreadable. */
export function answerPreview(typed: string, names: readonly string[] = []): string | null {
  const text = typed.trim();
  if (!text.includes("=")) return gapPreview(text, names);
  const sides = text.split("=");
  if (sides.length !== 2) return null;
  const right = gapPreview(sides[1], names);
  if (right === null) return null;
  if (!sides[0].trim()) return `= ${right}`;
  const left = gapPreview(sides[0], names);
  return left === null ? null : `${left} = ${right}`;
}

/**
 * What the gap asks for, as the chat input's chip says it: the gap's own line with the box where the answer goes
 * («f′(x) = □», «f′(x) = e^{3x²}·□»), starting with the left side a line goes on from. Null if it can't be read.
 */
export function gapPrompt(gap: Pick<OpenGap, "source" | "lhs">, names: readonly string[] = []): string | null {
  const set = nameSet(names);
  const parsed = parseLine(gap.source, { names: set, gap: true });
  if (!parsed.ok) return null;
  const line = printDecorated(parsed.line.node, (n, latex) => (n.t === "sym" && n.name === GAP_NAME ? GAP_TEX : latex));
  const { lead } = parsed.line;
  if (!lead) return line;
  const rel = REL_TEX[lead] ?? "=";
  if (gap.lhs === null) return `${rel} ${line}`;
  const left = parseExpr(gap.lhs, { names: set });
  return left.ok ? `${latexOf(left.node)} ${rel} ${line}` : `${rel} ${line}`;
}

const box = (latex: string) => `\\htmlData{r=luke}{${latex}}`;

/**
 * The line as it reads with the student's answer in it, while they type in the chat input: the answer stands in the
 * gap's box, or, read as the whole side (a side in another form than the line's), the box holds that side. Null when
 * the answer can't be read yet: the box stays as it is.
 */
export function filledAlign(line: LineView, gap: OpenGap, typed: string, names: readonly string[]): LineView["align"] | null {
  const set = nameSet(names);
  const reading = readGapAnswer(gap.source, typed, { names: set, lhs: gap.lhs, variables: new Set(gap.variables) })?.readings[0];
  if (!reading) return null;
  const answer = parseExpr(reading.answer, { names: set });
  const latex = answer.ok ? latexOf(answer.node) : null;
  if (latex === null) return null;
  const { lhs, rest } = line.align;
  if (reading.kind === "luke") {
    const fill = (s: string) => s.replace(GAP_TEX, `{${latex}}`);
    if (!rest.includes(GAP_TEX) && !lhs?.includes(GAP_TEX)) return null;
    return { lhs: lhs === null ? null : fill(lhs), rest: fill(rest) };
  }
  // The whole side: what stands before it in the line, then the box with the side.
  const parsed = parseLine(gap.source, { names: set, gap: true });
  if (!parsed.ok) return null;
  const { node, lead } = parsed.line;
  const hasGap = (n: CasNode) => JSON.stringify(n).includes(`"${GAP_NAME}"`);
  if (node.t !== "rel") return { lhs, rest: lead ? `${REL_TEX[lead] ?? "="} ${box(latex)}` : box(latex) };
  const k = node.xs.findIndex(hasGap);
  if (k < 1) return null;
  const between = node.xs.slice(1, k).map(latexOf);
  if (between.includes(null)) return null;
  const parts = [...between, box(latex)].map((s, i) => `${REL_TEX[node.ops[i]] ?? "="} ${s}`);
  if (lhs === null && lead) {
    // A chain that goes on from the line before («= a = □»): its first side follows the sign it starts with.
    const first = latexOf(node.xs[0]);
    return first === null ? null : { lhs, rest: [`${REL_TEX[lead] ?? "="} ${first}`, ...parts].join(" ") };
  }
  return { lhs, rest: parts.join(" ") };
}
