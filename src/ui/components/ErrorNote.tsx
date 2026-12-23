import type { ReactNode } from "react";
import { describeError, isPlainError } from "../../app/errors";
import type { AppError } from "../../ipc/bindings/AppError";
import { WarningIcon } from "../icons";
import { Button } from "./Button";

/**
 * A failure in plain words (DESIGN §11.6: summary before detail). The sentence says what didn't
 * work; Try again is offered when it can help. When the app's own message is a written-out one
 * (offline, Git missing…) it is shown; raw detail goes under Details, for a trainer to read.
 */
export function ErrorNote({
  children,
  error,
  onRetry,
}: {
  children: ReactNode;
  error: unknown;
  onRetry?: () => void;
}) {
  const app =
    typeof error === "object" && error !== null && "code" in error && "message" in error
      ? (error as AppError)
      : null;
  const detail = app ? describeError(app) : error instanceof Error ? error.message : "";
  return (
    <div role="alert" className="error-note">
      <p>
        <WarningIcon /> {children}
        {isPlainError(error) && <> {detail}</>}
      </p>
      {onRetry && <Button onClick={onRetry}>Try again</Button>}
      {!isPlainError(error) && detail && (
        <details>
          <summary>Details</summary>
          <p className="muted">{detail}</p>
        </details>
      )}
    </div>
  );
}
