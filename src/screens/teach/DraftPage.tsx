import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { routes } from "../../app/routes";
import type { AiProgress } from "../../ipc/bindings/AiProgress";
import type { AiWork } from "../../ipc/bindings/AiWork";
import type { AppError } from "../../ipc/bindings/AppError";
import type { ApprovalState } from "../../ipc/bindings/ApprovalState";
import type { DraftCheck } from "../../ipc/bindings/DraftCheck";
import type { DraftPreview } from "../../ipc/bindings/DraftPreview";
import type { DraftSummary } from "../../ipc/bindings/DraftSummary";
import type { OutlineView } from "../../ipc/bindings/OutlineView";
import { DrawPictures } from "./DrawPictures";
import {
  checkDraft,
  getOutline,
  hideDraft,
  listDrafts,
  openDraft,
  previewDraft,
  showDraftFolder,
} from "../../ipc/commands";
import { Button } from "../../ui/components/Button";
import { StateView } from "../../ui/components/StateView";
import { StatusBadge, type Tone } from "../../ui/components/StatusBadge";
import { ArrowLeftIcon, CheckIcon } from "../../ui/icons";
import { GetProgram, HandOffPanel, SendButton, WriterQuestion } from "./AiWriterPanel";
import { ExtraPractice, useProvePractice } from "./ExtraPractice";
import { LessonPlan, WrittenPlan } from "./LessonPlan";
import { ReadModule } from "./ReadModule";
import { ScheduleEditor } from "./ScheduleEditor";
import { SentStatus, SubmitDialog, useApproval } from "./SubmitCourse";
import {
  ALL_MODULES,
  AiJob,
  AiKey,
  AiUsage,
  Change,
  ConnectGemini,
  ModuleList,
  NextPart,
  Outline,
  useAiProgress,
  useAiSetup,
  useStartAi,
} from "./WriteWithAi";
import { trySolutions, type SolutionReport } from "./solutions";
import {
  APPROVAL_NOTES,
  NEEDS_WORK,
  STAGES,
  currentStage,
  draftReport,
  changeAllText,
  changeText,
  jobStage,
  solutionProblem,
  stageLabel,
  stageNote,
  stageState,
  stageWaitsFor,
  type DraftProblem,
  type StageId,
} from "./drafts";
import {
  WRITERS,
  hasArrived,
  isProgram,
  useHandOff,
  useSender,
  useWriterChoice,
  type Sender,
  type Task,
} from "./writer";

/** The check, and what running the solutions found: `null` when the course has errors. */
export interface FullCheck {
  check: DraftCheck;
  solutions: SolutionReport | null;
}

/** How often to look for what another program finished, in milliseconds. */
const LOOK_EVERY = 3000;

export const DRAFTS_KEY = ["drafts"] as const;

/** The courses on this computer. The files change outside KGPractica, so focus reads them again. */
export function useDrafts(waiting?: (drafts: DraftSummary[]) => boolean) {
  return useQuery<DraftSummary[], AppError>({
    queryKey: DRAFTS_KEY,
    queryFn: listDrafts,
    refetchOnWindowFocus: "always",
    networkMode: "always",
    // The teacher is in the other program's window meanwhile.
    refetchInterval: ({ state }) => (state.data && waiting?.(state.data) ? LOOK_EVERY : false),
    refetchIntervalInBackground: true,
  });
}

/**
 * One course being written (ADR-0043, ADR-0045), as five stages: lesson plan, outline, modules,
 * check and preview, submit. Each stage shows how far it is and the one next thing to do.
 */
