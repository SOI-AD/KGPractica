import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { routes } from "../../app/routes";
import type { AiProgress } from "../../ipc/bindings/AiProgress";
import type { AiWork } from "../../ipc/bindings/AiWork";
import type { AppError } from "../../ipc/bindings/AppError";
import type { DraftCheck } from "../../ipc/bindings/DraftCheck";
import type { DraftPreview } from "../../ipc/bindings/DraftPreview";
import type { DraftSummary } from "../../ipc/bindings/DraftSummary";
import type { OutlineView } from "../../ipc/bindings/OutlineView";
import {
  checkDraft,
  getBrief,
  getOutline,
  hideDraft,
  listDrafts,
  openDraft,
  previewDraft,
  showDraftFolder,
} from "../../ipc/commands";
import { Button } from "../../ui/components/Button";
import { StateView } from "../../ui/components/StateView";
import { StatusBadge } from "../../ui/components/StatusBadge";
import { ArrowLeftIcon, CheckIcon } from "../../ui/icons";
import { AiPrograms, AskProgram } from "./AiPrograms";
import { SentStatus, SubmitDialog } from "./SubmitCourse";
import {
  AiJob,
  AiKey,
  AiUsage,
  Brief,
  Change,
  Continue,
  ModuleList,
  Outline,
  useAiProgress,
  useAiSetup,
  useStartAi,
} from "./WriteWithAi";
import { trySolutions, type SolutionReport } from "./solutions";
import {
  STAGES,
  currentStage,
  draftReport,
  jobStage,
  nextStep,
  stageLabel,
  stageNote,
  stageState,
  stageWaitsFor,
  type DraftProblem,
  type StageId,
} from "./drafts";

/** The check, and what running the solutions found: `null` when the course has errors. */
export interface FullCheck {
  check: DraftCheck;
  solutions: SolutionReport | null;
}

export const DRAFTS_KEY = ["drafts"] as const;

/** The courses on this computer. The files change outside KGPractica, so focus reads them again. */
export function useDrafts() {
  return useQuery<DraftSummary[], AppError>({
    queryKey: DRAFTS_KEY,
    queryFn: listDrafts,
    refetchOnWindowFocus: "always",
    networkMode: "always",
  });
}

/**
 * One course being written (ADR-0043, ADR-0045), as five stages: lesson plan, outline, modules,
 * check and preview, submit. Each stage shows how far it is and the one next thing to do.
 */
export function DraftPage({ id }: { id: string }) {
  const client = useQueryClient();
  const drafts = useDrafts();
  const refresh = () => void client.invalidateQueries({ queryKey: DRAFTS_KEY });
  const ai = useAiProgress(refresh);
  const draft = drafts.data?.find((d) => d.id === id);
  return (
    <>
      <Link className="back-link" to={routes.teachCreate}>
        <ArrowLeftIcon /> Courses you are writing
      </Link>
      {drafts.isPending ? (
        <StateView kind="loading" title="Reading the course…" />
      ) : drafts.isError ? (
        <StateView
          kind="error"
          title="The course could not be read"
          actions={<Button onClick={() => void drafts.refetch()}>Try again</Button>}
        >
          <p>{drafts.error.message}</p>
        </StateView>
      ) : !draft ? (
        <StateView kind="empty" title="This course is not in your list">
          <p>
            It was removed from the list. Its files are still where they were saved:{" "}
            <Link to={routes.teachCreate}>open its folder again</Link>.
          </p>
        </StateView>
      ) : (
        <DraftView key={draft.id} draft={draft} ai={ai} onChanged={refresh} />
      )}
    </>
  );
}

