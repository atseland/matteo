"use client";

import { useEffect } from "react";

/**
 * What of the page is visible, as CSS variables on the root: `--synlig-hoyde` (the height) and `--synlig-topp` (where
 * it starts). A phone's own keyboard shrinks the visual viewport but not 100dvh, so the app sized from these keeps the
 * input above the keyboard. MathLive's keyboard is not the phone's: it lies over the page, and the app subtracts it
 * on its own (`--matte-tastatur`). While the student zooms in, and where there is no visual viewport, the variables
 * are not set and the app is 100dvh.
 */
export function useVisibleViewport() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement.style;
    const clear = () => {
      root.removeProperty("--synlig-hoyde");
      root.removeProperty("--synlig-topp");
    };
    const update = () => {
      if (Math.abs(viewport.scale - 1) > 0.01) return clear();
      root.setProperty("--synlig-hoyde", `${Math.round(viewport.height)}px`);
      root.setProperty("--synlig-topp", `${Math.round(viewport.offsetTop)}px`);
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      clear();
    };
  }, []);
}
