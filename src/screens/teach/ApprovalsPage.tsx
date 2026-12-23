import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Paged } from "../../ui/components/Pager";
import { useState } from "react";
import { Link } from "react-router";
import { routes } from "../../app/routes";
import type { AiSummary } from "../../ipc/bindings/AiSummary";
import type { AppError } from "../../ipc/bindings/AppError";
import type { CheckState } from "../../ipc/bindings/CheckState";
import type { Decision } from "../../ipc/bindings/Decision";
import type { DraftPreview } from "../../ipc/bindings/DraftPreview";
import type { ReviewList } from "../../ipc/bindings/ReviewList";
import type { WaitingCourse } from "../../ipc/bindings/WaitingCourse";
import { listReviews, openExternalUrl, previewSubmitted, reviewCourse } from "../../ipc/commands";
import { Button } from "../../ui/components/Button";
import { StateView } from "../../ui/components/StateView";
import { StatusBadge, type Tone } from "../../ui/components/StatusBadge";
import { ArrowLeftIcon } from "../../ui/icons";
import { count, stepName, tokens } from "./drafts";

export const REVIEWS_KEY = ["reviews"] as const;

/** Whether this account owns SOI-AD, and what waits for approval. Read again on each visit. */
export function useReviews() {
  return useQuery<ReviewList, AppError>({
    queryKey: REVIEWS_KEY,
    queryFn: listReviews,
    retry: false,
    networkMode: "always",
    staleTime: 60_000,
  });
}

const CHECK: Record<CheckState, { tone: Tone; label: string; help: string }> = {
  passed: { tone: "success", label: "Check passed", help: "" },
  failed: {
    tone: "danger",
    label: "Check failed",
    help: "The catalogue’s automatic check found errors. Ask the author for changes.",
  },
  running: {
    tone: "info",
    label: "Check running",
    help: "The automatic check is still running. Approve when it has passed.",
  },
  not_run: {
    tone: "warning",
    label: "Check not run",
    help: "GitHub holds back the check of a person’s first request until an owner allows it there. Open the request on GitHub to allow it.",
  },
};

const requestUrl = (n: number) => `https://github.com/SOI-AD/course-catalogue/pull/${String(n)}`;

const sentOn = (at: string) => {
  const date = new Date(at);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
};

/**
 * Teach → Approvals (ADR-0046): courses sent to SOI-AD wait here until an owner other than the
 * author approves them. Owners preview each one as a student, then approve or ask for changes.
 */
export function ApprovalsPage() {
  const reviews = useReviews();
  const [done, setDone] = useState<string | null>(null);
  return (
    <>
      <Link className="back-link" to={routes.teach}>
        <ArrowLeftIcon /> Your courses
      </Link>
      <div className="review-head">
        <h1>Approvals</h1>
        <Button disabled={reviews.isFetching} onClick={() => void reviews.refetch()}>
          {reviews.isFetching ? "Reading…" : "Refresh"}
        </Button>
      </div>
      <p className="muted review-intro">
        Courses sent to SOI-AD wait here until an owner other than the author approves them.
        Students can open them already, marked as not verified. Go through each one as a student
        before you approve it.
      </p>
      {reviews.isError && reviews.data && (
        <p role="alert" className="review-stale">
          GitHub could not be reached, so this is the list as it was at{" "}
          {new Date(reviews.dataUpdatedAt).toLocaleTimeString(undefined, {
            hour: "numeric",
            minute: "2-digit",
          })}
          . {reviews.error.message}
        </p>
      )}
      <p role="status" className="review-done">
        {done}
      </p>
      {reviews.isPending ? (
        <StateView kind="loading" title="Reading the courses that wait…" />
      ) : reviews.isError && !reviews.data ? (
        <StateView
          kind="error"
          title="The waiting courses could not be read"
          actions={<Button onClick={() => void reviews.refetch()}>Try again</Button>}
        >
          <p>{reviews.error.message}</p>
        </StateView>
      ) : !reviews.data ? null : !reviews.data.owner ? (
        <StateView kind="empty" title="Only SOI-AD owners approve courses">
          <p>Your account is not an owner of SOI-AD on GitHub.</p>
        </StateView>
      ) : !reviews.data.courses.length ? (
        <StateView kind="empty" title="Nothing waits for approval">
          <p>When a teacher submits a course, it appears here.</p>
        </StateView>
      ) : (
        <Paged items={reviews.data.courses} perPage={10} name="Waiting courses">
          {(page) => (
            <ul className="review-list" aria-label="Courses waiting for approval">
              {page.map((c) => (
                <li key={c.request}>
                  <Waiting course={c} onDone={setDone} />
                </li>
              ))}
            </ul>
          )}
        </Paged>
      )}
    </>
  );
}

