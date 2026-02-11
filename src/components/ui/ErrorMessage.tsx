"use client";

type Props = {
  message: string;
  onRetry?: () => void;
};

export function ErrorMessage({ message, onRetry }: Props) {
  return (
    <div
      className="flex items-center gap-3 rounded-2xl border px-4 py-3"
      style={{
        borderColor: "#fecaca",
        background: "var(--error-bg)",
      }}
    >
      <p className="flex-1 text-sm" style={{ color: "#b91c1c" }}>
        {message}
      </p>
      {onRetry && (
        <button
          onClick={onRetry}
          className="shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium text-white transition-colors"
          style={{ background: "var(--error)" }}
          onMouseEnter={(e) => (e.currentTarget.style.background = "#dc2626")}
          onMouseLeave={(e) => (e.currentTarget.style.background = "var(--error)")}
        >
          Prøv igjen
        </button>
      )}
    </div>
  );
}
