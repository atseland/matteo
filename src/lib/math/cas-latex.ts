/**
 * Giac (CAS) expressions as a maths book prints them: «(x^2-4)/(x-2)» becomes \frac{x^{2}-4}{x-2}. The tools speak
 * Giac (graphs, the board's checks); the student should never see `*`, `^`, `/` or `sqrt`. A small tokenizer and a
 * precedence parser build a tree, and a printer writes standard LaTeX for KaTeX. Deterministic and pure; anything it
 * doesn't understand gives null, and the caller shows the raw text instead. Giac's own latex() is not used: it
 * prints `12\cdot x^{2}` for 12x² and loses the derivative in diff(x^4,x,2).
 *
 * Giac's meaning wins where it differs from school notation: log(x) is the natural logarithm (printed \ln), log10
 * and lg are base 10.
 */

type Node =
  | { t: "num"; text: string }
  | { t: "sym"; name: string; primes: number }
  | { t: "neg"; x: Node }
  | { t: "add"; terms: { minus: boolean; x: Node }[] }
  | { t: "mul"; factors: Node[] }
  | { t: "div"; n: Node; d: Node }
  | { t: "pow"; b: Node; e: Node }
  | { t: "call"; name: string; primes: number; args: Node[] }
  | { t: "fact"; x: Node }
  | { t: "list"; items: Node[] }
  | { t: "range"; from: Node; to: Node }
  | { t: "rel"; ops: string[]; xs: Node[] }
  | { t: "logic"; ops: string[]; xs: Node[] };

type Token = { k: "num" | "id" | "op"; v: string };

const MAX_LENGTH = 600;
const MAX_DEPTH = 60;

class Unsupported extends Error {}

/** Unicode a student or a model might write, as Giac's ASCII. */
const UNICODE: Record<string, string> = {
  "−": "-",
  "–": "-",
  "·": "*",
  "×": "*",
  "÷": "/",
  "≤": "<=",
  "≥": ">=",
  "≠": "!=",
  "π": "pi",
  "∞": "infinity",
  "√": "sqrt",
};

const OPERATORS = ["<=", ">=", "==", "!=", "<>", ":=", "..", "**", "&&", "||", "+", "-", "*", "/", "^", "(", ")", "[", "]", ",", "=", "<", ">", "!", "'", "|"];

function tokenize(source: string): Token[] {
  const s = source.replace(/[−–·×÷≤≥≠π∞√]/g, (c) => {
    const word = UNICODE[c];
    // A word must not run into a neighbouring name: «2π» is 2*pi's tokens, «πx» stays apart.
    return /[a-z]/.test(word) ? ` ${word} ` : word;
  });
  const out: Token[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const num = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(s.slice(i));
    // «1..3» is a range, not the number «1.».
    if (num && !(num[1].endsWith(".") && s[i + num[1].length] === ".")) {
      out.push({ k: "num", v: num[0] });
      i += num[0].length;
      continue;
    }
    if (num) {
      const whole = /^\d+/.exec(s.slice(i))![0];
      out.push({ k: "num", v: whole });
      i += whole.length;
      continue;
    }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i));
    if (id) {
      out.push({ k: "id", v: id[0] });
      i += id[0].length;
      continue;
    }
    const op = OPERATORS.find((o) => s.startsWith(o, i));
    if (!op) throw new Unsupported(`character ${c}`);
    out.push({ k: "op", v: op === "**" ? "^" : op === "<>" ? "!=" : op === "&&" ? "and" : op === "||" ? "or" : op });
    i += op.length;
  }
  return out;
}

const RELATIONS = new Set(["=", "==", "!=", "<", "<=", ">", ">=", ":="]);

class Parser {
  private at = 0;
  private depth = 0;
  constructor(private tokens: Token[]) {}

  parse(): Node {
    const node = this.logic();
    if (this.at < this.tokens.length) throw new Unsupported(`unexpected ${this.tokens[this.at].v}`);
    return node;
  }

  private peek(offset = 0): Token | undefined {
    return this.tokens[this.at + offset];
  }
  private isOp(v: string, offset = 0) {
    const t = this.peek(offset);
    return t?.k === "op" && t.v === v;
  }
  private isWord(v: string) {
    const t = this.peek();
    return t?.k === "id" && t.v === v;
  }
  private expect(v: string) {
    if (!this.isOp(v)) throw new Unsupported(`expected ${v}`);
    this.at++;
  }
  private enter() {
    if (++this.depth > MAX_DEPTH) throw new Unsupported("too deep");
  }

