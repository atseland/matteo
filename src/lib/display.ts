/**
 * The student's display settings (Innstillinger › Visning og tilgjengelighet): theme, text size, less motion, and
 * whether graphs open as a table. They belong to the device, so they live in a cookie: the root layout reads it and
 * puts them on <html> as data attributes, which globals.css styles. The page is right from the first paint, with no
 * inline script and no flash. Client-safe; the browser side is src/lib/client/display.ts.
 */

export const DISPLAY_COOKIE = "matteo-visning";
/** A year; the cookie is renewed whenever the student changes a setting. */
export const DISPLAY_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export const THEMES = ["system", "light", "dark", "contrast"] as const;
export type Theme = (typeof THEMES)[number];

export const TEXT_SIZES = ["normal", "large", "largest"] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

export type DisplaySettings = {
  theme: Theme;
  textSize: TextSize;
  /** Nothing slides, fades or blinks. The device's own setting applies too (prefers-reduced-motion). */
  reduceMotion: boolean;
  /** Graphs show their table of values first. */
  graphsAsTable: boolean;
};

export const DEFAULT_DISPLAY: DisplaySettings = {
  theme: "system",
  textSize: "normal",
  reduceMotion: false,
  graphsAsTable: false,
};

const pick = <T extends string>(options: readonly T[], value: string | undefined, fallback: T): T =>
  (options as readonly string[]).includes(value ?? "") ? (value as T) : fallback;

/** The cookie's value, e.g. "dark.large.1.0". Anything unknown falls back to the default. */
export function parseDisplay(value: string | undefined | null): DisplaySettings {
  if (!value || value.length > 64) return DEFAULT_DISPLAY;
  const [theme, textSize, motion, graphs] = value.split(".");
  return {
    theme: pick(THEMES, theme, DEFAULT_DISPLAY.theme),
    textSize: pick(TEXT_SIZES, textSize, DEFAULT_DISPLAY.textSize),
    reduceMotion: motion === "1",
    graphsAsTable: graphs === "1",
  };
}

export function serializeDisplay(settings: DisplaySettings): string {
  return [settings.theme, settings.textSize, settings.reduceMotion ? "1" : "0", settings.graphsAsTable ? "1" : "0"].join(".");
}

/** The data attributes on <html>. Defaults are left out, so a page without the cookie has none. */
export function displayAttributes(settings: DisplaySettings): Record<string, string | undefined> {
  return {
    "data-theme": settings.theme === "system" ? undefined : settings.theme,
    "data-text": settings.textSize === "normal" ? undefined : settings.textSize,
    "data-motion": settings.reduceMotion ? "reduce" : undefined,
    "data-graphs": settings.graphsAsTable ? "table" : undefined,
  };
}
