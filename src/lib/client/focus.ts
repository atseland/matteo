/**
 * Give focus back when a dialog closes: to what opened it, or, when that has left the page (the empty conversation's
 * tip, once the photo arrived), to the fallback.
 */
export function returnFocus(trigger: HTMLElement | null, fallback: () => HTMLElement | null) {
  const target = trigger?.isConnected && trigger.tagName !== "BODY" ? trigger : fallback();
  target?.focus();
}