  private logic(): Node {
    const xs = [this.relation()];
    const ops: string[] = [];
    while (this.isWord("and") || this.isWord("or") || this.isOp("and") || this.isOp("or")) {
      ops.push(this.tokens[this.at++].v);
      xs.push(this.relation());
    }
    return ops.length ? { t: "logic", ops, xs } : xs[0];
  }

  private relation(): Node {
    const xs = [this.range()];
    const ops: string[] = [];
    while (this.peek()?.k === "op" && RELATIONS.has(this.peek()!.v)) {
      ops.push(this.tokens[this.at++].v);
      xs.push(this.range());
    }
    return ops.length ? { t: "rel", ops, xs } : xs[0];
  }

  private range(): Node {
    const from = this.sum();
    if (!this.isOp("..")) return from;
    this.at++;
    return { t: "range", from, to: this.sum() };
  }

  private sum(): Node {
    this.enter();
    const terms: { minus: boolean; x: Node }[] = [{ minus: false, x: this.product() }];
    while (this.isOp("+") || this.isOp("-")) {
      const minus = this.tokens[this.at++].v === "-";
      terms.push({ minus, x: this.product() });
    }
    this.depth--;
    return terms.length === 1 ? terms[0].x : { t: "add", terms };
  }

  /** Whether the next token starts a factor written right after another one: «2x», «2(x+1)», «(x+1)(x-1)». */
  private implicitNext(): boolean {
    const t = this.peek();
    if (!t) return false;
    if (t.k === "id") return t.v !== "and" && t.v !== "or";
    return t.k === "op" && t.v === "(";
  }

  private product(): Node {
    let node = this.unary();
    const factors: Node[] = [];
    const flush = () => {
      if (factors.length) {
        node = { t: "mul", factors: [node, ...factors] };
        factors.length = 0;
      }
    };
    for (;;) {
      if (this.isOp("*")) {
        this.at++;
        factors.push(this.unary());
      } else if (this.isOp("/")) {
        this.at++;
        flush();
        const d = this.unary();
        // -b/(2a) is read as -(b/(2a)): the sign stands in front of the fraction.
        node = node.t === "neg" ? { t: "neg", x: { t: "div", n: node.x, d } } : { t: "div", n: node, d };
      } else if (this.implicitNext()) {
        factors.push(this.unary());
      } else break;
    }
    flush();
    return node;
  }

  private unary(): Node {
    if (this.isOp("-")) {
      this.at++;
      return { t: "neg", x: this.unary() };
    }
    if (this.isOp("+")) {
      this.at++;
      return this.unary();
    }
    return this.power();
  }

  private power(): Node {
    const base = this.postfix();
    if (!this.isOp("^")) return base;
    this.at++;
    // Right-associative, and the exponent may have its own sign: 2^-x, x^2^3 = x^(2^3).
    return { t: "pow", b: base, e: this.unary() };
  }

  private postfix(): Node {
    let node = this.primary();
    while (this.isOp("!")) {
      this.at++;
      node = { t: "fact", x: node };
    }
    return node;
  }

  private args(close: string): Node[] {
    const items: Node[] = [];
    if (this.isOp(close)) {
      this.at++;
      return items;
    }
    for (;;) {
      items.push(this.logic());
      if (this.isOp(",")) {
        this.at++;
        continue;
      }
      this.expect(close);
      return items;
    }
  }

  private primary(): Node {
    this.enter();
    const t = this.peek();
    if (!t) throw new Unsupported("unexpected end");
    let node: Node;
    if (t.k === "num") {
      this.at++;
      node = { t: "num", text: t.v };
    } else if (t.k === "id") {
      this.at++;
      let primes = 0;
      while (this.isOp("'")) {
        this.at++;
        primes++;
      }
      if (this.isOp("(")) {
        this.at++;
        node = { t: "call", name: t.v, primes, args: this.args(")") };
      } else node = { t: "sym", name: t.v, primes };
    } else if (t.v === "(") {
      this.at++;
      node = this.logic();
      this.expect(")");
    } else if (t.v === "[") {
      this.at++;
      node = { t: "list", items: this.args("]") };
    } else if (t.v === "|") {
      this.at++;
      node = { t: "call", name: "abs", primes: 0, args: [this.sum()] };
      this.expect("|");
    } else throw new Unsupported(`unexpected ${t.v}`);
    this.depth--;
    return node;
  }
}

