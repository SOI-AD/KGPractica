import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { describeError } from "../../app/errors";
import type { AppError } from "../../ipc/bindings/AppError";
import type { IntegrityFlag } from "../../ipc/bindings/IntegrityFlag";
import { StatusBadge } from "../../ui/components/StatusBadge";

const WHAT: Record<string, string> = {
  external_modification_detected:
    "Changes not made by KGPractica were found in your submissions on GitHub.",
  history_rewritten: "Your earlier submissions on GitHub were changed or removed.",
  local_db_modified:
    "Progress data on this computer was changed outside KGPractica, or replaced with an older copy.",
  local_content_modified:
    "Course files on this computer were changed. KGPractica has put the original files back.",
  schedule_bypassed:
    "The saved time was changed to open a module before its date. The work done in it was cleared, and the module opens empty on its date.",
};

function day(rfc3339: string): string {
  const d = new Date(rfc3339);
  return Number.isNaN(d.getTime()) ? rfc3339 : d.toLocaleDateString();
}

function consequence(flag: IntegrityFlag): string {
  if (flag.kind === "schedule_bypassed")
    return flag.frozen_xp > 0 ? `${flag.frozen_xp} XP from that work does not count.` : "";
  const parts: string[] = [];
  if (flag.voided_assessments > 0) {
    parts.push(
      `${flag.voided_assessments} checkpoint ${flag.voided_assessments === 1 ? "result" : "results"} from ${day(
        flag.window_start,
      )} to ${day(flag.window_end)} ${flag.voided_assessments === 1 ? "is" : "are"} void and must be retaken`,
    );
  }
  if (flag.frozen_xp > 0) parts.push(`${flag.frozen_xp} XP earned in that period is frozen`);
  return parts.length > 0 ? `${parts.join("; ")}.` : "No checkpoint results or XP were affected.";
}

/**
 * ADR-0014 integrity flags: factual, permanent, and not dismissable. Says what was detected,
 * when, and what is void; nothing more.
 */
export function IntegrityBanner({ flags }: { flags: IntegrityFlag[] }) {
  if (flags.length === 0) return null;
  return (
    <section className="card integrity-banner" aria-labelledby="integrity-title">
      <h2 id="integrity-title">
        <StatusBadge tone="danger">A note about your work</StatusBadge>
      </h2>
      <ul>
        {flags.map((f) => (
          <li key={f.flag_uid}>
            <p>
              {WHAT[f.kind] ?? "A change outside KGPractica was detected."} Detected{" "}
              {day(f.detected_at)}
              {f.imported_from_fork ? " (recorded in your submissions on GitHub)" : ""}.
            </p>
            <p>{consequence(f)}</p>
          </li>
        ))}
      </ul>
      <p className="muted">
        This note is permanent and is included in your submissions. Everything else you have done is
        kept.
      </p>
      <details className="tech-details">
        <summary>Why am I seeing this?</summary>
        <p>
          KGPractica keeps a record of your work so your trainer can rely on it. When your saved
          work or course files are changed outside KGPractica, it notes what changed and when. It
          can notice changes but cannot prevent them, and it never deletes your work.
        </p>
      </details>
    </section>
  );
}

function isAppError(e: unknown): e is AppError {
  return typeof e === "object" && e !== null && "code" in e && "message" in e;
}

/**
 * Runs the ADR-0014 local check once per course when the app opens it, and refreshes every
 * view if it changed anything (a restored course, voided results).
 */
export function IntegrityCheck({
  contentId,
  check,
}: {
  contentId: string;
  check: (contentId: string) => Promise<IntegrityFlag[]>;
}) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    check(contentId).then(
      (flags) => {
        if (active && flags.length > 0) void queryClient.invalidateQueries();
      },
      (e: unknown) => {
        if (active)
          setError(isAppError(e) ? describeError(e) : "The course files could not be checked.");
      },
    );
    return () => {
      active = false;
    };
  }, [contentId, check, queryClient]);
  return error ? (
    <p role="alert" className="card">
      {error}
    </p>
  ) : null;
}
