/**
 * The line reader for the `{si, gjør}` protocol: the tutor writes its answer as text in one model message, the first
 * line a sentence for the chat, then one step per line as JSON. The reader cuts the stream into lines as they
 * complete and hands each on as a sentence or a step (JSON that may span lines). It knows nothing of the board; the
 * extension checks and runs what it gets. Ported from the campus tutor's reader, with the same rules: raw JSON is never
 * a sentence (text before a step on its line is dropped), code fences are skipped, and a broken answer drops its
 * half line.
 *
 * While a step's line is still being written, the reader also hands on what of it is already whole (`partial`): the
 * members before `gjør` and each action that is closed and followed by another, so the board can show the first
 * action while the model writes the rest. The last action comes with the whole line, and so does everything after
 * `gjør` (`valg`).
 */

export type ReadItem =
  | { kind: "text"; text: string; raw: string }
  | { kind: "step"; value: unknown; raw: string }
  | { kind: "broken"; message: string; raw: string }
  /** The whole part of a step still being written: never counted as a line, and always followed by its `step`. */
  | { kind: "partial"; head: Record<string, unknown>; actions: unknown[]; raw: string };

/** What of a step being written is whole: the members before `gjør`, and the actions with another after them. */
export type StepPrefix = { head: Record<string, unknown>; actions: unknown[] };

/**
 * Reads the start of a step's JSON as far as it is whole. Null when it isn't the start of a JSON object or a member
 * before `gjør` can't be read (the whole line will say what is wrong). Pure, so it can be run on every delta.
 */
export function scanStepPrefix(text: string): StepPrefix | null {
  let i = 0;
  const n = text.length;
  const space = () => {
    while (i < n && /\s/.test(text[i])) i++;
  };
  /** The end (exclusive) of the string starting at i, or -1 while it isn't closed. */
  const stringEnd = (from: number) => {
    for (let j = from + 1; j < n; j++) {
      if (text[j] === "\\") j++;
      else if (text[j] === '"') return j + 1;
    }
    return -1;
  };
  /** The end (exclusive) of the value starting at i, or -1 while it isn't whole (a number at the end may go on). */
  const valueEnd = (from: number) => {
    if (text[from] === '"') return stringEnd(from);
    if (text[from] === "{" || text[from] === "[") {
      let depth = 0;
      for (let j = from; j < n; j++) {
        const c = text[j];
        if (c === '"') {
          const e = stringEnd(j);
          if (e < 0) return -1;
          j = e - 1;
        } else if (c === "{" || c === "[") depth++;
        else if (c === "}" || c === "]") {
          depth--;
          if (depth === 0) return j + 1;
        }
      }
      return -1;
    }
    const m = /^[^,}\]\s]+/.exec(text.slice(from));
    return m && from + m[0].length < n ? from + m[0].length : -1;
  };
  const parse = (from: number, to: number): { ok: true; value: unknown } | { ok: false } => {
    try {
      return { ok: true, value: JSON.parse(text.slice(from, to)) };
    } catch {
      return { ok: false };
    }
  };

  space();
  if (text[i] !== "{") return null;
  i++;
  const head: Record<string, unknown> = {};
  for (;;) {
    space();
    if (i >= n || text[i] === "}") return { head, actions: [] };
    if (text[i] !== '"') return null;
    const keyEnd = stringEnd(i);
    if (keyEnd < 0) return { head, actions: [] };
    const key = parse(i, keyEnd);
    if (!key.ok || typeof key.value !== "string") return null;
    i = keyEnd;
    space();
    if (i >= n) return { head, actions: [] };
    if (text[i] !== ":") return null;
    i++;
    space();
    if (i >= n) return { head, actions: [] };
    if (key.value === "gjør") break;
    const end = valueEnd(i);
    if (end < 0) return { head, actions: [] };
    const value = parse(i, end);
    if (!value.ok) return null;
    head[key.value] = value.value;
    i = end;
    space();
    if (text[i] === ",") i++;
    else return { head, actions: [] };
  }
  // The actions: each one whole, with a comma after it (the last comes with the whole line).
  const actions: unknown[] = [];
  if (text[i] !== "[") return { head, actions };
  i++;
  for (;;) {
    space();
    if (text[i] !== "{") return { head, actions };
    const end = valueEnd(i);
    if (end < 0) return { head, actions };
    const value = parse(i, end);
    if (!value.ok) return { head, actions };
    i = end;
    space();
    if (text[i] !== ",") return { head, actions };
    actions.push(value.value);
    i++;
  }
}

/** Longer than this, a step that hasn't closed is not JSON. */
const MAX_STEP_CHARS = 6000;

export class LineReader {
  private rest = "";
  private json = "";
  private jsonRaw: string[] = [];
  /** Actions of the step on the line being written that were handed on already. */
  private partials = 0;

  constructor(private readonly onItem: (item: ReadItem) => void) {}

  /** The next piece of the stream: each completed line is read. */
  feed(delta: string) {
    this.rest += delta;
    let i: number;
    while ((i = this.rest.indexOf("\n")) >= 0) {
      const line = this.rest.slice(0, i);
      this.rest = this.rest.slice(i + 1);
      this.partials = 0;
      this.line(line);
    }
    this.partial();
  }

  /** What of the step on the line still being written is whole, when more of it is (a step on one line only). */
  private partial() {
    if (this.json) return;
    let t = this.rest.trim();
    if (!t.startsWith("{")) {
      const brace = t.indexOf("{");
      if (brace <= 0 || !/"si"\s*:/.test(t)) return;
      t = t.slice(brace);
    }
    const prefix = scanStepPrefix(t);
    if (!prefix || prefix.actions.length <= this.partials) return;
    this.partials = prefix.actions.length;
    this.onItem({ kind: "partial", head: prefix.head, actions: prefix.actions, raw: t });
  }

  /** The message ended: the last line is read too, and a step that never closed is broken. */
  end() {
    const last = this.rest;
    this.rest = "";
    this.partials = 0;
    this.line(last);
    if (this.json) {
      const raw = this.jsonRaw.join("\n");
      this.json = "";
      this.jsonRaw = [];
      this.onItem({ kind: "broken", message: "steget var ikke gyldig JSON (husk \\\" for anførselstegn i teksten)", raw });
    }
  }

  /** The message was cut off: what is not a whole line is dropped, so the student never gets half a sentence. */
  discard() {
    this.rest = "";
    this.partials = 0;
    this.json = "";
    this.jsonRaw = [];
  }

  private line(raw: string) {
    let t = raw.trim();
    if (!t || t.startsWith("```")) return;
    // Raw JSON is never said, also when the model writes something before the step («Steg 1: {"si": …}»).
    const brace = t.indexOf("{");
    if (!this.json && brace > 0 && /"si"\s*:/.test(t)) t = t.slice(brace);
    if (!this.json && !t.startsWith("{")) {
      this.onItem({ kind: "text", text: t, raw });
      return;
    }
    this.json += t;
    this.jsonRaw.push(raw);
    let value: unknown;
    try {
      value = JSON.parse(this.json);
    } catch {
      if (this.json.length > MAX_STEP_CHARS) {
        const all = this.jsonRaw.join("\n");
        this.json = "";
        this.jsonRaw = [];
        this.onItem({ kind: "broken", message: "steget var ikke gyldig JSON", raw: all });
      }
      return;
    }
    const all = this.jsonRaw.join("\n");
    this.json = "";
    this.jsonRaw = [];
    this.onItem({ kind: "step", value, raw: all });
  }
}
