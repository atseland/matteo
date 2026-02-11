"use client";

export function LoadingDots() {
  return (
    <div className="flex items-center gap-1.5 py-3">
      <span
        className="h-2 w-2 rounded-full animate-pulse-dot"
        style={{ background: "var(--text-tertiary)", animationDelay: "0ms" }}
      />
      <span
        className="h-2 w-2 rounded-full animate-pulse-dot"
        style={{ background: "var(--text-tertiary)", animationDelay: "200ms" }}
      />
      <span
        className="h-2 w-2 rounded-full animate-pulse-dot"
        style={{ background: "var(--text-tertiary)", animationDelay: "400ms" }}
      />
    </div>
  );
}
