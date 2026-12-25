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
import { AiKey, useAiProgress } from "./WriteWithAi";
import { STAGES, currentStage, stageLabel } from "./drafts";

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
        Save the course template to your computer, let an AI write the course there, and see it here
        as your students will. Gemini can write it inside KGPractica, or you can use your own Claude
        Code or Codex.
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
          <label htmlFor="draft-title">
            {drafts.data?.length ? "Start another course" : "Start your first course"}
          </label>
        </h2>
        <div className="draft-new-row">
          <input
            id="draft-title"
            value={title}
            maxLength={120}
            placeholder="Course name"
            autoComplete="off"
            aria-describedby="draft-title-hint"
            onChange={(e) => setTitle(e.target.value)}
          />
          <Button variant="primary" type="submit" disabled={!title.trim() || create.isPending}>
            {create.isPending ? "Saving…" : "Save as…"}
          </Button>
          <Button
            disabled={open.isPending}
            onClick={() => {
              create.reset();
              open.mutate();
            }}
          >
            Open a folder…
          </Button>
        </div>
        <p id="draft-title-hint" className="muted draft-new-hint">
          Type a name, then Save as… chooses the folder for its template. Already have one? Open a
          folder.
        </p>
        {problem && <p role="alert">{problem.message}</p>}
      </form>

      <AiKey />
    </>
  );
}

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
            {STAGES.map((s, i) => (
              <i key={s.id} className={i < at ? "is-done" : i === at ? "is-current" : undefined} />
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
