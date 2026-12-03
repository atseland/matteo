/** The ring: Matteo's sign for pointing. */
export function Ring({ size = 18, className }: { size?: number; className?: string }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 20 20" className={className}>
      <circle cx="10" cy="10" r="8" fill="none" stroke="var(--accent)" strokeWidth="2" />
      <circle cx="10" cy="10" r="3" fill="var(--accent)" />
    </svg>
  );
}