const GREEK = new Set([
  "alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta", "iota", "kappa", "lambda", "mu", "nu", "xi",
  "rho", "sigma", "tau", "upsilon", "phi", "chi", "psi", "omega", "Gamma", "Delta", "Theta", "Lambda", "Xi", "Pi",
  "Sigma", "Phi", "Psi", "Omega",
]);

/** Functions with their own LaTeX operator name, printed with brackets: \sin(x). */
const OPERATOR_NAMES: Record<string, string> = {
  sin: "\\sin", cos: "\\cos", tan: "\\tan", cot: "\\cot", sec: "\\sec", csc: "\\csc",
  asin: "\\arcsin", acos: "\\arccos", atan: "\\arctan", arcsin: "\\arcsin", arccos: "\\arccos", arctan: "\\arctan",
  sinh: "\\sinh", cosh: "\\cosh", tanh: "\\tanh",
  ln: "\\ln", log: "\\ln", log10: "\\lg", lg: "\\lg",
  max: "\\max", min: "\\min", gcd: "\\gcd", det: "\\det",
};

const TRIG = new Set(["sin", "cos", "tan", "cot", "sec", "csc", "sinh", "cosh", "tanh"]);

/** A number with a decimal comma, as in Norwegian print; 1.5e-05 as 1{,}5 \cdot 10^{-5}. */
function number(text: string): string {
  const [mantissa, exponent] = text.toLowerCase().split("e");
  let m = mantissa.startsWith(".") ? `0${mantissa}` : mantissa;
  if (m.endsWith(".")) m = m.slice(0, -1);
  m = m.replace(".", "{,}");
  if (exponent === undefined) return m;
  const e = String(Number(exponent));
  return m === "1" ? `10^{${e}}` : `${m}\\cdot 10^{${e}}`;
}

function symbol(name: string, primes = 0): string {
  const tick = "'".repeat(primes);
  if (name === "pi") return `\\pi${tick}`;
  if (name === "infinity" || name === "inf") return "\\infty";
  if (GREEK.has(name)) return `\\${name}${tick}`;
  // x1, x_1 → x_{1}; a longer name keeps its letters together.
  const sub = /^([A-Za-z]+)_?(\d+|_[A-Za-z0-9]+)$/.exec(name);
  if (sub && sub[1].length === 1) return `${sub[1]}_{${sub[2].replace(/^_/, "")}}${tick}`;
  if (name.length === 1) return `${name}${tick}`;
  return `\\mathit{${name.replace(/_/g, "\\_")}}${tick}`;
}

const tall = (latex: string) => /\\(frac|dfrac|sqrt|sum|int|prod|lim)/.test(latex);
const paren = (latex: string) => (tall(latex) ? `\\left(${latex}\\right)` : `(${latex})`);
const bars = (latex: string) => (tall(latex) ? `\\left|${latex}\\right|` : `|${latex}|`);

/** Precedence of a printed node: what it binds as tightly as. */
function level(n: Node): number {
  switch (n.t) {
    case "logic":
      return 0;
    case "rel":
      return 1;
    case "range":
      return 2;
    case "add":
      return 3;
    case "neg":
      return 4;
    case "mul":
    case "div":
      return 5;
    case "pow":
      return 6;
    default:
      return 7;
  }
}

/** The node's LaTeX in brackets when it binds more loosely than `min`. */
function wrapped(n: Node, min: number): string {
  const latex = print(n);
  return level(n) < min ? paren(latex) : latex;
}

/** How a factor begins: with a digit, a minus, or something else (a letter, a bracket, a command). */
function startsWithDigit(n: Node): boolean {
  if (n.t === "num") return true;
  if (n.t === "pow") return startsWithDigit(n.b);
  if (n.t === "mul") return startsWithDigit(n.factors[0]);
  if (n.t === "fact") return startsWithDigit(n.x);
  return false;
}

/** Whether two factors can stand side by side («2x», «x(x+1)») or need a dot between them. */
function needsDot(a: Node, b: Node): boolean {
  if (startsWithDigit(b) || b.t === "neg" || b.t === "div") return true;
  // After a function's brackets, only another bracket or function reads well side by side: sin(x)cos(x).
  const aEndsInCall = a.t === "call" || (a.t === "pow" && a.b.t === "call") || a.t === "fact";
  if (aEndsInCall) return !(b.t === "call" || b.t === "add" || (b.t === "pow" && b.b.t === "call"));
  if (a.t === "sym" && b.t === "sym") return a.name.length > 1 && !GREEK.has(a.name) && a.name !== "pi";
  return false;
}

