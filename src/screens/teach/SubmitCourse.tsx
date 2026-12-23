import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { AppError } from "../../ipc/bindings/AppError";
import type { ApprovalState } from "../../ipc/bindings/ApprovalState";
import type { DraftCheck } from "../../ipc/bindings/DraftCheck";
import type { DraftSent } from "../../ipc/bindings/DraftSent";
import type { DraftSummary } from "../../ipc/bindings/DraftSummary";
import type { Submitted } from "../../ipc/bindings/Submitted";
import type { SubmitPlan } from "../../ipc/bindings/SubmitPlan";
import { draftApproval, openExternalUrl, planSubmission, submitDraft } from "../../ipc/commands";
import { Button } from "../../ui/components/Button";
import { Dialog } from "../../ui/components/Dialog";
import { StateView } from "../../ui/components/StateView";
import { TeachError } from "./TeachError";

/** The course's public address, which students paste into KGPractica. */
const address = (repository: string) => `https://github.com/${repository}`;

/**
 * Submit for approval (ADR-0044): says what will become public and where, asks the teacher to
 * confirm, then sends the course. Sending again after a problem continues where it stopped.
 */
export function SubmitDialog({
  draft,
  onClose,
  onSent,
  onBlocked,
}: {
  draft: DraftSummary;
  onClose: () => void;
  onSent: () => void;
  /** The check found something that must be fixed first. */
  onBlocked: (check: DraftCheck) => void;
}) {
  const [agreed, setAgreed] = useState(false);
  const plan = useQuery<SubmitPlan, AppError>({
    queryKey: ["submit-plan", draft.id],
    queryFn: async () => {
      const result = await planSubmission(draft.id);
      if (result.status === "blocked") onBlocked(result.check);
      return result;
    },
    gcTime: 0,
    retry: false,
  });
  const send = useMutation<Submitted, AppError>({
    mutationFn: () => submitDraft(draft.id),
    onSuccess: onSent,
  });
  const ready = plan.data?.status === "ready" ? plan.data : null;

  return (
    <Dialog
      title={`Submit “${draft.title}”`}
      onCancel={() => {
        if (!send.isPending) onClose();
      }}
      actions={
        <>
          <Button disabled={send.isPending} onClick={onClose}>
            Cancel
          </Button>
          {ready && (
            <Button
              variant="primary"
              disabled={!agreed || send.isPending}
              onClick={() => send.mutate()}
            >
              {send.isPending ? "Sending…" : send.isError ? "Try again" : "Submit for approval"}
            </Button>
          )}
        </>
      }
    >
      {plan.isPending && <StateView kind="loading" title="Checking your course…" />}
      {plan.isError && (
        <TeachError
          title="The course cannot be submitted yet"
          error={plan.error}
          retry={() => void plan.refetch()}
        />
      )}
      {ready && (
        <>
          <p>
            {ready.updates
              ? `This adds a new version after ${ready.updates}.`
              : "This publishes the course for the first time."}{" "}
            {ready.files} files go to:
          </p>
          <p>
            <code>{address(ready.repository)}</code>
          </p>
          {ready.published_by && (
            <p role="alert">
              <strong>{ready.published_by}</strong> first published this course. Continue only if
              you agreed on this change together.
            </p>
          )}
          <ul>
            <li>Anyone can see these files, also before approval.</li>
            <li>
              Your lesson plan and other private notes stay on this computer. The request for
              approval says how many AI tokens the course used, as totals only.
            </li>
            {ready.updates && (
              <li>
                Students of this course can update to it at once and keep their work. Until it is
                approved, they are warned that it is not verified.
              </li>
            )}
            <li>An SOI-AD owner other than you approves it. Then it shows as Verified.</li>
          </ul>
          <label className="draft-agree">
            <input
              type="checkbox"
              checked={agreed}
              disabled={send.isPending}
              onChange={(e) => setAgreed(e.target.checked)}
            />
            I went through every module in the preview. The course has no student data, confidential
            papers or material I may not share.
          </label>
          <p role="status" className="muted">
            {send.isPending && "This can take a few minutes. Keep KGPractica open."}
          </p>
          {send.isError && <p role="alert">{send.error.message}</p>}
        </>
      )}
    </Dialog>
  );
}

const STATES: Record<ApprovalState, string> = {
  waiting: "is waiting for an SOI-AD owner’s approval.",
  check_failed:
    "did not pass the automatic check. Open the request to see why, correct the course, and submit it again.",
  changes_requested:
    "needs changes. Open the request to read what the owner wrote, correct the course, and submit it again.",
  approved: "is approved. Students see it as Verified.",
  declined: "was not approved. Open the request to read why.",
};

/** Where the last submitted version stands. */
export function SentStatus({ id, sent }: { id: string; sent: DraftSent }) {
  const state = useQuery<ApprovalState | null, AppError>({
    queryKey: ["approval", id, sent.request],
    queryFn: () => draftApproval(id),
    refetchOnWindowFocus: "always",
    retry: false,
  });
  const [failed, setFailed] = useState(false);
  const open = (url: string) => {
    setFailed(false);
    openExternalUrl(url).catch(() => setFailed(true));
  };
  return (
    <div className="draft-sent">
      <p role="status">
        <strong>Version {sent.version}</strong>{" "}
        {state.data
          ? STATES[state.data]
          : state.isError
            ? "was sent. Its approval could not be read now."
            : "was sent."}
      </p>
      <div className="btn-row">
        <Button
          onClick={() =>
            open(`https://github.com/SOI-AD/course-catalogue/pull/${String(sent.request)}`)
          }
        >
          Open the request
        </Button>
        <Button onClick={() => open(address(sent.repository))}>Open the course on GitHub</Button>
      </div>
      {state.data === "approved" && (
        <p>
          Students add it with this address: <code>{address(sent.repository)}</code>
        </p>
      )}
      {failed && <p role="alert">The page could not be opened.</p>}
    </div>
  );
}