function DraftView({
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
  const navigate = useNavigate();
  const busy = ai?.state === "running";
  const mine = ai?.draft === draft.id ? ai : null;
  const writing = busy && mine !== null;
  const [chosen, setChosen] = useState<StageId | null>(null);
  const [changing, setChanging] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  /** From Submit, which runs the same check. */
  const [blocked, setBlocked] = useState<FullCheck | null>(null);

  const outline = useQuery<OutlineView | null, AppError>({
    queryKey: ["outline", draft.id, draft.stage, draft.modules_written, mine?.saved, mine?.state],
    queryFn: () => getOutline(draft.id),
    networkMode: "always",
    enabled: draft.stage !== "brief" && draft.stage !== "missing",
    retry: false,
    // Another program may have changed it meanwhile.
    refetchOnWindowFocus: "always",
    placeholderData: (old) => old,
  });
  const shared = {
    networkMode: "always" as const,
    onMutate: () => {
      setProblem(null);
      setBlocked(null);
    },
    onError: (e: AppError) => setProblem(e.message),
  };
  const running = useRef<AbortController | null>(null);
  const stopTrying = () => running.current?.abort();
  useEffect(() => () => running.current?.abort(), []);
  const [tried, setTried] = useState<[done: number, of: number] | null>(null);
  const check = useMutation<FullCheck | null, AppError>({
    ...shared,
    mutationFn: async () => {
      const check = await checkDraft(draft.id);
      if (!check.quality) return { check, solutions: null };
      const { signal } = (running.current = new AbortController());
      try {
        const solutions = await trySolutions(draft.id, {
          signal,
          onProgress: (done, of) => setTried([done, of]),
        });
        return { check, solutions };
      } catch (e) {
        if (signal.aborted) return null;
        throw e;
      }
    },
    onSettled: () => setTried(null),
  });
  const preview = useMutation<DraftPreview, AppError>({
    ...shared,
    mutationFn: () => previewDraft(draft.id),
    onSuccess: (result) => {
      // A course with errors cannot be shown; list them instead.
      if (result.status === "invalid") check.mutate();
    },
  });
  // Once the AI changes the files, an earlier result no longer fits. The page follows the job.
  const onStarted = () => {
    setBlocked(null);
    setChanging(null);
    setChosen(null);
    check.reset();
    preview.reset();
  };
  const start = useStartAi(draft.id, onStarted);
  const begin = (work: AiWork) => start.mutate(work);
  const folder = useMutation<null, AppError>({
    ...shared,
    mutationFn: () => showDraftFolder(draft.id),
  });
  const hide = useMutation<null, AppError>({
    ...shared,
    mutationFn: () => hideDraft(draft.id),
    onSuccess: () => {
      onChanged();
      void navigate(routes.teachCreate);
    },
  });
  const reopen = useMutation<DraftSummary | null, AppError>({
    ...shared,
    mutationFn: openDraft,
    onSuccess: (found) => {
      if (found) onChanged();
    },
  });

  const written = outline.data?.modules.filter((m) => m.written) ?? [];
  const missing = draft.stage === "missing";
  // The page shows the stage of this course's job, while it runs and after it ends.
  const following = mine ? jobStage(mine.work) : null;
  const shown = chosen ?? following ?? currentStage(draft) ?? "plan";
  const result = blocked ?? check.data;
  const job = (stage: StageId) =>
    mine && jobStage(mine.work) === stage ? (
      <AiJob
        key={mine.state === "running" ? "running" : "ended"}
        progress={mine}
        busy={busy}
        onRetry={begin}
      />
    ) : null;
  const other = <OtherTool draft={draft} connected={connected} />;

  const panel = (): ReactNode => {
    // A put-together course can be submitted straight from the check.
    const open =
      stageState(shown, draft) !== "later" ||
      shown === following ||
      (shown === "submit" && draft.stage === "course");
    if (!open) return <p className="draft-waits">{stageWaitsFor(shown)}</p>;
    switch (shown) {
      case "plan":
        return draft.stage === "brief" ? (
          writing ? (
            <p className="muted">The AI is writing the outline from this lesson plan.</p>
          ) : (
            <>
              <Brief
                id={draft.id}
                connected={connected}
                busy={busy}
                onWrite={() => begin({ kind: "outline" })}
              />
              {!connected && (
                <p className="muted">Or connect Gemini, and KGPractica writes the outline here.</p>
              )}
              {other}
            </>
          )
        ) : (
          <BriefText id={draft.id} />
        );
      case "outline":
        return (
          <>
            {job("outline")}
            {outline.data && (
              <>
                <Outline outline={outline.data} open />
                {draft.stage === "outline" && connected && !writing && (
                  <Continue draft={draft} outline={outline.data} busy={busy} onStart={begin} />
                )}
                {draft.stage !== "outline" && (
                  <p className="muted">
                    The modules are being written from this outline. A change now goes module by
                    module, under Modules.
                  </p>
                )}
              </>
            )}
            {draft.stage === "outline" && !writing && other}
          </>
        );
      case "modules":
        return (
          <>
            {job("modules")}
            {outline.data && (
              <>
                <ModuleList
                  outline={outline.data}
                  progress={mine}
                  onChange={connected && !busy ? setChanging : undefined}
                />
                {connected && !writing && (
                  <Continue
                    draft={draft}
                    outline={outline.data}
                    busy={busy}
                    onStart={begin}
                    changing={changing}
                  />
                )}
              </>
            )}
            {draft.stage === "modules" && !writing && other}
          </>
        );
      case "check":
        return (
          <>
            {job("check")}
            {writing ? (
              <p className="muted">Check the course again when the AI has finished.</p>
            ) : (
              <>
                <p>
                  The check finds broken files and thin lessons, and runs the solutions of the
                  coding tasks. It cannot tell whether a fact or an explanation is right, so go
                  through every module as a student.
                </p>
                <div className="btn-row">
                  <Button
                    variant="primary"
                    disabled={preview.isPending}
                    onClick={() => preview.mutate()}
                  >
                    {preview.isPending ? "Opening…" : "Preview as a student"}
                  </Button>
                  <Button disabled={check.isPending} onClick={() => check.mutate()}>
                    {check.isPending ? "Checking…" : "Check my course"}
                  </Button>
                  {tried && <Button onClick={stopTrying}>Stop checking</Button>}
                  <Button onClick={() => setSubmitting(true)}>Submit…</Button>
                </div>
                {tried && (
                  <p className="muted">
                    Trying the solutions of the tasks: {tried[0] + 1} of {tried[1]}
                  </p>
                )}
                <p role="status" className="muted">
                  {check.isPending && "Checking the course and trying its solutions."}
                  {preview.data?.status === "opened" &&
                    "The preview opened in its own window. Nothing you do there is saved or sent. After a change, choose Preview again."}
                </p>
              </>
            )}
            {result && (
              <CheckResult
                id={draft.id}
                check={result.check}
                solutions={result.solutions}
                blocked={blocked ? "submit" : preview.data?.status === "invalid" ? "preview" : null}
                onFix={
                  connected
                    ? () =>
                        begin({
                          kind: "fix",
                          solutions: (result.solutions?.failed ?? []).map((p) => ({
                            module: p.module,
                            message: `\`${p.task}\`: ${p.message}`,
                          })),
                        })
                    : undefined
                }
                busy={busy || start.isPending}
              />
            )}
            {!writing &&
              (connected ? (
                written.length > 0 && (
                  <Change
                    id={draft.id}
                    label="What should change in this module?"
                    modules={written}
                    shown
                    busy={busy || start.isPending}
                    onSend={(request, module) => begin({ kind: "change_module", module, request })}
                  />
                )
              ) : (
                <AskProgram id={draft.id} />
              ))}
          </>
        );
      case "submit":
        return (
          <>
            {writing ? (
              <p className="muted">You can submit when the AI has finished.</p>
            ) : (
              <>
                <p>
                  Submitting publishes the course in SOI-AD. Students can open it at once, marked as
                  not verified, until an owner approves it.
                </p>
                <div className="btn-row">
                  <Button
                    variant={draft.sent ? "secondary" : "primary"}
                    onClick={() => setSubmitting(true)}
                  >
                    {draft.sent ? "Submit a new version…" : "Submit…"}
                  </Button>
                </div>
              </>
            )}
            {draft.sent && <SentStatus id={draft.id} sent={draft.sent} />}
          </>
        );
    }
  };

  return (
    <>
      <header className="draft-head">
        <div>
          <h1>{draft.title}</h1>
          <small className="muted">{draft.folder}</small>
        </div>
        <div className="draft-head-end">
          <StatusBadge
            tone={missing ? "warning" : draft.stage === "course" ? "success" : "neutral"}
          >
            {stageLabel(draft)}
          </StatusBadge>
          <details className="draft-more">
            <summary>More</summary>
            <div className="draft-more-menu">
              {!missing && (
                <Button variant="ghost" onClick={() => folder.mutate()}>
                  Open folder
                </Button>
              )}
              <Button
                variant="ghost"
                title="The files stay on your computer"
                disabled={writing}
                onClick={() => hide.mutate()}
              >
                Remove from list
              </Button>
            </div>
          </details>
        </div>
      </header>
      {problem && <p role="alert">{problem}</p>}

      {missing ? (
        <StateView
          kind="error"
          title="The course’s folder was not found"
          actions={
            <Button disabled={reopen.isPending} onClick={() => reopen.mutate()}>
              Open a folder…
            </Button>
          }
        >
          <p>{nextStep(draft).text}</p>
        </StateView>
      ) : (
        <>
          <nav aria-label="Stages of the course">
            <ol className="course-stages">
              {STAGES.map((s, i) => {
                const state = stageState(s.id, draft);
                const live = writing && following === s.id;
                return (
                  <li key={s.id} className={`is-${state}${live ? " is-live" : ""}`}>
                    <button
                      type="button"
                      aria-current={shown === s.id ? "step" : undefined}
                      onClick={() => setChosen(s.id)}
                    >
                      <span className="course-stages-dot" aria-hidden="true">
                        {state === "done" ? <CheckIcon /> : i + 1}
                      </span>
                      <span className="course-stages-text">
                        <span className="course-stages-label">{s.label}</span>{" "}
                        <span className="course-stages-note">
                          {live ? "Writing now" : stageNote(s.id, draft)}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>

          <div className="draft-layout">
            <section className="draft-stage" aria-labelledby="draft-stage-title">
              <h2 id="draft-stage-title">{STAGES.find((s) => s.id === shown)?.label}</h2>
              {busy && !mine && <p className="muted">The AI is writing another course now.</p>}
              {panel()}
              {start.isError && <p role="alert">{start.error.message}</p>}
              {outline.isError && <p role="alert">{outline.error.message}</p>}
            </section>
            <aside className="draft-aside" aria-label="AI">
              <AiKey />
              <AiUsage id={draft.id} refresh={`${String(mine?.requests)} ${String(mine?.state)}`} />
            </aside>
          </div>
        </>
      )}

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
            setChosen("check");
          }}
        />
      )}
    </>
  );
}

/** The lesson plan that the outline was written from. */
function BriefText({ id }: { id: string }) {
  const brief = useQuery<string, AppError>({
    queryKey: ["brief", id],
    queryFn: () => getBrief(id),
    networkMode: "always",
  });
  if (brief.isPending) return <StateView kind="loading" title="Reading the lesson plan…" />;
  if (brief.isError) return <p role="alert">{brief.error.message}</p>;
  return (
    <>
      <p className="muted">
        The outline was written from this lesson plan. To change the course now, ask for a change in
        the outline, or later in a module.
      </p>
      <pre className="draft-brief-text">{brief.data}</pre>
    </>
  );
}

/** How to go on with another AI tool, such as Claude or ChatGPT, in the course's folder. */
function OtherTool({ draft, connected }: { draft: DraftSummary; connected: boolean }) {
  const step = nextStep(draft);
  if (!step.say) return null;
  // The lesson plan's form has the programs itself, because it saves the plan first.
  const plan = draft.stage === "brief";
  return connected || plan ? (
    <>
      {!plan && <AiPrograms id={draft.id} text={step.say} />}
      <details className="draft-next">
        <summary>Use another AI tool instead</summary>
        <p>{step.text}</p>
        <CopyLine text={step.say} />
      </details>
    </>
  ) : (
    <div className="draft-next">
      <p>{step.text}</p>
      <CopyLine text={step.say} />
      <AiPrograms id={draft.id} text={step.say} />
      <p className="muted">Or connect Gemini, and KGPractica writes it here.</p>
    </div>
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
  id,
  check,
  solutions,
  blocked,
  onFix,
  busy,
}: {
  id: string;
  check: DraftCheck;
  solutions: SolutionReport | null;
  /** What could not go on because of these problems. */
  blocked: "preview" | "submit" | null;
  /** Lets the connected AI correct the modules. */
  onFix: (() => void) | undefined;
  busy: boolean;
}) {
  const { fix, advice, text } = draftReport(check, solutions);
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
      {solutions && solutions.tried > 0 && (
        <p>
          {solutions.tried === 1
            ? "1 solution was tried"
            : `${String(solutions.tried)} solutions were tried`}
          {solutions.failed.length
            ? `, and ${String(solutions.failed.length)} would be marked wrong.`
            : ", and every one is marked right."}
        </p>
      )}
      <ProblemList title="Must be fixed" problems={fix} open />
      <ProblemList title="Could be better" problems={advice} open={!fix.length} />
      <ProblemList
        title="Could not be tried"
        problems={(solutions?.untried ?? []).map((p) => ({
          place: `${p.module}, ${p.task}`,
          message: p.message,
        }))}
        open={false}
      />
      {text && onFix && (
        <Button variant={fix.length ? "primary" : "secondary"} disabled={busy} onClick={onFix}>
          Let the AI correct this
        </Button>
      )}
      {text && <CopyLine text={text} label="Copy this list for the AI" />}
      {text && <AiPrograms id={id} text={text} disabled={busy} />}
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
