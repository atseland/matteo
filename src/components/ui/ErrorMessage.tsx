import Link from "next/link";

type Action = { label: string; href: string } | { label: string; onClick: () => void };

type Props = {
  message: string;
  action?: Action;
};

export function ErrorMessage({ message, action }: Props) {
  const actionClass =
    "inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg bg-[var(--error)] px-3 py-1.5 text-sm font-medium text-[var(--on-error)] transition-colors hover:bg-[var(--error-hover)]";

  return (
    <div
      role="alert"
      className="flex items-center gap-3 rounded-2xl border border-red-200 bg-[var(--error-bg)] px-4 py-3"
    >
      <p className="flex-1 text-sm text-[var(--error-strong)]">{message}</p>
      {action &&
        ("href" in action ? (
          <Link href={action.href} className={actionClass}>
            {action.label}
          </Link>
        ) : (
          <button type="button" onClick={action.onClick} className={actionClass}>
            {action.label}
          </button>
        ))}
    </div>
  );
}