function printMul(factors: Node[]): string {
  let out = "";
  factors.forEach((f, i) => {
    // The first factor may carry the product's sign: -2x.
    const latex = i === 0 && f.t === "neg" ? print(f) : wrapped(f, f.t === "div" ? 5 : 6);
    if (i === 0) out = latex;
    else out += needsDot(factors[i - 1], f) ? `\\cdot ${latex}` : ` ${latex}`;
  });
  return out;
}

/** A derivative: (x^4)'' for x, d/dt for another variable. */
function printDiff(args: Node[]): string {
  const [f, v = { t: "sym", name: "x", primes: 0 }, times] = args;
  if (!f || v.t !== "sym" || args.length > 3) throw new Unsupported("diff");
  let n = 1;
  if (times) {
    if (times.t !== "num" || !/^\d+$/.test(times.text)) throw new Unsupported("diff order");
    n = Number(times.text);
  }
  const variable = symbol(v.name);
  // f(x) differentiated by x is f'(x).
  if (f.t === "call" && f.args.length === 1 && f.args[0].t === "sym" && f.args[0].name === v.name && /^[a-zA-Z]$/.test(f.name) && n <= 3) {
    return `${f.name}${"'".repeat(f.primes + n)}(${variable})`;
  }
  if (v.name === "x" && n <= 3) {
    const inner = print(f);
    return `${f.t === "sym" ? inner : paren(inner)}${"'".repeat(n)}`;
  }
  const order = n === 1 ? "" : `^{${n}}`;
  return `\\frac{d${order}}{d${variable}${order}}${paren(print(f))}`;
}

function printCall(n: Extract<Node, { t: "call" }>): string {
  const { name, args } = n;
  const arg = (i: number) => {
    const a = args[i];
    if (!a) throw new Unsupported(`${name} needs more arguments`);
    return print(a);
  };
  const one = () => {
    if (args.length !== 1) throw new Unsupported(`${name} takes one argument`);
    return arg(0);
  };
  switch (name) {
    case "sqrt":
      return `\\sqrt{${one()}}`;
    case "exp":
      return `e^{${one()}}`;
    case "abs":
    case "norm":
      return bars(one());
    case "nthroot":
    case "surd":
      if (args.length !== 2) throw new Unsupported(name);
      return `\\sqrt[${arg(1)}]{${arg(0)}}`;
    case "root":
      if (args.length !== 2) throw new Unsupported(name);
      return `\\sqrt[${arg(0)}]{${arg(1)}}`;
    case "logb":
      if (args.length !== 2) throw new Unsupported(name);
      return `\\log_{${arg(1)}}${paren(arg(0))}`;
    case "floor":
      return `\\left\\lfloor ${one()}\\right\\rfloor`;
    case "ceil":
      return `\\left\\lceil ${one()}\\right\\rceil`;
    case "diff":
    case "derive":
      return printDiff(args);
    case "int":
    case "integrate": {
      if (args.length !== 2 && args.length !== 4) throw new Unsupported(name);
      const dx = args[1].t === "sym" ? `\\,d${symbol(args[1].name)}` : "";
      if (!dx) throw new Unsupported("int variable");
      const body = args[0].t === "add" ? paren(arg(0)) : arg(0);
      return args.length === 4 ? `\\int_{${arg(2)}}^{${arg(3)}} ${body}${dx}` : `\\int ${body}${dx}`;
    }
    case "limit": {
      // limit(f,x,a[,dir]) or limit(f,x=a[,dir]).
      let variable: Node | undefined;
      let at: Node | undefined;
      let dir: Node | undefined;
      if (args[1]?.t === "rel" && args[1].ops.length === 1 && args[1].ops[0] === "=") {
        [variable, at] = args[1].xs;
        dir = args[2];
        if (args.length > 3) throw new Unsupported(name);
      } else {
        [, variable, at, dir] = args;
        if (args.length < 3 || args.length > 4) throw new Unsupported(name);
      }
      if (!variable || !at || variable.t !== "sym") throw new Unsupported(name);
      let side = "";
      if (dir) {
        const v = print(dir);
        side = v === "1" ? "^{+}" : v === "-1" ? "^{-}" : "";
        if (!side) throw new Unsupported("limit direction");
      }
      const body = args[0].t === "add" ? paren(arg(0)) : arg(0);
      return `\\lim_{${symbol(variable.name)}\\to ${print(at)}${side}} ${body}`;
    }
    case "sum":
    case "product": {
      const big = name === "sum" ? "\\sum" : "\\prod";
      let k: Node | undefined;
      let from: Node | undefined;
      let to: Node | undefined;
      if (args.length === 4) [, k, from, to] = args;
      else if (args.length === 2 && args[1].t === "rel" && args[1].xs[1].t === "range") {
        k = args[1].xs[0];
        from = args[1].xs[1].from;
        to = args[1].xs[1].to;
      } else throw new Unsupported(name);
      if (!k || !from || !to || k.t !== "sym") throw new Unsupported(name);
      const body = args[0].t === "add" ? paren(arg(0)) : arg(0);
      return `${big}_{${symbol(k.name)}=${print(from)}}^{${print(to)}} ${body}`;
    }
    case "piecewise":
    case "when": {
      // piecewise(cond1, a, cond2, b, …[, otherwise]) as cases, the value first and its condition after.
      if (args.length < 2) throw new Unsupported(name);
      const rows: string[] = [];
      for (let i = 0; i + 1 < args.length; i += 2) rows.push(`${print(args[i + 1])}, & ${print(args[i])}`);
      if (args.length % 2) rows.push(`${print(args[args.length - 1])}, & \\text{ellers}`);
      return `\\begin{cases} ${rows.join(" \\\\ ")} \\end{cases}`;
    }
    case "dot":
      if (args.length !== 2) throw new Unsupported(name);
      return `${wrapped(args[0], 6)}\\cdot ${wrapped(args[1], 6)}`;
  }
  const list = args.map(print).join(", ");
  const tick = "'".repeat(n.primes);
  if (OPERATOR_NAMES[name]) return `${OPERATOR_NAMES[name]}${tick}${paren(list)}`;
  // f(x), g'(x), or a CAS command by its name.
  const head = /^[A-Za-z]$/.test(name) ? `${name}${tick}` : `\\operatorname{${name.replace(/_/g, "\\_")}}${tick}`;
  return `${head}${paren(list)}`;
}

