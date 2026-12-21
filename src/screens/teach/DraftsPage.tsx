import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { routes } from "../../app/routes";
import type { AiProgress } from "../../ipc/bindings/AiProgress";
import type { AppError } from "../../ipc/bindings/AppError";
import type { DraftCheck } from "../../ipc/bindings/DraftCheck";
import type { DraftPreview } from "../../ipc/bindings/DraftPreview";
import type { DraftSummary } from "../../ipc/bindings/DraftSummary";
import {
  checkDraft,
  createDraft,
  hideDraft,
  listDrafts,
  openDraft,
  previewDraft,
  showDraftFolder,
} from "../../ipc/commands";
import { Button } from "../../ui/components/Button";
import { StateView } from "../../ui/components/StateView";
import { StatusBadge } from "../../ui/components/StatusBadge";
import { ArrowLeftIcon } from "../../ui/icons";
import { SentStatus, SubmitDialog } from "./SubmitCourse";
import { AiKey, useAiProgress, useAiSetup, useStartAi, WriteWithAi } from "./WriteWithAi";
import { draftReport, nextStep, stageLabel, type DraftProblem } from "./drafts";

const DRAFTS_KEY = ["drafts"] as const;

/**
 * Teach → Create a course (ADR-0043): save the course template to a folder, write it with AI here
 * (ADR-0045) or in any other tool, then check it and see it as a student does. Everything except
 * the AI works offline and without signing in.
 */
