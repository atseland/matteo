/**
 * A radio or checkbox drawn as a card (Innstillinger, Kom i gang): the whole card is the label, and the chosen one is
 * light green with a green edge. The input inside keeps its own focus ring.
 */
export const choiceCard =
  "flex cursor-pointer items-center gap-3 rounded-2xl border border-[var(--border-hover)] bg-[var(--surface)] px-[18px] transition-colors hover:border-[var(--text-primary)] has-[:checked]:border-[var(--accent)] has-[:checked]:bg-[var(--accent-light)] has-[:checked]:shadow-[inset_0_0_0_1px_var(--accent)]";

export const choiceInput = "h-[22px] w-[22px] shrink-0 accent-[var(--accent)]";

/** A short "Lagret." line with a tick. */
export const savedLine = "flex items-center gap-2 text-[0.9375rem]";
