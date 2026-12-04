/**
 * What the chat's maths mode (a MathLive field) holds, as the CAS syntax the plain input takes: the LaTeX MathLive
 * writes, read token by token. LaTeX is unambiguous where MathLive's ASCII-math output is not (x e^x, f^′(x),
 * root(3)(x), lim _(x->2)), so it reads back to the same expression (mathlive-cas.test.ts holds the table). Null for
 * what isn't maths the board reads: text, an empty placeholder, a command it doesn't know.
 */

/** Functions MathLive writes as a command (\sin), and the name the CAS gives them. */
const FUNCTIONS: Record<string, string> = {
  sin: "sin", cos: "cos", tan: "tan", cot: "cot", arcsin: "asin", arccos: "acos", arctan: "atan",
  sinh: "sinh", cosh: "cosh", tanh: "tanh", ln: "ln", log: "log", lg: "log10", exp: "exp",
};

const SYMBOLS: Record<string, string> = {
  pi: "pi", infty: "inf", exponentialE: "e", imaginaryI: "i",
  alpha: "alpha", beta: "beta", gamma: "gamma", delta: "delta", theta: "theta", lambda: "lambda", mu: "mu",
  sigma: "sigma", phi: "phi", omega: "omega", varphi: "phi", Delta: "Delta",
};

const OPERATORS: Record<string, string> = {
  cdot: "*", times: "*", div: "/", le: "<=", leq: "<=", ge: ">=", geq: ">=", ne: "!=", neq: "!=", lt: "<", gt: ">",
};

/** Spacing and sizing that mean nothing for the expression. */
const IGNORED = new Set(["left", "right", "displaystyle", "textstyle", ",", ";", ":", "!", " ", "quad", "qquad", "mathrm", "mathit", "operatorname", "bigl", "bigr", "Bigl", "Bigr"]);

/** Letters that are functions when a bracket follows (f(x)); any other letter before a bracket is a factor. */
const FUNCTION_LETTERS = /^[fghFGH]$/;

class NotMaths extends Error {}

type Atom = { text: string; kind: "value" | "op" | "function" | "open" | "close" };

/** Reads a LaTeX string from MathLive into CAS syntax, or null. */
export function mathliveToCas(latex: string): string | null {
  try {
    const reader = new Reader(latex);
    const out = reader.sequence(null);
    if (!reader.done()) return null;
    const text = out.trim();
    return text ? text : null;
  } catch (error) {
    if (error instanceof NotMaths) return null;
    throw error;
  }
}

class Reader {
  private i = 0;
  constructor(private readonly s: string) {}

  done() {
    this.skipSpace();
    return this.i >= this.s.length;
  }

  private skipSpace() {
    while (this.i < this.s.length && /\s/.test(this.s[this.i])) this.i++;
  }

  private peek() {
    this.skipSpace();
    return this.s[this.i] ?? "";
  }

  /** A command's name after the backslash: letters, or one other character (\, \;). */
  private command(): string {
    this.i++;
    const m = /^[A-Za-z]+|^./.exec(this.s.slice(this.i));
    if (!m) throw new NotMaths();
    this.i += m[0].length;
    return m[0];
  }

  /** A {group}, or the single token after a ^ or _ (x^2), as CAS text. */
  private argument(): string {
    const c = this.peek();
    if (c === "{") {
      this.i++;
      const inner = this.sequence("}");
      this.i++;
      return inner;
    }
    if (c === "\\") {
      const at = this.i;
      const name = this.command();
      if (Object.hasOwn(SYMBOLS, name)) return SYMBOLS[name];
      this.i = at;
      throw new NotMaths();
    }
    if (!c) throw new NotMaths();
    this.i++;
    return c;
  }

  /** An optional [argument]. */
  private optional(): string | null {
    if (this.peek() !== "[") return null;
    this.i++;
    const inner = this.sequence("]");
    this.i++;
    return inner;
  }

