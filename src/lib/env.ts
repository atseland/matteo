/**
 * An integer setting from the environment. A missing, empty or non-numeric value gives `fallback`; a value below
 * `min` is raised to it, so a typo in the server's settings can't turn a limit into zero or a negative number.
 */
export function envInt(name: string, fallback: number, { min }: { min?: number } = {}): number {
  const raw = process.env[name]?.trim();
  const value = raw ? Number(raw) : NaN;
  const n = Number.isFinite(value) ? Math.trunc(value) : fallback;
  return min === undefined ? n : Math.max(min, n);
}
