import clsx from "clsx";
import { Loader2 } from "lucide-react";

type LoadingStateProps = {
  /** What is happening, e.g. "Loading statement records…". */
  message: string;
  className?: string;
};

/** Centred spinner with a short explanation, announced to screen readers. */
export function LoadingState({ message, className }: LoadingStateProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={clsx(
        "flex flex-col items-center justify-center gap-2.5 text-center",
        className ?? "py-12"
      )}
    >
      <Loader2
        className="h-6 w-6 animate-spin text-brand-signature"
        strokeWidth={2}
        aria-hidden
      />
      <p className="text-[13px] font-medium text-brand-ink-secondary">
        {message}
      </p>
    </div>
  );
}

type LoadErrorProps = {
  message: string;
  onRetry?: () => void;
  className?: string;
};

/** Takes the place of a spinner when a load fails. */
export function LoadError({ message, onRetry, className }: LoadErrorProps) {
  return (
    <div
      role="alert"
      className={clsx(
        "text-center text-[13px] text-brand-ink-secondary",
        className ?? "py-12"
      )}
    >
      <p>{message}</p>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="mt-2 font-semibold text-brand-blue"
        >
          Try again
        </button>
      ) : null}
    </div>
  );
}
