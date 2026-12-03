/**
 * Normalize user input before it is stored and sent to the model.
 *
 * HTML is deliberately left alone: user text is rendered as plain text by
 * React and assistant output by react-markdown (which ignores raw HTML), so
 * there is nothing to escape here. Stripping "<...>" would also corrupt
 * inequalities such as "x < 3 og y > 2". Only invisible control characters
 * (except tab and newline) are removed.
 */
export function sanitizeText(input: string): string {
  return input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
}

/** Validate and constrain message length. */
export function validateMessageLength(text: string, maxLength = 5000): string | null {
  if (text.length > maxLength) {
    return `Meldingen er for lang. Maks ${maxLength} tegn.`;
  }
  return null;
}

/** A lone UTF-16 surrogate: half a character, which Postgres's jsonb turns away. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * Text from a model or a client made safe to stream and store: NUL is removed (Postgres text and jsonb can't hold it)
 * and half characters become U+FFFD. Everything else is kept.
 */
export function storableText(input: string): string {
  return input.replace(/\u0000/g, "").replace(LONE_SURROGATE, "�");
}

/** `storableText` on every string in a JSON-like value (objects, arrays), keys included. */
export function storable<T>(value: T): T {
  if (typeof value === "string") return storableText(value) as T;
  if (Array.isArray(value)) return value.map(storable) as T;
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [storableText(k), storable(v)])) as T;
  }
  return value;
}
