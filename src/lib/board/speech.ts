/**
 * Norwegian speech for a term, read from the tree, never from LaTeX: what a screen reader says for a term on the board
 * (aria-label) and what the pointer chip names. A node this module doesn't know how to read gives null rather than a
 * wrong reading, so the caller falls back to something honest («et uttrykk»).
 */
import { CONSTANTS, GAP_NAME, type CasNode } from "./expr";

const NUMBERS = ["null", "en", "to", "tre", "fire", "fem", "seks", "sju", "åtte", "ni", "ti", "elleve", "tolv"];
const DENOMINATORS: Record<number, [string, string]> = {
  2: ["halv", "halve"],
  3: ["tredjedel", "tredjedeler"],
  4: ["fjerdedel", "fjerdedeler"],
  5: ["femtedel", "femtedeler"],
  6: ["sjettedel", "sjettedeler"],
  7: ["sjuendedel", "sjuendedeler"],
  8: ["åttendedel", "åttendedeler"],
  9: ["niendedel", "niendedeler"],
  10: ["tidel", "tideler"],
};
const GREEK: Record<string, string> = {
  alpha: "alfa", beta: "beta", gamma: "gamma", delta: "delta", epsilon: "epsilon", theta: "theta", lambda: "lambda",
  mu: "my", sigma: "sigma", phi: "fi", omega: "omega", Delta: "stor delta", pi: "pi",
};
const FUNCTIONS: Record<string, string> = {
  sin: "sinus til", cos: "cosinus til", tan: "tangens til", sinh: "hyperbolsk sinus til", cosh: "hyperbolsk cosinus til",
  tanh: "hyperbolsk tangens til", asin: "arcsinus til", acos: "arccosinus til", atan: "arctangens til",
  arcsin: "arcsinus til", arccos: "arccosinus til", arctan: "arctangens til", ln: "ln av", log: "ln av", lg: "lg av",
  log10: "lg av", sqrt: "kvadratroten av", abs: "absoluttverdien av", floor: "heltallsdelen av",
};
const RELATIONS: Record<string, string> = {
  "=": "er lik", "==": "er lik", "!=": "er ikke lik", "<": "er mindre enn", "<=": "er mindre enn eller lik",
  ">": "er større enn", ">=": "er større enn eller lik",
};
const POWERS: Record<string, string> = { "2": "i andre", "3": "i tredje" };

class Unreadable extends Error {}

const primes = (n: number) => (n === 0 ? "" : n === 1 ? " derivert" : n === 2 ? " dobbeltderivert" : ` derivert ${n} ganger`);

function name(n: string, roleNames: ReadonlySet<string>): string {
  if (n === "infinity" || n === "inf") return "uendelig";
  if (Object.hasOwn(GREEK, n)) return GREEK[n];
  if (roleNames.has(n) || CONSTANTS.has(n)) return n;
  // x1 and x_1: «x 1».
  const sub = /^([A-Za-z])_?(\d+)$/.exec(n);
  if (sub) return `${sub[1]} ${sub[2]}`;
  if (/^[A-Za-z]$/.test(n)) return n;
  throw new Unreadable(n);
}

function number(text: string): string {
  if (/e/i.test(text)) throw new Unreadable(text);
  return text.replace(".", ",");
}

/** Whether a node is read as one word or number, so it needs no «parentes» round it. */
const atomic = (n: CasNode): boolean => n.t === "num" || n.t === "sym" || (n.t === "pow" && atomic(n.b) && atomic(n.e)) || n.t === "call";

/**
 * Whether a node is heard as one closed unit, so it needs no spoken boundary as a function's argument or an exponent:
 * a number, a letter, or a function of such (sinus til x). sin(x+1) is «sinus til parentes x pluss 1 slutt
 * parentes», so it can't be heard as sin(x) + 1; 2^(3^x) ends its exponent aloud, so it can't be (2^3)^x.
 */
const tight = (n: CasNode): boolean => n.t === "num" || n.t === "sym" || (n.t === "call" && n.args.every(tight));

/** An argument, with its boundary spoken when it is compound. */
const argument = (n: CasNode, roles: ReadonlySet<string>) => (tight(n) ? say(n, roles) : `parentes ${say(n, roles)} slutt parentes`);

/** An exponent, with its end spoken when it is compound. */
const exponent = (n: CasNode, roles: ReadonlySet<string>) => (tight(n) ? say(n, roles) : `${say(n, roles)}, slutt eksponent`);

function bracketed(n: CasNode, roles: ReadonlySet<string>): string {
  return n.t === "add" || n.t === "neg" ? `parentes ${say(n, roles)} slutt parentes` : say(n, roles);
}