export function DraftPage({ id }: { id: string }) {
  const client = useQueryClient();
  const [away] = useHandOff(id);
  const drafts = useDrafts((all) => {
    const now = all.find((d) => d.id === id);
    return !!now && !!away && !away.change && !hasArrived(away, now);
  });
  const refresh = () => void client.invalidateQueries({ queryKey: DRAFTS_KEY });
  const ai = useAiProgress(refresh);
  const draft = drafts.data?.find((d) => d.id === id);
  return (
    <>
      {away && draft && <DrawPictures id={draft.id} />}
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
  const setup = useAiSetup();
  const connected = setup.data?.connected === true;
  const navigate = useNavigate();
  const busy = ai?.state === "running";
  const mine = ai?.draft === draft.id ? ai : null;
  const writing = busy && mine !== null;
  const [chosen, setChosen] = useState<StageId | null>(null);
  const [changing, setChanging] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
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
  const proof = useProvePractice(draft.id, mine, begin);
  const choice = useWriterChoice(draft.id);
  // A course that Gemini is writing now was started with it, before this was asked.
  const writer = choice.data?.course ?? choice.data?.usual ?? (mine ? "gemini" : null);
  const sender = useSender({
    draft,
    writer,
    connected,
    busy: busy || start.isPending,
    writing,
    start: start.mutateAsync,
  });
  const [away] = useHandOff(draft.id);
  const approval = useApproval(draft).data ?? null;
  const folder = useMutation<null, AppError>({
    ...shared,
    mutationFn: () => showDraftFolder(draft.id),
  });
  const earlier = useMutation<null, AppError>({
    ...shared,
    mutationFn: () => showDraftFolder(draft.id, true),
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
  const titles = new Map(outline.data?.modules.map((m) => [m.id, m.title]));
  const report = result ? draftReport(result.check, result.solutions, titles) : null;
  const passed = report !== null && !report.fix.length;
  const previewed = preview.data?.status === "opened";

  /** Says what to change; closing it brings back the next step. */
  const change = (module: string | null, onCancel?: () => void) => (
    <Change
      key={module ?? "all"}
      question={module === null ? "What should change in the outline?" : undefined}
      modules={module === null ? [] : written}
      initial={onCancel ? module : null}
      sender={sender}
      onCancel={onCancel}
      onShowEarlier={() => earlier.mutate()}
      task={(request, chosen) => ({
        label: "Send this change",
        to: true,
        here: "Change it",
        copy: "Copy this request",
        say: chosen === ALL_MODULES ? changeAllText(request) : changeText(request, chosen),
        work:
          chosen === ALL_MODULES
            ? { kind: "change_all", request, after: null }
            : chosen
              ? { kind: "change_module", module: chosen, request }
              : { kind: "change_outline", request },
      })}
    />
  );
  const next = (
    <NextPart
      draft={draft}
      outline={outline.data ?? null}
      sender={sender}
      onChangeFirst={draft.stage === "outline" ? () => setChanging("outline") : undefined}
    />
  );
  // The failed job offers to go on with the same work itself.
  const retrying =
    mine?.state === "failed" && (mine.work.kind === "next_module" || mine.work.kind === "rest");
  // Not offered again while a program or tool still works on it.
  const offersNext = !retrying && !(away && !away.change && !hasArrived(away, draft));

  const panel = (): ReactNode => {
    // A put-together course can be submitted straight from the check.
    const open =
      stageState(shown, draft) !== "later" ||
      shown === following ||
      (shown === "submit" && draft.stage === "course");
    if (!open) return <p className="draft-waits">{stageWaitsFor(shown)}</p>;
    switch (shown) {
      case "plan":
        if (draft.stage !== "brief")
          return <WrittenPlan id={draft.id} modules={draft.stage !== "outline"} />;
        if (writing)
          return <p className="muted">The AI is writing the outline from this lesson plan.</p>;
        return writer && <LessonPlan id={draft.id} writer={writer} sender={sender} />;
      case "outline":
        return (
          <>
            {job("outline")}
            {outline.data && <Outline outline={outline.data} />}
            {draft.stage === "outline" && !writing && sender.mode && (
              <div className={changing ? "draft-act" : "draft-act is-in-reach"}>
                {changing ? change(null, () => setChanging(null)) : offersNext && next}
              </div>
            )}
            {draft.stage !== "outline" && outline.data && (
              <p className="muted">
                The modules are being written from this outline. A change now goes module by module,
                under Modules.
              </p>
            )}
          </>
        );
      case "modules":
        return (
          <>
            {job("modules")}
            {outline.data && (
              <ModuleList
                outline={outline.data}
                progress={mine}
                onRead={setReading}
                onChange={sender.mode && !writing ? setChanging : undefined}
              />
            )}
            {!writing && sender.mode && (
              <div className="draft-act">
                {changing
                  ? change(changing, () => setChanging(null))
                  : draft.stage === "modules" && offersNext && next}
              </div>
            )}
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
                <ol className="check-steps">
                  <li>
                    <div>
                      <h3>Check the course</h3>
                      <p className="muted">
                        Finds broken files and thin lessons, and runs the solutions of the coding
                        tasks.
                      </p>
                      <p role="status">
                        {check.isPending
                          ? tried
                            ? `Trying the solutions of the tasks: ${String(tried[0] + 1)} of ${String(tried[1])}`
                            : "Checking the course and trying its solutions."
                          : report && foundText(report.fix.length)}
                      </p>
                    </div>
                    <div className="btn-row">
                      <Button
                        variant={report ? "secondary" : "primary"}
                        disabled={check.isPending}
                        onClick={() => check.mutate()}
                      >
                        {check.isPending ? "Checking…" : report ? "Check again" : "Check my course"}
                      </Button>
                      {tried && <Button onClick={stopTrying}>Stop checking</Button>}
                    </div>
                  </li>
                  <li>
                    <div>
                      <h3>Go through it as a student</h3>
                      <p className="muted">
                        The check cannot tell whether a fact or an explanation is right. Only you
                        can, so open every module.
                      </p>
                      <p role="status">
                        {previewed &&
                          "The preview opened in its own window. Nothing you do there is saved or sent. After a change, open it again."}
                      </p>
                    </div>
                    <div className="btn-row">
                      <Button
                        variant={passed && !previewed ? "primary" : "secondary"}
                        disabled={preview.isPending}
                        onClick={() => preview.mutate()}
                      >
                        {preview.isPending ? "Opening…" : "Preview as a student"}
                      </Button>
                    </div>
                  </li>
                </ol>
                {result && report && (
                  <CheckResult
                    report={report}
                    solutions={result.solutions}
                    titles={titles}
                    blocked={
                      blocked ? "submit" : preview.data?.status === "invalid" ? "preview" : null
                    }
                    sender={sender}
                  />
                )}
                {outline.data && (
                  <ExtraPractice outline={outline.data} sender={sender} proof={proof} />
                )}
                {written.length > 0 && sender.mode && (
                  <section className="draft-act" aria-labelledby="change-title">
                    <h3 id="change-title">Ask for a change</h3>
                    {change("")}
                  </section>
                )}
                <div className="draft-act">
                  <Button
                    variant={passed && previewed ? "primary" : "secondary"}
                    onClick={() => setChosen("submit")}
                  >
                    Go to Submit
                  </Button>
                </div>
              </>
            )}
          </>
        );
      case "submit":
        return (
          <>
            {draft.sent && <SentStatus draft={draft} sent={draft.sent} />}
            {writing ? (
              <p className="muted">You can submit when the AI has finished.</p>
            ) : (
              <>
                {draft.stage === "course" && <ScheduleEditor id={draft.id} />}
                <section className="submit-act" aria-labelledby="submit-title">
                  <h3 id="submit-title">
                    {draft.sent ? "Send a new version" : "Submit for approval"}
                  </h3>
                  <p>
                    Submitting publishes the course in SOI-AD, the GitHub organization that holds
                    your college’s courses. Students can open it at once, marked as not verified,
                    until a colleague who manages SOI-AD approves it.
                  </p>
                  <div className="btn-row">
                    <Button
                      variant={draft.sent ? "secondary" : "primary"}
                      onClick={() => setSubmitting(true)}
                    >
                      {draft.sent ? "Submit a new version…" : "Submit…"}
                    </Button>
                  </div>
                </section>
              </>
            )}
          </>
        );
    }
  };

  const [tone, label] = headline(draft, approval, report?.fix.length ?? null);
  const readModule = outline.data?.modules.find((m) => m.id === reading);
  // Reading a finished stage or submitting needs no AI.
  const needsAi = shown === currentStage(draft) || shown === "modules" || shown === "check";
  const asks = !writing && needsAi && shown !== "submit" && choice.isSuccess;

  return (
    <>
      <header className="draft-head">
        <div>
          <h1>{draft.title}</h1>
          <small className="muted">{draft.folder}</small>
        </div>
        <div className="draft-head-end">
          <StatusBadge tone={tone}>{label}</StatusBadge>
          <MoreMenu>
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
          </MoreMenu>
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
          <p>It was moved, renamed or deleted. If it was moved, open it from its new place.</p>
        </StateView>
      ) : (
        <>
          <nav aria-label="Stages of the course">
            <ol className="course-stages">
              {STAGES.map((s, i) => {
                const back = s.id === "submit" && approval !== null && NEEDS_WORK.has(approval);
                const state = back ? "now" : stageState(s.id, draft);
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
                          {live
                            ? "Writing now"
                            : s.id === "submit" && approval
                              ? APPROVAL_NOTES[approval]
                              : stageNote(s.id, draft)}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>

          <section className="draft-stage" aria-labelledby="draft-stage-title">
            <header className="draft-stage-head">
              <h2 id="draft-stage-title">{STAGES.find((s) => s.id === shown)?.label}</h2>
              {writer && (
                <p className="muted">
                  {WRITERS[writer].name} writes this course
                  {!writing && (
                    <>
                      {" · "}
                      <button
                        type="button"
                        className="link-button"
                        aria-expanded={choosing}
                        aria-label={choosing ? "Close the choice of AI" : "Change the AI"}
                        onClick={() => setChoosing((v) => !v)}
                      >
                        {choosing ? "Close" : "Change"}
                      </button>
                    </>
                  )}
                </p>
              )}
            </header>
            {choosing && !writing && (
              <div className="ai-choose">
                <WriterQuestion
                  id={draft.id}
                  chosen={writer}
                  connected={connected}
                  onDone={() => setChoosing(false)}
                />
                {connected && writer === "gemini" && <AiKey />}
                <AiUsage
                  id={draft.id}
                  refresh={`${String(mine?.requests)} ${String(mine?.state)}`}
                />
              </div>
            )}
            {busy && !mine && <p className="muted">The AI is writing another course now.</p>}
            <HandOffPanel draft={draft} />
            {!choosing && asks && !writer && (
              <WriterQuestion id={draft.id} chosen={null} connected={connected} />
            )}
            {!choosing && asks && writer === "gemini" && setup.isSuccess && !connected && (
              <ConnectGemini />
            )}
            {asks && isProgram(writer) && sender.mode === "copy" && (
              <p className="notice-line">
                {WRITERS[writer].name} was not found on this computer. You can copy the instructions
                and use it elsewhere. <GetProgram writer={writer} />
              </p>
            )}
            {panel()}
            {start.isError && sender.error === null && <p role="alert">{start.error.message}</p>}
            {sender.error && !(shown === "plan" && draft.stage === "brief") && (
              <p role="alert">{sender.error}</p>
            )}
            {outline.isError && <p role="alert">{outline.error.message}</p>}
            {choice.isError && <p role="alert">{choice.error.message}</p>}
          </section>
        </>
      )}

      {readModule && (
        <ReadModule
          id={draft.id}
          module={readModule}
          onClose={() => setReading(null)}
          onChange={
            sender.mode && !writing
              ? () => {
                  setReading(null);
                  setChanging(readModule.id);
                }
              : undefined
          }
        />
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

/** The tag beside the course's name: what is known now, and never a tick before the check. */
function headline(
  draft: DraftSummary,
  approval: ApprovalState | null,
  toFix: number | null,
): [Tone, string] {
  if (draft.stage === "missing") return ["warning", stageLabel(draft)];
  if (toFix !== null)
    return toFix ? ["warning", `${String(toFix)} to fix`] : ["success", "Checked, nothing to fix"];
  if (approval === "approved") return ["success", stageLabel(draft)];
  if (approval && NEEDS_WORK.has(approval)) return ["warning", APPROVAL_NOTES[approval]];
  if (draft.sent || draft.stage === "modules") return ["info", stageLabel(draft)];
  return ["neutral", stageLabel(draft)];
}

const foundText = (toFix: number) =>
  toFix
    ? `The check found ${toFix === 1 ? "1 problem" : `${String(toFix)} problems`} to fix.`
    : "Nothing has to be fixed.";

/** A small menu that closes like one: Escape, a click elsewhere, or moving on with Tab. */
function MoreMenu({ children }: { children: ReactNode }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (e.target instanceof Node && !menu.current?.contains(e.target)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      menu.current?.querySelector("summary")?.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("focusin", away);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("focusin", away);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return (
    <details
      ref={menu}
      className="draft-more"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>More</summary>
      <div className="draft-more-menu">{children}</div>
    </details>
  );
}

function CheckResult({
  report: { fix, advice, text },
  solutions,
  titles,
  blocked,
  sender,
}: {
  report: ReturnType<typeof draftReport>;
  solutions: SolutionReport | null;
  /** The name of each module, by its id. */
  titles: ReadonlyMap<string, string>;
  /** What could not go on because of these problems. */
  blocked: "preview" | "submit" | null;
  sender: Sender;
}) {
  const [files, setFiles] = useState(false);
  const untried = (solutions?.untried ?? []).map((p) => solutionProblem(p, titles));
  const task: Task | null = text
    ? {
        label: fix.length ? "Fix these" : "Improve these",
        here: "Let the AI correct this",
        copy: "Copy this list for the AI",
        say: text,
        work: {
          kind: "fix",
          solutions: (solutions?.failed ?? []).map((p) => ({
            module: p.module,
            task: p.task,
            message: `\`${p.task}\`: ${p.message}`,
          })),
        },
      }
    : null;
  return (
    <section className="draft-check" aria-label="Check result">
      <h3>
        {!fix.length
          ? "Nothing has to be fixed"
          : blocked === "submit"
            ? "Fix these before you submit"
            : blocked
              ? "The preview needs these fixed first"
              : "What the check found"}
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
      <ProblemList title="Must be fixed" problems={fix} files={files} open />
      <ProblemList title="Could be better" problems={advice} files={files} open={!fix.length} />
      <ProblemList title="Could not be tried" problems={untried} files={files} open={false} />
      {[...fix, ...advice, ...untried].some((p) => p.path) && (
        <p>
          <button
            type="button"
            className="link-button"
            aria-pressed={files}
            onClick={() => setFiles((v) => !v)}
          >
            {files ? "Hide file names" : "Show file names"}
          </button>
        </p>
      )}
      {task && sender.mode && (
        <div className="btn-row">
          <SendButton sender={sender} task={task} secondary={!fix.length} />
        </div>
      )}
    </section>
  );
}

function ProblemList({
  title,
  problems,
  files,
  open,
}: {
  title: string;
  problems: DraftProblem[];
  /** Also shows the file of each problem, for those who edit files themselves. */
  files: boolean;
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
            {files && p.path && <code>{p.path}</code>}
          </li>
        ))}
      </ul>
    </details>
  );
}