  /**
   * A sequence of atoms up to `end` (not taken): juxtaposed values are joined with *, as the plain input reads 2x;
   * a function or a function letter takes its bracket.
   */
  sequence(end: string | null): string {
    const atoms: Atom[] = [];
    const push = (atom: Atom) => atoms.push(atom);
    // |x|: an absolute value, opened where a value can start and closed after one.
    let bars = 0;
    for (;;) {
      const c = this.peek();
      if (!c) {
        if (end !== null || bars) throw new NotMaths();
        break;
      }
      if (c === end) break;
      if (c === "}" || c === "]") throw new NotMaths();
      if (c === "|" || (c === "\\" && this.s.startsWith("\\vert", this.i))) {
        if (c === "|") this.i++;
        else this.i += 5;
        const last = atoms.at(-1);
        if (bars && last && (last.kind === "value" || last.kind === "close")) {
          bars--;
          push({ text: ")", kind: "close" });
        } else {
          bars++;
          push({ text: "abs(", kind: "open" });
        }
        continue;
      }
      if (c === "\\") {
        const name = this.command();
        if (IGNORED.has(name)) {
          // \operatorname{f} and \mathrm{e}: what is inside counts.
          if ((name === "mathrm" || name === "operatorname" || name === "mathit") && this.peek() === "{") {
            const inner = this.argument().replace(/\*/g, "");
            if (inner === "e") push({ text: "e", kind: "value" });
            else if (Object.hasOwn(FUNCTIONS, inner)) push({ text: FUNCTIONS[inner], kind: "function" });
            else if (/^[A-Za-z]$/.test(inner)) push({ text: inner, kind: "value" });
            else throw new NotMaths();
          }
          continue;
        }
        if (name === "frac" || name === "dfrac" || name === "tfrac") {
          const n = this.argument();
          const d = this.argument();
          push({ text: `(${n})/(${d})`, kind: "value" });
        } else if (name === "sqrt") {
          const index = this.optional();
          const radicand = this.argument();
          push({ text: index ? `nthroot(${radicand},${index})` : `sqrt(${radicand})`, kind: "value" });
        } else if (name === "lim") {
          if (this.peek() !== "_") throw new NotMaths();
          this.i++;
          const under = this.argument();
          const m = /^([A-Za-z])(?:->|→)(.+)$/.exec(under);
          if (!m) throw new NotMaths();
          // The limit takes the rest of its group.
          const body = this.sequence(end);
          push({ text: `limit(${body},${m[1]},${m[2]})`, kind: "value" });
        } else if (name === "to" || name === "rightarrow") {
          push({ text: "->", kind: "op" });
        } else if (name === "prime") {
          push({ text: "'", kind: "op" });
        } else if (Object.hasOwn(FUNCTIONS, name)) {
          push({ text: FUNCTIONS[name], kind: "function" });
        } else if (Object.hasOwn(SYMBOLS, name)) {
          push({ text: SYMBOLS[name], kind: "value" });
        } else if (Object.hasOwn(OPERATORS, name)) {
          push({ text: OPERATORS[name], kind: "op" });
        } else {
          // \text, \placeholder and anything else: not maths the board reads.
          throw new NotMaths();
        }
        continue;
      }
      this.i++;
      if (c === "{") {
        // A bare group, as {,} for the decimal comma.
        const inner = this.sequence("}");
        this.i++;
        if (inner === ",") push({ text: ".", kind: "op" });
        else push({ text: `(${inner})`, kind: "value" });
      } else if (c === "^") {
        const exponent = this.argument();
        if (exponent === "'" || exponent === "''") push({ text: exponent, kind: "op" });
        else push({ text: `^(${exponent})`, kind: "op" });
      } else if (c === "_") {
        const index = this.argument();
        if (!/^\d{1,2}$/.test(index)) throw new NotMaths();
        push({ text: `_${index}`, kind: "op" });
      } else if (c === "(" || c === "[") {
        push({ text: "(", kind: "open" });
      } else if (c === ")" || c === "]") {
        push({ text: ")", kind: "close" });
      } else if (/[0-9.]/.test(c)) {
        push({ text: c, kind: "value" });
      } else if (/[A-Za-z]/.test(c)) {
        push({ text: c, kind: "value" });
      } else if ("+-*/=<>!',".includes(c)) {
        push({ text: c, kind: "op" });
      } else {
        throw new NotMaths();
      }
    }
    return join(atoms);
  }
}

/** The atoms as text: * between two values side by side, none inside a number, a name's index or a call. */
function join(atoms: Atom[]): string {
  let out = "";
  for (const [k, atom] of atoms.entries()) {
    const prev = atoms[k - 1];
    if (prev && needsTimes(prev, atom)) out += "*";
    // A function written without a bracket (\ln x): its argument is the next value.
    if (prev?.kind === "function" && atom.text !== "(" && !atom.text.startsWith("^")) out += "(";
    out += atom.text;
    if (prev?.kind === "function" && atom.text !== "(" && !atom.text.startsWith("^")) out += ")";
  }
  return out;
}

function needsTimes(prev: Atom, atom: Atom): boolean {
  const digit = (a: Atom) => /^[0-9.]$/.test(a.text);
  if (prev.kind === "function" || prev.kind === "open" || prev.kind === "op") {
    // x^2 y and f'(x) y: after an exponent or a prime, a value is a new factor.
    const after = prev.kind === "op" && (prev.text.startsWith("^") || prev.text.startsWith("_") || prev.text === "'");
    return after && atom.kind !== "op" && atom.kind !== "close" && !(atom.text === "(" && prev.text === "'");
  }
  if (atom.kind === "op" || atom.kind === "close") return false;
  // Digits of one number.
  if (digit(prev) && digit(atom)) return false;
  // f(x): a function letter (and f'(x)) takes its bracket.
  if (atom.text === "(" && FUNCTION_LETTERS.test(prev.text)) return false;
  return true;
}
