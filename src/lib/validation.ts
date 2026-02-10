/** Strip HTML tags from user input to prevent stored XSS. */
export function sanitizeText(input: string): string {
  return input.replace(/<[^>]*>/g, "");
}

/** Validate and constrain message length. */
export function validateMessageLength(
  text: string,
  maxLength = 5000
): string | null {
  if (text.length > maxLength) {
    return `Meldingen er for lang. Maks ${maxLength} tegn.`;
  }
  return null;
}
