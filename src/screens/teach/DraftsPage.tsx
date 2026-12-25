import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Paged } from "../../ui/components/Pager";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { routes } from "../../app/routes";
import type { AiProgress } from "../../ipc/bindings/AiProgress";
import type { AppError } from "../../ipc/bindings/AppError";
import type { DraftSummary } from "../../ipc/bindings/DraftSummary";
import { createDraft, openDraft } from "../../ipc/commands";
import { Button } from "../../ui/components/Button";
import { StateView } from "../../ui/components/StateView";
import { StatusBadge } from "../../ui/components/StatusBadge";
import { ArrowLeftIcon, ArrowRightIcon } from "../../ui/icons";
import { DRAFTS_KEY, useDrafts } from "./DraftPage";
import { useAiProgress } from "./WriteWithAi";
import { STAGES, currentStage, stageLabel, stageState } from "./drafts";

/**
 * Teach → Create a course (ADR-0043): save the course template to a folder, write it with AI here
 * (ADR-0045) or in any other tool, then check it and see it as a student does. Everything except
 * the AI works offline and without signing in.
 */
export function DraftsPage() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const drafts = useDrafts();
  const refresh = () => client.invalidateQueries({ queryKey: DRAFTS_KEY });
  const [title, setTitle] = useState("");
  const create = useMutation<DraftSummary | null, AppError, string>({
    mutationFn: createDraft,
    networkMode: "always",
    onSuccess: (draft) => {
      if (!draft) return;
      setTitle("");
      void refresh();
      void navigate(routes.teachDraft(draft.id));
    },
  });
  const open = useMutation<DraftSummary | null, AppError>({
    mutationFn: openDraft,
    networkMode: "always",
    onSuccess: (draft) => {
      if (!draft) return;
      void refresh();
      void navigate(routes.teachDraft(draft.id));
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
        Paste your lesson plan, and an AI writes the course with you, step by step. You read,
        correct and try everything before students see it.
      </p>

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
      ) : !drafts.data.length ? null : (
        <section className="teach-section" aria-labelledby="drafts-title">
          <h2 id="drafts-title">In progress</h2>
          <Paged items={drafts.data} perPage={10} name="Courses in progress">
            {(page) => (
              <ul className="draft-list" aria-label="Courses in progress">
                {page.map((draft) => (
                  <li key={draft.id}>
                    <DraftRow draft={draft} ai={ai} />
                  </li>
                ))}
              </ul>
            )}
          </Paged>
        </section>
      )}

      <form
        className="draft-new"
        onSubmit={(e) => {
          e.preventDefault();
          open.reset();
          if (title.trim()) create.mutate(title);
        }}
      >
        <h2 className="draft-new-title">
          {drafts.data?.length ? "Start another course" : "Start your first course"}
        </h2>
        <label htmlFor="draft-title">Course name</label>
        <div className="draft-new-row">
          <input
            id="draft-title"
            value={title}
            maxLength={120}
            autoComplete="off"
            aria-describedby="draft-title-hint"
            onChange={(e) => setTitle(e.target.value)}
          />
          <Button variant="primary" type="submit" disabled={!title.trim() || create.isPending}>
            {create.isPending ? "Creating…" : "Create course"}
          </Button>
        </div>
        <p id="draft-title-hint" className="muted draft-new-hint">
          Next, you choose where to keep its files on this computer. Already have a course folder?{" "}
          <button
            type="button"
            className="link-button"
            disabled={open.isPending}
            onClick={() => {
              create.reset();
              open.mutate();
            }}
          >
            Open it
          </button>
        </p>
        {problem && <p role="alert">{problem.message}</p>}
      </form>
    </>
  );
}

const CELL = { done: "is-done", now: "is-current", later: undefined };

/**
 * One course in the list: how far it is, and a link to its page. The stage cells are its status;
 * a tag shows only for what the cells can't say: the AI writing it now, or a missing folder (F27).
 */
export function DraftRow({ draft, ai }: { draft: DraftSummary; ai: AiProgress | null }) {
  const writing = ai?.state === "running" && ai.draft === draft.id;
  const stage = currentStage(draft);
  const at = STAGES.findIndex((s) => s.id === stage);
  return (
    <Link className="draft-row" to={routes.teachDraft(draft.id)}>
      <span className="draft-row-main">
        <span className="draft-row-title">{draft.title}</span>{" "}
        <small className="muted">{draft.folder}</small>
      </span>{" "}
      {stage && (
        <span className="draft-row-stage">
          <span className="stage-cells" aria-hidden="true">
            {STAGES.map((s) => (
              <i key={s.id} className={CELL[stageState(s.id, draft)]} />
            ))}
          </span>
          <span className="visually-hidden">
            Stage {at + 1} of {STAGES.length}:{" "}
          </span>
          {STAGES[at]?.label}
        </span>
      )}
      {writing ? (
        <StatusBadge tone="info">The AI is writing</StatusBadge>
      ) : draft.stage === "missing" || !stage ? (
        <StatusBadge tone={draft.stage === "missing" ? "warning" : "neutral"}>
          {stageLabel(draft)}
        </StatusBadge>
      ) : null}
      <ArrowRightIcon />
    </Link>
  );
}
