import type { ReactNode } from "react";
import {
  CircleIcon,
  DotsIcon,
  LockIcon,
  OfflineIcon,
  RefreshIcon,
  WarningIcon,
  XCircleIcon,
} from "../icons";

/** The UI states every data-driven screen defines (DESIGN §10). */
export type StateKind =
  "loading" | "empty" | "error" | "offline" | "unsupported" | "permission-denied" | "sync-failed";

const ICONS: Record<StateKind, () => ReactNode> = {
  loading: DotsIcon,
  empty: CircleIcon,
  error: XCircleIcon,
  offline: OfflineIcon,
  unsupported: WarningIcon,
  "permission-denied": LockIcon,
  "sync-failed": RefreshIcon,
};

export interface StateViewProps {
  kind: StateKind;
  title: string;
  children?: ReactNode;
  /** Retry or a safe exit; required for every state except loading and empty. */
  actions?: ReactNode;
}

export function StateView({ kind, title, children, actions }: StateViewProps) {
  const role = kind === "loading" || kind === "empty" ? "status" : "alert";
  const Glyph = ICONS[kind];
  return (
    <section
      className="state-view"
      role={role}
      aria-live={role === "status" ? "polite" : "assertive"}
    >
      <span className={`icon state-icon is-${kind}`} aria-hidden="true">
        <Glyph />
      </span>
      <h2>{title}</h2>
      {children}
      {actions && <div className="btn-row">{actions}</div>}
    </section>
  );
}
