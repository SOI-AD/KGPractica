import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { LinkProgress } from "../../ipc/bindings/LinkProgress";
import type { SubmitOutcome } from "../../ipc/bindings/SubmitOutcome";
import type { SubmitProgress } from "../../ipc/bindings/SubmitProgress";
import { Button } from "../../ui/components/Button";
import { StatusBadge } from "../../ui/components/StatusBadge";
import { errorText } from "../github/GitHubConnect";
import { GitHubCard } from "../github/GitHubCard";
import { GITHUB_STATUS_KEY, LINK_STAGES } from "../github/services";
import type { GitHubServices } from "../github/services";
import { IntegrityBanner } from "../progress/IntegrityNotices";
import { SubmissionDetails } from "./SubmissionDetails";
import { noticeText, sentAt, SUBMIT_STAGES } from "./submitText";

function ForkCard({
  contentId,
  login,
  services,
}: {
  contentId: string;
  login: string;
  services: GitHubServices;
}) {
  const queryClient = useQueryClient();
  const fork = useQuery({
    queryKey: ["fork", contentId],
    queryFn: () => services.getFork(contentId),
  });
  const [progress, setProgress] = useState<LinkProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const working = progress !== null && progress.stage !== "done";

  async function link() {
    setError(null);
    setProgress({ stage: "finding_fork" });
    try {
      const record = await services.linkFork(contentId, setProgress);
      queryClient.setQueryData(["fork", contentId], record);
      void queryClient.invalidateQueries({ queryKey: ["submission-status", contentId] });
    } catch (e: unknown) {
      setError(errorText(e));
    } finally {
      setProgress(null);
    }
  }

  if (fork.isPending) return <p role="status">Checking your submission space…</p>;
  return (
    <section className="card" aria-labelledby="fork-title">
      <h2 id="fork-title">Your submission space</h2>
      {fork.data ? (
        <>
          <p>
            <StatusBadge tone="success">Ready</StatusBadge> Your work goes to your own copy of this
            course on GitHub, where your trainer can see it.
          </p>
          <SubmissionDetails fork={fork.data} openUrl={services.openUrl} />
        </>
      ) : (
        <>
          <p>
            KGPractica makes your own <strong>public</strong> copy of this course on your GitHub
            account (@{login}). It only adds your submissions.
          </p>
          <div className="btn-row">
            <Button variant="primary" onClick={() => void link()} disabled={working}>
              {working ? "Setting up…" : "Set up my submission space"}
            </Button>
          </div>
        </>
      )}
      {progress && (
        <p role="status" className="muted">
          {LINK_STAGES[progress.stage]}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

function SubmitCard({ contentId, services }: { contentId: string; services: GitHubServices }) {
  const queryClient = useQueryClient();
  const status = useQuery({
    queryKey: ["submission-status", contentId],
    queryFn: () => services.submissionStatus(contentId),
  });
  const linked = status.data?.fork != null;
  const preview = useQuery({
    queryKey: ["submission-preview", contentId],
    queryFn: () => services.submissionPreview(contentId),
    enabled: linked,
  });
  const [progress, setProgress] = useState<SubmitProgress | null>(null);
  const [outcome, setOutcome] = useState<SubmitOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    setOutcome(null);
    setProgress({ stage: "checking" });
    try {
      setOutcome(await services.submitWork(contentId, setProgress));
    } catch (e: unknown) {
      setError(errorText(e));
    } finally {
      setProgress(null);
      void queryClient.invalidateQueries({ queryKey: ["submission-status", contentId] });
      void queryClient.invalidateQueries({ queryKey: ["submission-preview", contentId] });
    }
  }

  if (status.isPending) return <p role="status">Checking your submissions…</p>;
  if (status.isError) return <p role="alert">{errorText(status.error)}</p>;
  if (!linked) return null;
  const s = status.data;
  const p = preview.data;

  return (
    <>
      <IntegrityBanner flags={s.flags} />
      <section className="card" aria-labelledby="submit-title">
        {/* One verb, "send", as in the top bar and ADR-0027; the time says how fresh it is (F29). */}
        <h2 id="submit-title">Send your work</h2>
        {outcome || s.pending ? null : s.last ? (
          <p className="send-state">
            <StatusBadge tone="success">{`Sent at ${sentAt(s.last.confirmed_at)}`}</StatusBadge>
          </p>
        ) : (
          <p>You haven&apos;t sent any work yet.</p>
        )}
        {s.pending && !outcome && (
          <p role="note">
            <StatusBadge tone="warning">Not sent</StatusBadge> Your last send didn&apos;t reach
            GitHub. Nothing is lost. Press Send now to try again.
          </p>
        )}
        {preview.isError && <p role="alert">{errorText(preview.error)}</p>}
        {p && (
          <>
            <h3>What will be sent</h3>
            <p>
              Your answers, your code, and your progress and attempt history, not just scores.
              {p.files.some((f) => f.path.startsWith("submissions/integrity/")) &&
                " It also includes a private note that only your trainer can read."}{" "}
              Submissions are <strong>public</strong> on GitHub: your trainer, and anyone with the
              link, can see them.
              {s.last &&
                (p.new_events > 0
                  ? ` ${p.new_events} new ${p.new_events === 1 ? "record" : "records"} since you last sent.`
                  : " Nothing new since you last sent, apart from saved code.")}
            </p>
          </>
        )}
        {s.fork && (
          <SubmissionDetails
            fork={s.fork}
            preview={p}
            last={s.last}
            pending={s.pending}
            openUrl={services.openUrl}
          />
        )}
        <div className="btn-row">
          <Button
            variant="primary"
            onClick={() => void submit()}
            disabled={progress !== null || !p}
          >
            {progress ? "Sending…" : "Send now"}
          </Button>
        </div>
        {progress && (
          <p role="status" className="muted">
            {SUBMIT_STAGES[progress.stage]}
          </p>
        )}
        {outcome?.status === "submitted" && (
          <div role="status">
            <p>
              <StatusBadge tone="success">Sent just now</StatusBadge>
            </p>
            {outcome.notice && (
              <p role="note">
                <StatusBadge tone="info">Note</StatusBadge> {noticeText(outcome.notice)}
              </p>
            )}
          </div>
        )}
        {outcome?.status === "pending" && (
          <p role="alert">
            GitHub couldn&apos;t be reached, so nothing was sent. Nothing is lost. Press Send now
            when you&apos;re online.
          </p>
        )}
        {error && <p role="alert">{error}</p>}
      </section>
    </>
  );
}

/** Account controls and the active course’s submission tools in Profile & GitHub. */
export function ProfileGitHub({
  contentId,
  services,
}: {
  contentId: string | null;
  services: GitHubServices;
}) {
  const status = useQuery({ queryKey: GITHUB_STATUS_KEY, queryFn: services.status });
  return (
    <>
      <GitHubCard services={services} />
      {contentId && status.data?.account && (
        <>
          <ForkCard contentId={contentId} login={status.data.account.login} services={services} />
          <SubmitCard contentId={contentId} services={services} />
        </>
      )}
    </>
  );
}
