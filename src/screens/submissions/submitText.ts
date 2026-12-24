import type { IntegrityNotice } from "../../ipc/bindings/IntegrityNotice";
import type { SubmitProgress } from "../../ipc/bindings/SubmitProgress";

/**
 * Wording shared by the submission controls in Profile & GitHub. Plain language
 * (DESIGN §11.12): no Git words here; commit ids and addresses live in SubmissionDetails.
 */
export const SUBMIT_STAGES: Record<SubmitProgress["stage"], string> = {
  checking: "Checking your work on GitHub…",
  preparing: "Getting your work ready…",
  pushing: "Sending to GitHub…",
  done: "Done.",
};

export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

/** "3:40 pm" today, otherwise the date and time, in the learner's locale. */
export function sentAt(rfc3339: string, now: Date = new Date()): string {
  const d = new Date(rfc3339);
  if (Number.isNaN(d.getTime())) return rfc3339;
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === now.toDateString() ? time : `${d.toLocaleDateString()} ${time}`;
}

/** What the check before submitting found (ADR-0009), without blame and without Git words. */
export function noticeText(notice: IntegrityNotice): string {
  switch (notice.kind) {
    case "restored":
      return "Some of your submitted work on GitHub was changed outside KGPractica. KGPractica put your saved work back. Nothing was deleted, your trainer can see what happened, and your progress here is unchanged.";
    case "history_rewritten":
      return "Your earlier submissions on GitHub were changed or removed outside KGPractica. KGPractica sent your saved work again. Your trainer can see what happened, and your progress here is unchanged.";
    case "database_restored":
      return "The progress on this computer is older than what you already submitted, so it was changed or restored from an older copy. KGPractica put your submitted work back, and your trainer can see what happened.";
    case "installation_changed":
      return "You have also submitted from another computer. This submission was added after that one, and your trainer can see both.";
  }
}
