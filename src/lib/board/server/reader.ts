/**
 * The line reader for the `{si, gjør}` protocol: the tutor writes its answer as text in one model message, the first
 * line a sentence for the chat, then one step per line as JSON. The reader cuts the stream into lines as they
 * complete and hands each on as a sentence or a step (JSON that may span lines). It knows nothing of the board; the
 * extension checks and runs what it gets. Ported from the campus tutor's reader, with the same rules: raw JSON is never
 * a sentence (text before a step on its line is dropped), code fences are skipped, and a broken answer drops its
 * half line.
 */

export type ReadItem =
  | { kind: "text"; text: string; raw: string }
  | { kind: "step"; value: unknown; raw: string }
  | { kind: "broken"; message: string; raw: string };

/** Longer than this, a step that hasn't closed is not JSON. */
const MAX_STEP_CHARS = 6000;

export class LineReader {
  private rest = "";
  private json = "";
  private jsonRaw: string[] = [];

  constructor(private readonly onItem: (item: ReadItem) => void) {}

  /** The next piece of the stream: each completed line is read. */
  feed(delta: string) {
    this.rest += delta;
    let i: number;
    while ((i = this.rest.indexOf("\n")) >= 0) {
      const line = this.rest.slice(0, i);
      this.rest = this.rest.slice(i + 1);
      this.line(line);
    }
  }

  /** The message ended: the last line is read too, and a step that never closed is broken. */
  end() {
    const last = this.rest;
    this.rest = "";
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
