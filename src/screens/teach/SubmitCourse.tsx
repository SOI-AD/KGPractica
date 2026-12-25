import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { AppError } from "../../ipc/bindings/AppError";
import type { ApprovalState } from "../../ipc/bindings/ApprovalState";
import type { DraftSent } from "../../ipc/bindings/DraftSent";
import type { DraftSummary } from "../../ipc/bindings/DraftSummary";
import type { Submitted } from "../../ipc/bindings/Submitted";
import type { SubmitPlan } from "../../ipc/bindings/SubmitPlan";
import {
  checkDraft,
  draftApproval,
  openExternalUrl,
  planSubmission,
  submitDraft,
} from "../../ipc/commands";
import { Button } from "../../ui/components/Button";
import { Dialog } from "../../ui/components/Dialog";
import { StateView } from "../../ui/components/StateView";
import type { FullCheck } from "./DraftPage";
import { trySolutions, type SolutionReport } from "./solutions";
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
  onBlocked: (found: FullCheck) => void;
}) {
  const [agreed, setAgreed] = useState(false);
  const [tried, setTried] = useState<[done: number, of: number] | null>(null);
  const plan = useQuery<{ plan: SubmitPlan; solutions: SolutionReport | null }, AppError>({
    queryKey: ["submit-plan", draft.id],
    queryFn: async ({ signal }) => {
      const plan = await planSubmission(draft.id);
      if (plan.status === "blocked") {
        onBlocked({ check: plan.check, solutions: null });
        return { plan, solutions: null };
      }
      const solutions = await trySolutions(draft.id, {
        signal,
        onProgress: (done, of) => setTried([done, of]),
      });
      if (solutions.failed.length) onBlocked({ check: await checkDraft(draft.id), solutions });
      return { plan, solutions };
    },
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
    retry: false,
  });
  const send = useMutation<Submitted, AppError>({
    mutationFn: () => submitDraft(draft.id),
    onSuccess: onSent,
  });
  const ready =
    plan.data?.plan.status === "ready" && !plan.data.solutions?.failed.length
      ? plan.data.plan
      : null;
  const untried = plan.data?.solutions?.untried.length ?? 0;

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
      {plan.isPending && (
        <StateView kind="loading" title="Checking your course…">
          {tried && (
            <p>
              Trying the solutions of the tasks: {tried[0] + 1} of {tried[1]}
            </p>
          )}
        </StateView>
      )}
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
          {untried > 0 && (
            <p>
              {untried === 1
                ? "The solution of 1 task"
                : `The solutions of ${String(untried)} tasks`}{" "}
              could not be tried. Check my course lists them. Do those tasks yourself in the
              preview.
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
            <li>
              SOI-AD is the GitHub organization that holds your college’s courses. A colleague who
              manages it approves the course. Then it shows as Verified.
            </li>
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
  waiting: "is waiting for approval by a colleague who manages SOI-AD.",
  check_failed:
    "did not pass the automatic check. Open the request to see why, correct the course, and submit it again.",
  changes_requested:
    "needs changes. Open the request to read what your colleague wrote, correct the course, and submit it again.",
  approved: "is approved. Students see it as Verified.",
  declined: "was not approved. Open the request to read why.",
};

/** Asks GitHub how the approval of the last sent version stands. */
export function useApproval({ id, sent }: DraftSummary) {
  return useQuery<ApprovalState | null, AppError>({
    queryKey: ["approval", id, sent?.request],
    queryFn: () => draftApproval(id),
    enabled: sent !== null,
    refetchOnWindowFocus: "always",
    retry: false,
  });
}

/** Where the last submitted version stands. */
export function SentStatus({ draft, sent }: { draft: DraftSummary; sent: DraftSent }) {
  const state = useApproval(draft);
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
            ? "was sent. Its approval could not be read. Check your internet connection."
            : "was sent."}
      </p>
      <div className="btn-row">
        {state.isError && (
          <Button disabled={state.isFetching} onClick={() => void state.refetch()}>
            Try again
          </Button>
        )}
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
