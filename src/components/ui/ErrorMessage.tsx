"use client";

type Props = {
  message: string;
  onRetry?: () => void;
};

export function ErrorMessage({ message, onRetry }: Props) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3">
      <p className="flex-1 text-sm text-red-700">{message}</p>
      {onRetry && (
        <button
          onClick={onRetry}
          className="shrink-0 rounded bg-red-600 px-3 py-1 text-sm text-white hover:bg-red-700"
        >
          Prøv igjen
        </button>
      )}
    </div>
  );
}
