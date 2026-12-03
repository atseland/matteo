"use client";

import { useMemo, useSyncExternalStore } from "react";
import {
  DEFAULT_DISPLAY,
  DISPLAY_COOKIE,
  DISPLAY_COOKIE_MAX_AGE,
  displayAttributes,
  parseDisplay,
  serializeDisplay,
  type DisplaySettings,
} from "@/lib/display";

/** Fired when the student changes a display setting, so open parts of the page follow. */
const DISPLAY_EVENT = "display-settings-changed";

function readCookie(): string | undefined {
  const prefix = `${DISPLAY_COOKIE}=`;
  return document.cookie
    .split("; ")
    .find((c) => c.startsWith(prefix))
    ?.slice(prefix.length);
}

/**
 * Save the settings for this device and apply them at once: the cookie makes the server render them on the next page,
 * the attributes on <html> change this one.
 */
export function saveDisplaySettings(settings: DisplaySettings) {
  const secure = window.location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${DISPLAY_COOKIE}=${serializeDisplay(settings)}; path=/; max-age=${DISPLAY_COOKIE_MAX_AGE}; samesite=lax${secure}`;
  const root = document.documentElement;
  for (const [name, value] of Object.entries(displayAttributes(settings))) {
    if (value === undefined) root.removeAttribute(name);
    else root.setAttribute(name, value);
  }
  window.dispatchEvent(new Event(DISPLAY_EVENT));
}

function subscribe(onChange: () => void) {
  window.addEventListener(DISPLAY_EVENT, onChange);
  return () => window.removeEventListener(DISPLAY_EVENT, onChange);
}

const serverSnapshot = () => serializeDisplay(DEFAULT_DISPLAY);
const clientSnapshot = () => readCookie() ?? serverSnapshot();

/** The display settings on this device. */
export function useDisplaySettings(): DisplaySettings {
  const value = useSyncExternalStore(subscribe, clientSnapshot, serverSnapshot);
  return useMemo(() => parseDisplay(value), [value]);
}

/** «Åpne grafer som tabell»: a graph opens on its table of values instead of the drawing. */
export function useGraphsAsTable(): boolean {
  return useDisplaySettings().graphsAsTable;
}

/**
 * Less motion: the student's own choice, or the device's. For code that moves things itself (smooth scrolling), which
 * the CSS rule can't reach.
 */
export function prefersLessMotion(): boolean {
  if (typeof window === "undefined") return false;
  return (
    document.documentElement.dataset.motion === "reduce" || window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
