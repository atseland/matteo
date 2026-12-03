/**
 * Numeric limits from the environment. An unset or empty variable gives the default; anything that is not a whole
 * number at or above `min` throws, so a typo in deploy/.env stops the server instead of silently disabling a limit
 * (`Number("4o")` is NaN, and every comparison with NaN is false).
 */
export function envInt(name: string, fallback: number, { min = 0 }: { min?: number } = {}): number {
  const raw = process.env[name]?.trim();
  if (raw === undefined || raw === "") return fallback;
  if (!/^-?\d+$/.test(raw)) throw new Error(`${name} must be a whole number, got "${raw}"`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min) {
    throw new Error(`${name} must be a whole number of at least ${min}, got "${raw}"`);
  }
  return value;
}