function Waiting({ course, onDone }: { course: WaitingCourse; onDone: (text: string) => void }) {
  const client = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const [noBrowser, setNoBrowser] = useState(false);
  const name = `“${course.title}” ${course.version}`;
  const review = useMutation<null, AppError, Decision>({
    mutationFn: (decision) => reviewCourse(course.request, decision),
    networkMode: "always",
    onSuccess: (_, decision) => {
      onDone(
        decision.kind === "approve"
          ? `Approved. ${name} is now in the list of verified courses.`
          : `Sent. The author of ${name} sees what should change.`,
      );
      return client.invalidateQueries({ queryKey: REVIEWS_KEY });
    },
  });
  const preview = useMutation<DraftPreview, AppError>({
    mutationFn: () => previewSubmitted(course.request),
    networkMode: "always",
  });
  const check = CHECK[course.check];
  const blocked = course.mine
    ? "You sent this course, so another SOI-AD owner must approve it."
    : course.check !== "passed"
      ? check.help
      : null;
  const titleId = `review-${String(course.request)}`;

  return (
    <article className="review-card" aria-labelledby={titleId}>
      <header>
        <div>
          <h2 id={titleId}>
            {course.title} <span className="review-version">{course.version}</span>
          </h2>
          <p className="muted">
            {course.update ? "Update" : "New course"} · sent by{" "}
            {course.sender
              ? `${course.sender.name}${course.sender.department ? ` (${course.sender.department})` : ""}, @${course.author}`
              : `@${course.author}`}
            {sentOn(course.sent_at) && ` on ${sentOn(course.sent_at)}`} · {course.repository}
          </p>
        </div>
        <div className="review-badges">
          <StatusBadge tone={check.tone}>{check.label}</StatusBadge>
          {course.changes_requested && <StatusBadge tone="warning">Changes asked for</StatusBadge>}
        </div>
      </header>

      <AiUse ai={course.ai} />

      {preview.data?.status === "opened" && (
        <p role="status" className="muted">
          The preview opened in its own window. Nothing you do there is saved or sent.
        </p>
      )}
      {preview.data?.status === "invalid" && (
        <p role="alert">This version has errors and cannot be shown. Ask the author for changes.</p>
      )}

      {confirming ? (
        <div className="review-confirm" role="group" aria-label="Confirm the approval">
          <p>
            Approve {name} and add it to the list of verified courses? Students then see it as
            Verified.
          </p>
          <div className="btn-row">
            <Button
              variant="primary"
              disabled={review.isPending}
              onClick={() => review.mutate({ kind: "approve" })}
            >
              {review.isPending ? "Approving…" : "Yes, approve"}
            </Button>
            <Button disabled={review.isPending} onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="btn-row">
          <Button disabled={preview.isPending} onClick={() => preview.mutate()}>
            {preview.isPending ? "Downloading…" : "Preview as a student"}
          </Button>
          <Button
            variant="primary"
            disabled={blocked !== null || review.isPending}
            aria-describedby={blocked ? `${titleId}-why` : undefined}
            onClick={() => {
              review.reset();
              setAsking(false);
              setConfirming(true);
            }}
          >
            Approve…
          </Button>
          <Button
            aria-expanded={asking}
            disabled={course.mine || review.isPending}
            onClick={() => setAsking((v) => !v)}
          >
            Ask for changes
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setNoBrowser(false);
              openExternalUrl(requestUrl(course.request)).catch(() => setNoBrowser(true));
            }}
          >
            Open on GitHub
          </Button>
        </div>
      )}
      {blocked && !confirming && (
        <p id={`${titleId}-why`} className="muted">
          {blocked}
        </p>
      )}

      {asking && !confirming && (
        <form
          className="review-ask"
          onSubmit={(e) => {
            e.preventDefault();
            if (note.trim()) review.mutate({ kind: "ask_for_changes", note });
          }}
        >
          <label htmlFor={`${titleId}-note`}>What should the author change?</label>
          <textarea
            id={`${titleId}-note`}
            rows={3}
            maxLength={2000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <p className="muted">
            The author reads your note on GitHub. Teach shows them that changes were asked for.
          </p>
          <Button type="submit" disabled={!note.trim() || review.isPending}>
            {review.isPending ? "Sending…" : "Send to the author"}
          </Button>
        </form>
      )}
      {noBrowser && <p role="alert">Open {requestUrl(course.request)} in your browser.</p>}
      {review.isError && <p role="alert">{review.error.message}</p>}
      {preview.isError && <p role="alert">{preview.error.message}</p>}
    </article>
  );
}

/** The AI's tokens for the course, as the author's KGPractica reported them. */
function AiUse({ ai }: { ai: AiSummary | null }) {
  if (!ai) return <p className="muted review-ai">AI use: not recorded.</p>;
  const all = tokens(ai.usage);
  const share = all ? Math.round((ai.wasted / all) * 100) : 0;
  return (
    <details className="review-ai">
      <summary>
        AI use: {count(all)} tokens in {ai.requests} {ai.requests === 1 ? "request" : "requests"}
        {share > 0 && `, ${String(share)}% on answers with mistakes`}
      </summary>
      {ai.by_part.length > 0 && (
        <table>
          <thead>
            <tr>
              <th scope="col">Part</th>
              <th scope="col">Requests</th>
              <th scope="col">Tokens</th>
            </tr>
          </thead>
          <tbody>
            {ai.by_part.map((p) => (
              <tr key={p.step}>
                <th scope="row">{stepName(p.step)}</th>
                <td>{p.requests}</td>
                <td>{count(p.tokens)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="muted">
        As the author’s KGPractica reported it in the request. The author can edit that text.
      </p>
    </details>
  );
}
