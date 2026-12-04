/**
 * The open gap in view on the board's part of the screen, as the maths keyboard takes the rest of it (a phone): the
 * board scrolls so the gap stands in the middle of what is left. Only the board's own scroll moves, never the page,
 * and a gap that can be seen stays where it is.
 */
export function bringGapIntoView(gap: string): void {
  const box = document.querySelector<HTMLElement>(`.tavla2-innhold [data-gap="${CSS.escape(gap)}"]`);
  const pane = box?.closest<HTMLElement>(".tavla2-innhold");
  if (!box || !pane) return;
  const b = box.getBoundingClientRect();
  const p = pane.getBoundingClientRect();
  if (b.top >= p.top && b.bottom <= p.bottom) return;
  pane.scrollTop += b.top - p.top - Math.max(0, (p.height - b.height) / 2);
}
