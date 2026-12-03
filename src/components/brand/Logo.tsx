/**
 * Matteo's mark: a straight line with an open hole in it, the picture of a limit. The line takes the text colour; the
 * ring is mint on the dark panel and green on paper.
 */
export function LogoMark({
  size = 28,
  strokeWidth = 2.5,
  onDark = false,
  label,
}: {
  size?: number;
  strokeWidth?: number;
  onDark?: boolean;
  /** Read out when the mark stands alone; leave out next to the wordmark. */
  label?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      strokeLinecap="round"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className="shrink-0"
    >
      <path d="M3 24l7.2-7.2M17.8 9.2L25 2" stroke="currentColor" strokeWidth={strokeWidth} />
      <circle cx="14" cy="13" r="4.6" stroke={onDark ? "var(--mark-ring)" : "var(--mark-ring-light)"} strokeWidth={strokeWidth} />
    </svg>
  );
}

/** The mark and the name. The name is the app's, Matteo, unless a tutor name is given (Mattea). */
export function Wordmark({
  size = "md",
  onDark = false,
  name = "Matteo",
}: {
  size?: "sm" | "md" | "lg";
  onDark?: boolean;
  name?: string;
}) {
  const { mark, text, gap } = {
    sm: { mark: 24, text: "text-[1.375rem]", gap: "gap-2" },
    md: { mark: 28, text: "text-[1.625rem]", gap: "gap-2.5" },
    lg: { mark: 40, text: "text-[2.5rem]", gap: "gap-3" },
  }[size];
  return (
    <span className={`inline-flex items-center ${gap}`}>
      <LogoMark size={mark} onDark={onDark} />
      <span className={`wordmark ${text}`}>{name}</span>
    </span>
  );
}