function say(n: CasNode, roles: ReadonlySet<string>): string {
  switch (n.t) {
    case "num":
      return number(n.text);
    case "sym":
      if (n.name === GAP_NAME) return "luke";
      return `${name(n.name, roles)}${primes(n.primes)}`;
    case "neg":
      return `minus ${bracketed(n.x, roles)}`;
    case "add":
      return n.terms
        .map((t, i) => {
          // A sum or a minus inside a sum was written in brackets (a run is not: it is a stretch of this sum).
          const inner = (t.x.t === "add" && !t.x.run) || t.x.t === "neg" ? bracketed(t.x, roles) : say(t.x, roles);
          if (i === 0) return t.minus ? `minus ${inner}` : inner;
          if (t.x.t === "add" && t.x.run && t.x.terms[0].minus && !t.minus) return inner;
          return `${t.minus ? "minus" : "pluss"} ${inner}`;
        })
        .join(" ");
    case "mul": {
      // 2x is «2 x», as it is read; other factors are joined by «ganger».
      const parts: string[] = [];
      n.factors.forEach((f, i) => {
        const plainFraction = f.t === "div" && atomic(f.n) && atomic(f.d);
        const spoken = f.t === "add" || f.t === "neg" || (f.t === "div" && !plainFraction) ? `parentes ${say(f, roles)} slutt parentes` : say(f, roles);
        const juxtaposed = i > 0 && n.factors[i - 1].t === "num" && (f.t === "sym" || (f.t === "pow" && f.b.t === "sym"));
        parts.push(i === 0 ? spoken : juxtaposed ? spoken : `ganger ${spoken}`);
      });
      return parts.join(" ");
    }
    case "div": {
      if (n.n.t === "num" && n.d.t === "num" && /^\d+$/.test(n.n.text) && /^\d+$/.test(n.d.text)) {
        const top = Number(n.n.text);
        const bottom = Number(n.d.text);
        if (Object.hasOwn(DENOMINATORS, bottom) && top >= 1 && top < NUMBERS.length) {
          const [one, many] = DENOMINATORS[bottom];
          return top === 1 ? (bottom === 2 ? "en halv" : `en ${one}`) : `${NUMBERS[top]} ${many}`;
        }
      }
      if (atomic(n.n) && atomic(n.d)) return `${say(n.n, roles)} delt på ${say(n.d, roles)}`;
      return `brøken med teller ${say(n.n, roles)} og nevner ${say(n.d, roles)}`;
    }
    case "pow": {
      const base = n.b.t === "sym" && n.b.name === "e" ? "e" : argument(n.b, roles);
      if (n.e.t === "num" && Object.hasOwn(POWERS, n.e.text)) return `${base} ${POWERS[n.e.text]}`;
      return `${base} opphøyd i ${exponent(n.e, roles)}`;
    }
    case "call":
      return call(n, roles);
    case "prime":
      return `den ${n.n === 1 ? "deriverte" : n.n === 2 ? "dobbeltderiverte" : `${n.n}. deriverte`} av ${say(n.x, roles)}`;
    case "fact":
      return `${bracketed(n.x, roles)} fakultet`;
    case "list":
      return `vektoren med komponentene ${n.items.map((x) => say(x, roles)).join(" og ")}`;
    case "rel":
      return n.xs.map((x, i) => (i === 0 ? say(x, roles) : `${RELATIONS[n.ops[i - 1]] ?? unreadable(n.ops[i - 1])} ${say(x, roles)}`)).join(" ");
    case "logic":
      return n.xs.map((x, i) => (i === 0 ? say(x, roles) : `${n.ops[i - 1] === "and" ? "og" : "eller"} ${say(x, roles)}`)).join(" ");
    default:
      throw new Unreadable(n.t);
  }
}

function unreadable(what: string): never {
  throw new Unreadable(what);
}

function call(n: Extract<CasNode, { t: "call" }>, roles: ReadonlySet<string>): string {
  const args = n.args.map((a) => argument(a, roles));
  if (n.name === "exp" && n.primes === 0 && args.length === 1) return `e opphøyd i ${exponent(n.args[0], roles)}`;
  if (Object.hasOwn(FUNCTIONS, n.name) && n.primes === 0 && args.length === 1) return `${FUNCTIONS[n.name]} ${args[0]}`;
  if ((n.name === "nthroot" || n.name === "surd") && args.length === 2) return `roten av grad ${args[1]} av ${args[0]}`;
  if (n.name === "diff" && args.length >= 1 && args.length <= 2) return `den deriverte av ${args[0]}`;
  if (n.name === "limit" && args.length === 3) return `grenseverdien av ${args[0]} når ${args[1]} går mot ${args[2]}`;
  // f(x), g'(x), and a role used as a function: ytre(indre(x)).
  if (/^[a-zA-Z]$/.test(n.name) || roles.has(n.name)) return `${n.name}${primes(n.primes)} av ${args.join(" og ")}`;
  throw new Unreadable(n.name);
}

/**
 * A term read aloud in Norwegian («2 x ganger e opphøyd i x»), or null when the tree holds something this module
 * doesn't know how to read. `roleNames` are names the tutor bound (ytre, indre), read as they are written.
 */
export function speak(n: CasNode, roleNames: ReadonlySet<string> = new Set()): string | null {
  try {
    return say(n, roleNames).replace(/\s+/g, " ").trim();
  } catch (error) {
    if (error instanceof Unreadable) return null;
    throw error;
  }
}
