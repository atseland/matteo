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

/** `fraction`: a \\frac, one value (2½ beside a number is not read). */
type Atom = { text: string; kind: "value" | "op" | "function" | "open" | "close"; fraction?: boolean };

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

  /** Whether a relation starts here: =, <, >, or a command for one (\\le, \\ne …). */
  private relationHere(): boolean {
    const c = this.peek();
    if (c === "=" || c === "<" || c === ">") return true;
    if (c !== "\\") return false;
    const name = /^[A-Za-z]+/.exec(this.s.slice(this.i + 1))?.[0] ?? "";
    return Object.hasOwn(OPERATORS, name) && /[<>=]/.test(OPERATORS[name]);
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
  sequence(end: string | null, toRelation = false): string {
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
      if (toRelation && !bars && this.relationHere()) break;
      if (c === "}" || c === "]") throw new NotMaths();
      if (c === "|" || (c === "\\" && this.s.startsWith("\\vert", this.i))) {
        if (c === "|") this.i++;
        else this.i += 5;
        const last = atoms.at(-1);
        if (bars && last && (last.kind === "value" || last.kind === "close" || isPostfix(last))) {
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
          // Bracketed whole: \\frac{2}{3}^{2} is (2/3)², not 2/3².
          push({ text: `((${n})/(${d}))`, kind: "value", fraction: true });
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
          // The limit takes the rest of its group, up to a relation: lim f(x) = 4 is an equation.
          const body = this.sequence(end, true);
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
    return assemble(atoms);
  }
}

const isPostfix = (a: Atom) =>
  a.kind === "op" && (a.text.startsWith("^") || a.text.startsWith("_") || a.text === "'" || a.text === "''" || a.text === "!");
const isDigit = (a: Atom | undefined) => Boolean(a && a.kind === "value" && /^[0-9.]$/.test(a.text));
const isBracket = (a: Atom | undefined) => a?.kind === "open" && a.text === "(";

/**
 * The atoms as CAS text, read as the expression MathLive shows: a number's digits together, values side by side are a
 * product, a power or index or prime belongs to the value before it, a function letter (f, g, h) takes its bracket. A
 * function without a bracket takes the factors written after it up to the next operator (\\cos 2x is cos 2x, \\ln x²
 * is ln x²), and \\sin^2 x is (sin x)². What can be read two ways is not read: \\sin^{-1}, \\sin x(x+1), 2\\frac12.
 */
function assemble(atoms: Atom[]): string {
  // ^{\\prime}: an exponent that is only primes.
  if (atoms.length > 0 && atoms.every((a) => a.text === "'" || a.text === "''")) return atoms.map((a) => a.text).join("");
  let i = 0;

  /**
   * A value with what is written after it. A finished power is one value: 2³! is (2³)!, as MathLive shows it (the
   * factorial outside the exponent), never 2^(3!).
   */
  const withPostfixes = (base: string) => {
    let text = base;
    let powered = false;
    while (i < atoms.length && isPostfix(atoms[i])) {
      const p = atoms[i++].text;
      if (powered && (p === "!" || p === "'" || p === "''" || p.startsWith("^"))) text = `(${text})`;
      text += p;
      powered = p.startsWith("^");
    }
    return text;
  };

  /** A bracket's inside, from after its opening to its close (taken). */
  const inside = () => {
    const text = sequence(true);
    i++;
    return text;
  };

  /** A number, a name, a bracket or a call, with what is written after it (x², x₁, f′, 3!). */
  const unit = (): string => {
    const a = atoms[i];
    if (a.kind === "function") return call();
    if (a.kind === "open") {
      i++;
      return withPostfixes(`${a.text}${inside()})`);
    }
    if (a.kind !== "value") throw new NotMaths();
    if (isDigit(a)) {
      let number = "";
      while (isDigit(atoms[i]) || (atoms[i]?.text === "." && isDigit(atoms[i + 1]))) number += atoms[i++].text;
      return withPostfixes(number);
    }
    i++;
    if (FUNCTION_LETTERS.test(a.text)) {
      // f(x), f′(x): a function letter takes its bracket.
      let primes = "";
      while (atoms[i]?.text === "'" || atoms[i]?.text === "''") primes += atoms[i++].text;
      if (isBracket(atoms[i])) {
        i++;
        return withPostfixes(`${a.text}${primes}(${inside()})`);
      }
      return withPostfixes(a.text + primes);
    }
    return withPostfixes(a.text);
  };

  const call = (): string => {
    const name = atoms[i++].text;
    let power = "";
    if (atoms[i]?.kind === "op" && atoms[i].text.startsWith("^")) {
      power = atoms[i++].text;
      // sin⁻¹: the inverse function, or 1/sin?
      if (power === "^(-1)") throw new NotMaths();
    }
    if (isBracket(atoms[i])) {
      i++;
      const args = inside();
      // sin²(x)³: not read.
      if (power && isPostfix(atoms[i] ?? { text: "", kind: "value" })) throw new NotMaths();
      return power ? `${name}(${args})${power}` : withPostfixes(`${name}(${args})`);
    }
    const factors: string[] = [];
    while (i < atoms.length && (atoms[i].kind === "value" || (atoms[i].kind === "open" && !isBracket(atoms[i])))) {
      const next = atoms[i];
      if (factors.length && isDigit(next)) throw new NotMaths();
      factors.push(unit());
    }
    if (factors.length === 0) throw new NotMaths();
    // sin x(x + 1): is the bracket in the argument or a factor after it?
    if (isBracket(atoms[i])) throw new NotMaths();
    return `${name}(${factors.join("*")})${power}`;
  };

  /** Values and operators up to a close (when `closed`) or the end. */
  const sequence = (closed: boolean): string => {
    let text = "";
    // The value before, as written: a bare number before a fraction is a mixed number.
    let previous: string | null = null;
    while (i < atoms.length) {
      const a = atoms[i];
      if (a.kind === "close") {
        if (!closed) throw new NotMaths();
        return text;
      }
      if (a.kind === "op") {
        if (isPostfix(a)) throw new NotMaths();
        text += a.text;
        i++;
        previous = null;
        continue;
      }
      // 2½: a mixed number, or 2 · ½?
      if (previous !== null && /^[0-9.]+$/.test(previous) && a.fraction) throw new NotMaths();
      const value = unit();
      if (previous !== null) text += "*";
      text += value;
      previous = value;
    }
    if (closed) throw new NotMaths();
    return text;
  };

  return sequence(false);
}