const REL: Record<string, string> = { "=": "=", "==": "=", ":=": "=", "!=": "\\neq", "<": "<", "<=": "\\le", ">": ">", ">=": "\\ge" };

function print(n: Node): string {
  switch (n.t) {
    case "num":
      return number(n.text);
    case "sym":
      return symbol(n.name, n.primes);
    case "neg":
      return `-${wrapped(n.x, n.x.t === "neg" ? 7 : 5)}`;
    case "add":
      return n.terms
        .map(({ minus, x }, i) => {
          // a + (-b) is a - b; a - (-b) keeps its brackets.
          if (!minus && i > 0 && x.t === "neg") return `-${wrapped(x.x, 4)}`;
          const latex = i === 0 ? print(x) : wrapped(x, minus ? 5 : 4);
          return i === 0 ? latex : `${minus ? "-" : "+"}${latex}`;
        })
        .join("");
    case "mul":
      return printMul(n.factors);
    case "div":
      return `\\frac{${print(n.n)}}{${print(n.d)}}`;
    case "pow": {
      const e = print(n.e);
      // sin(x)^2 is printed \sin^{2}(x), as in a book.
      if (n.b.t === "call" && TRIG.has(n.b.name) && n.b.args.length === 1 && n.b.primes === 0) {
        return `${OPERATOR_NAMES[n.b.name]}^{${e}}${paren(print(n.b.args[0]))}`;
      }
      const atomic = n.b.t === "sym" || (n.b.t === "num" && /^\d+$/.test(n.b.text)) || (n.b.t === "call" && /^(abs|norm|floor|ceil)$/.test(n.b.name));
      const base = atomic ? print(n.b) : paren(print(n.b));
      return `${base}^{${e}}`;
    }
    case "call":
      return printCall(n);
    case "fact":
      return `${wrapped(n.x, 7)}!`;
    case "list":
      return `\\left[${n.items.map(print).join(", ")}\\right]`;
    case "range":
      return `${print(n.from)},\\dots,${print(n.to)}`;
    case "rel":
      return n.xs.map((x, i) => (i === 0 ? print(x) : ` ${REL[n.ops[i - 1]]} ${print(x)}`)).join("");
    case "logic":
      return n.xs.map((x, i) => (i === 0 ? print(x) : ` \\text{ ${n.ops[i - 1] === "and" ? "og" : "eller"} } ${print(x)}`)).join("");
  }
}

/** A Giac expression as LaTeX, or null when it isn't one this printer understands (show the raw text then). */
export function casToLatex(expression: string): string | null {
  const source = expression.trim();
  if (!source || source.length > MAX_LENGTH) return null;
  try {
    return print(new Parser(tokenize(source)).parse());
  } catch (error) {
    if (error instanceof Unsupported) return null;
    throw error;
  }
}
