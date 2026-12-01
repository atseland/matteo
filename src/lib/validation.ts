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