export function DraftsPage() {
  const client = useQueryClient();
  // The files change outside KGPractica, so coming back to the window reads them again.
  const drafts = useQuery<DraftSummary[], AppError>({
    queryKey: DRAFTS_KEY,
    queryFn: listDrafts,
    refetchOnWindowFocus: "always",
    networkMode: "always",
  });
  const refresh = () => client.invalidateQueries({ queryKey: DRAFTS_KEY });
  const [title, setTitle] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const create = useMutation<DraftSummary | null, AppError, string>({
    mutationFn: createDraft,
    networkMode: "always",
    onSuccess: (draft) => {
      if (!draft) return;
      setTitle("");
      setSaved(draft.folder);
      void refresh();
    },
  });
  const open = useMutation<DraftSummary | null, AppError>({
    mutationFn: openDraft,
    networkMode: "always",
    onSuccess: (draft) => {
      if (draft) void refresh();
    },
  });
  const problem = create.error ?? open.error;
  const ai = useAiProgress(() => void refresh());

  return (
    <>
      <Link className="back-link" to={routes.teach}>
        <ArrowLeftIcon /> Your courses
      </Link>
      <h1>Create a course</h1>
      <p className="muted">
        Save the course template to your computer, let an AI write the course there, and see it here
        as your students will.
      </p>

      <form
        className="draft-new"
        onSubmit={(e) => {
          e.preventDefault();
          setSaved(null);
          open.reset();
          if (title.trim()) create.mutate(title);
        }}
      >
        <label htmlFor="draft-title">New course</label>
        <div className="draft-new-row">
          <input
            id="draft-title"
            value={title}
            maxLength={120}
            placeholder="Course name"
            autoComplete="off"
            onChange={(e) => setTitle(e.target.value)}
          />
          <Button variant="primary" type="submit" disabled={!title.trim() || create.isPending}>
            {create.isPending ? "Saving…" : "Save as…"}
          </Button>
          <Button
            disabled={open.isPending}
            onClick={() => {
              setSaved(null);
              create.reset();
              open.mutate();
            }}
          >
            Open a folder…
          </Button>
        </div>
        <p role="status" className="muted">
          {saved && `Saved in ${saved}`}
        </p>
        {problem && <p role="alert">{problem.message}</p>}
      </form>

      <AiKey />

      {drafts.isPending ? (
        <StateView kind="loading" title="Reading your courses…" />
      ) : drafts.isError ? (
        <StateView
          kind="error"
          title="Your list could not be read"
          actions={<Button onClick={() => void drafts.refetch()}>Try again</Button>}
        >
          <p>{drafts.error.message}</p>
        </StateView>
      ) : !drafts.data.length ? (
        <StateView kind="empty" title="No courses in progress">
          <p>Give your first course a name above and choose where to save it.</p>
        </StateView>
      ) : (
        <ul className="draft-list" aria-label="Courses in progress">
          {drafts.data.map((draft) => (
            <li key={draft.id}>
              <DraftCard draft={draft} ai={ai} onChanged={() => void refresh()} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function DraftCard({
  draft,
  ai,
  onChanged,
}: {
  draft: DraftSummary;
  /** The AI's running or last job, for any course. */
  ai: AiProgress | null;
  onChanged: () => void;
}) {
  const connected = useAiSetup().data?.connected === true;
  const busy = ai?.state === "running";
  const writing = busy && ai.draft === draft.id;
  const [problem, setProblem] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  /** From Submit, which runs the same check. */
  const [blocked, setBlocked] = useState<DraftCheck | null>(null);
  const shared = {
    networkMode: "always" as const,
    onMutate: () => {
      setProblem(null);
      setBlocked(null);
    },
    onError: (e: AppError) => setProblem(e.message),
  };
  const check = useMutation<DraftCheck, AppError>({
    ...shared,
    mutationFn: () => checkDraft(draft.id),
  });
  const preview = useMutation<DraftPreview, AppError>({
    ...shared,
    mutationFn: () => previewDraft(draft.id),
    onSuccess: (result) => {
      // A course with errors cannot be shown; list them instead.
      if (result.status === "invalid") check.mutate();
    },
  });
  // Once the AI changes the files, an earlier result no longer fits.
  const onStarted = () => {
    setBlocked(null);
    check.reset();
    preview.reset();
  };
  const fix = useStartAi(draft.id, onStarted);
  const folder = useMutation<null, AppError>({
    ...shared,
    mutationFn: () => showDraftFolder(draft.id),
  });
  const hide = useMutation<null, AppError>({
    ...shared,
    mutationFn: () => hideDraft(draft.id),
    onSuccess: onChanged,
  });
  const result = blocked ?? check.data;
  const ready = draft.stage === "course";
  const missing = draft.stage === "missing";
  const step = nextStep(draft);

  return (
    <article className="draft-card" aria-labelledby={`draft-${draft.id}`}>
      <header>
        <div>
          <h2 id={`draft-${draft.id}`}>{draft.title}</h2>
          <small className="muted">{draft.folder}</small>
        </div>
        <StatusBadge tone={missing ? "warning" : ready ? "success" : "neutral"}>
          {stageLabel(draft)}
        </StatusBadge>
      </header>

      {connected && !missing && (
        <WriteWithAi draft={draft} busy={busy} progress={ai} onStarted={onStarted} />
      )}
      {connected && step.say ? (
        !writing && (
          <details className="draft-next">
            <summary>Use another AI tool instead</summary>
            <p>{step.text}</p>
            <CopyLine text={step.say} />
          </details>
        )
      ) : (
        <div className="draft-next">
          <p>{step.text}</p>
          {step.say && <CopyLine text={step.say} />}
        </div>
      )}

      <div className="btn-row">
        {ready && !writing && (
          <>
            <Button variant="primary" disabled={preview.isPending} onClick={() => preview.mutate()}>
              {preview.isPending ? "Opening…" : "Preview as a student"}
            </Button>
            <Button disabled={check.isPending} onClick={() => check.mutate()}>
              {check.isPending ? "Checking…" : "Check my course"}
            </Button>
            <Button onClick={() => setSubmitting(true)}>Submit…</Button>
          </>
        )}
        {!missing && <Button onClick={() => folder.mutate()}>Open folder</Button>}
        <Button
          variant="ghost"
          title="The files stay on your computer"
          onClick={() => hide.mutate()}
        >
          Remove from list
        </Button>
      </div>
      <p role="status" className="muted">
        {preview.data?.status === "opened" &&
          "The preview opened in its own window. Nothing you do there is saved or sent. After a change, choose Preview again."}
      </p>
      {problem && <p role="alert">{problem}</p>}
      {draft.sent && <SentStatus id={draft.id} sent={draft.sent} />}
      {result && (
        <CheckResult
          check={result}
          blocked={blocked ? "submit" : preview.data?.status === "invalid" ? "preview" : null}
          onFix={connected ? () => fix.mutate({ kind: "fix" }) : undefined}
          busy={busy || fix.isPending}
        />
      )}
      {fix.isError && <p role="alert">{fix.error.message}</p>}
      {submitting && (
        <SubmitDialog
          draft={draft}
          onClose={() => setSubmitting(false)}
          onSent={() => {
            setSubmitting(false);
            onChanged();
          }}
          onBlocked={(found) => {
            setSubmitting(false);
            setBlocked(found);
          }}
        />
      )}
    </article>
  );
}

/** Text to give to the AI tool. Without a label, the text itself is shown. */
function CopyLine({ text, label }: { text: string; label?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <div className="draft-say">
      {!label && <code>{text}</code>}
      <Button
        onClick={() => {
          navigator.clipboard.writeText(text).then(
            () => setState("copied"),
            () => setState("failed"),
          );
        }}
      >
        {label ?? "Copy"}
      </Button>
      <span role="status" className="muted">
        {state === "copied" ? "Copied" : state === "failed" ? "Select the text to copy it" : ""}
      </span>
    </div>
  );
}

function CheckResult({
  check,
  blocked,
  onFix,
  busy,
}: {
  check: DraftCheck;
  /** What could not go on because of these problems. */
  blocked: "preview" | "submit" | null;
  /** Lets the connected AI correct the modules. */
  onFix: (() => void) | undefined;
  busy: boolean;
}) {
  const { fix, advice, text } = draftReport(check);
  return (
    <section className="draft-check" aria-label="Check result">
      <h3>
        {!fix.length
          ? "Nothing has to be fixed"
          : blocked === "submit"
            ? "Fix these before you submit"
            : blocked
              ? "The preview needs these fixed first"
              : "The check found problems"}
      </h3>
      <p className="muted">
        This finds broken files and thin lessons. It cannot tell whether a fact or an answer is
        right, so read every module in the preview.
      </p>
      <ProblemList title="Must be fixed" problems={fix} open />
      <ProblemList title="Could be better" problems={advice} open={!fix.length} />
      {text && onFix && (
        <Button variant={fix.length ? "primary" : "secondary"} disabled={busy} onClick={onFix}>
          Let the AI correct this
        </Button>
      )}
      {text && <CopyLine text={text} label="Copy this list for the AI" />}
    </section>
  );
}

function ProblemList({
  title,
  problems,
  open,
}: {
  title: string;
  problems: DraftProblem[];
  open: boolean;
}) {
  if (!problems.length) return null;
  return (
    <details open={open}>
      <summary>
        {title} ({problems.length})
      </summary>
      <ul>
        {problems.map((p, i) => (
          <li key={i}>
            {p.place && <strong>{p.place}: </strong>}
            {p.message}
          </li>
        ))}
      </ul>
    </details>
  );
}
