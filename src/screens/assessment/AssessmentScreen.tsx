import { useOutline } from "../lesson/useOutline";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { activityRegistry } from "../../activities";
import { CoderServicesContext } from "../../activities/coder/services";
import type { CoderServices } from "../../activities/coder/services";
import { common, isObj, rubric } from "../../activities/guards";
import { describeError } from "../../app/errors";
import { routes } from "../../app/routes";
import { useGitHubServices } from "../github/services";
import { requestSend } from "../submissions/autoSubmit";
import { SendStatus } from "../submissions/SendStatus";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckCircleIcon,
  CheckIcon,
  CircleIcon,
  ClockIcon,
  PlayIcon,
  QuizIcon,
  XCircleIcon,
} from "../../ui/icons";
import type { AppError } from "../../ipc/bindings/AppError";
import type { AssessmentResult } from "../../ipc/bindings/AssessmentResult";
import type { AssessmentView } from "../../ipc/bindings/AssessmentView";
import type { QuestionView } from "../../ipc/bindings/QuestionView";
import type { Response } from "../../ipc/bindings/Response";
import type { SessionView } from "../../ipc/bindings/SessionView";
import {
  checkRuntimePack,
  finishAssessment,
  getAssessment,
  getDataset,
  getRuntimePacks,
  getTddHarness,
  installRuntimePack,
  reviewAssessmentAnswer,
  saveAssessmentAnswer,
  startAssessment,
} from "../../ipc/commands";
import { InlineMarkdown } from "../../markdown/InlineMarkdown";
import { LessonContext } from "../../markdown/context";
import type { LessonContextValue } from "../../markdown/context";
import { LessonMarkdown } from "../../markdown/LessonMarkdown";
import { runtime, runtimeLabel } from "../../runtime/runtimes";
import { Button } from "../../ui/components/Button";
import { Dialog } from "../../ui/components/Dialog";
import { MilestoneList } from "../../ui/components/MilestoneList";
import { StateView } from "../../ui/components/StateView";
import { useFocusGuard } from "./useFocusGuard";
import { ProctoredContext } from "../../markdown/proctored";

function isAppError(e: unknown): e is AppError {
  return typeof e === "object" && e !== null && "code" in e && "message" in e;
}

function errorText(e: unknown): string {
  return isAppError(e) ? describeError(e) : "Something went wrong. Your saved answers are safe.";
}

function minutes(seconds: number): string {
  const m = Math.round(seconds / 60);
  return `${String(m)} ${m === 1 ? "minute" : "minutes"}`;
}

function clock(seconds: number): string {
  const s = Math.max(0, seconds);
  return `${String(Math.floor(s / 60))}:${String(s % 60).padStart(2, "0")}`;
}

function points(hundredths: number): string {
  return (hundredths / 100).toLocaleString("en", { maximumFractionDigits: 2 });
}

/**
 * Remaining time from the wall-clock deadline (ADR-0008): announced at 5 minutes and 1 minute
 * left; no animation. Calls `onExpire` once when time is up.
 */
export function Timer({ deadline, onExpire }: { deadline: string; onExpire: () => void }) {
  const end = useMemo(() => new Date(deadline).getTime(), [deadline]);
  const [now, setNow] = useState(() => Date.now());
  const expired = useRef(false);
  const remaining = Math.ceil((end - now) / 1000);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (remaining <= 0 && !expired.current) {
      expired.current = true;
      onExpire();
    }
  }, [remaining, onExpire]);

  const announcement =
    remaining <= 0
      ? "Time is up."
      : remaining <= 60
        ? "1 minute left."
        : remaining <= 300
          ? "5 minutes left."
          : "";
  return (
    <div className={`timer${remaining <= 300 ? " timer-low" : ""}`}>
      <ClockIcon />
      <span className="timer-label">Time left</span>
      <span className="timer-value">{clock(remaining)}</span>
      <span className="visually-hidden" role="status">
        {announcement}
      </span>
    </div>
  );
}

/** One earlier attempt in words: passed, not passed, time ran out, or void. */
function attemptResult(
  h: { percent: number | null; status: string; voided: boolean },
  pass: number,
) {
  if (h.voided) return "Void: take it again";
  if (h.status === "expired") return "Time ran out";
  if (h.percent === null) return "No mark";
  return h.percent >= pass ? "Passed" : "Not passed";
}

function Intro({
  view,
  starting,
  onStart,
}: {
  view: AssessmentView;
  starting: boolean;
  onStart: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const timed = view.effective_limit_seconds !== null;
  const lastTry =
    view.can_start && view.attempt_limit !== null && view.attempt_limit - view.attempts_used === 1;
  return (
    <section className="card quiz-intro" aria-labelledby="intro-title">
      <div className="quiz-intro-head">
        <span className="quiz-intro-icon">
          <QuizIcon />
        </span>
        <div>
          <h2 id="intro-title">About this checkpoint</h2>
          <p>{view.description}</p>
        </div>
      </div>
      <dl className="fact-grid">
        <div>
          <dt>Questions</dt>
          <dd>{view.question_count}</dd>
        </div>
        <div>
          <dt>To pass</dt>
          <dd>{view.passing_percent}% or more</dd>
        </div>
        <div>
          <dt>Time</dt>
          <dd>
            {view.time_limit_minutes === null
              ? "No time limit"
              : view.effective_limit_seconds === null
                ? `No time limit (your time accommodation removes the ${String(view.time_limit_minutes)}-minute limit)`
                : view.multiplier_percent !== null && view.multiplier_percent !== 100
                  ? `${minutes(view.effective_limit_seconds)} (${String(view.time_limit_minutes)} minutes with your ${String(view.multiplier_percent / 100)}× time accommodation)`
                  : minutes(view.effective_limit_seconds)}
          </dd>
        </div>
        <div>
          <dt>Attempts</dt>
          <dd>
            {view.attempts_used} used
            {view.attempt_limit === null ? ", no limit" : ` of ${String(view.attempt_limit)}`}
          </dd>
        </div>
        {view.best_percent !== null && (
          <div>
            <dt>Best score</dt>
            <dd>{view.best_percent}%</dd>
          </div>
        )}
      </dl>
      {view.best_percent !== null && view.best_percent < view.passing_percent && (
        <p className="quiz-intro-result">
          Not passed yet: your best is {view.best_percent}%, and {view.passing_percent}% passes.
        </p>
      )}
      <p>
        Press <strong>Save answer</strong> on each question. You can change a saved answer, and go
        back to any question, until you finish.
        {timed && " The timer starts when you begin and keeps running, even if you close the app."}
      </p>
      {lastTry && (
        <p className="notice-focus is-warning" role="note">
          This is your last try. After it, this checkpoint can&apos;t be taken again.
        </p>
      )}
      <div className="quiz-intro-rules">
        <p>
          While you take it, KGPractica fills the screen, and your trainer sees if you switch to
          another window.
        </p>
        <details>
          <summary>What else happens during the checkpoint</summary>
          <ul>
            <li>The menu bar is hidden until you finish.</li>
            <li>Copy, paste, right-click, reload, print and dropping in files don&apos;t work.</li>
            <li>If you switch to another window, the questions are hidden until you come back.</li>
            <li>
              If Windows puts something on top, like the Start menu or a notification, come back
              within 5 seconds and it isn&apos;t counted.
            </li>
            <li>
              Your trainer sees when you started, when you left the window and what didn&apos;t
              work. Nothing on your screen, camera or clipboard is recorded.
            </li>
          </ul>
        </details>
      </div>
      {view.blocked_reason ? (
        <p role="note">{view.blocked_reason}</p>
      ) : (
        <div className="btn-row">
          <Button
            variant="primary"
            disabled={starting}
            onClick={() => (timed ? setConfirm(true) : onStart())}
          >
            <PlayIcon /> {starting ? "Starting…" : "Start the checkpoint"}
          </Button>
        </div>
      )}
      {view.history.length > 0 && (
        <details className="attempt-history">
          <summary>Earlier attempts ({view.history.length})</summary>
          <table className="gradebook">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Mark</th>
                <th scope="col">Result</th>
              </tr>
            </thead>
            <tbody>
              {view.history.map((h) => (
                <tr key={h.session_id}>
                  <td>
                    {new Date(h.started_at).toLocaleString(undefined, {
                      day: "numeric",
                      month: "short",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </td>
                  <td className="num">{h.percent === null ? "—" : `${String(h.percent)}%`}</td>
                  <td>{attemptResult(h, view.passing_percent)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
      {confirm && view.effective_limit_seconds !== null && (
        <Dialog
          title="Start the timer?"
          onCancel={() => setConfirm(false)}
          actions={
            <>
              <Button
                variant="primary"
                onClick={() => {
                  setConfirm(false);
                  onStart();
                }}
              >
                Start now
              </Button>
              <Button data-autofocus onClick={() => setConfirm(false)}>
                Not yet
              </Button>
            </>
          }
        >
          <p>
            You will have {minutes(view.effective_limit_seconds)}, and the screen fills when you
            start. When the time is up, the answers you saved are handed in.
          </p>
        </Dialog>
      )}
    </section>
  );
}

function Question({
  contentId,
  moduleId,
  session,
  question,
  index,
  onSaved,
}: {
  contentId: string;
  moduleId: string;
  session: SessionView;
  question: QuestionView;
  index: number;
  onSaved: (activityId: string, response: Response, reviewAttempt: number | null) => void;
}) {
  const renderer = activityRegistry.resolve(question.activity.type, question.activity.version);
  const info = common(question.activity.data);
  const [response, setResponse] = useState<Response | null>(null);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState(
    question.response !== null ? "You saved an answer earlier. Saving again replaces it." : "",
  );
  const [error, setError] = useState<string | null>(null);
  const [met, setMet] = useState<string[]>([]);
  const [reviewAttempt, setReviewAttempt] = useState<number | null>(question.awaiting_review);
  const onChange = useCallback((r: Response | null) => setResponse(r), []);

  async function save(r: Response | null) {
    if (!r) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await saveAssessmentAnswer(
        contentId,
        moduleId,
        session.session_id,
        question.activity.id,
        r,
      );
      setStatus(
        saved.needs_review
          ? "Answer saved. Now check it against the rubric."
          : "Answer saved. You can change it until you finish.",
      );
      setReviewAttempt(saved.needs_review ? saved.attempt_id : null);
      onSaved(question.activity.id, r, saved.needs_review ? saved.attempt_id : null);
    } catch (e: unknown) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  async function review(attemptId: number) {
    setSaving(true);
    setError(null);
    try {
      await reviewAssessmentAnswer(
        contentId,
        moduleId,
        session.session_id,
        question.activity.id,
        attemptId,
        met,
      );
      setReviewAttempt(null);
      setStatus("Self-review saved.");
      onSaved(question.activity.id, { kind: "free_text", text: "" }, null);
    } catch (e: unknown) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  const criteria = isObj(question.activity.data) ? (rubric(question.activity.data) ?? []) : [];
  return (
    <article className="activity" aria-labelledby={`q-${question.activity.id}`}>
      <h2 id={`q-${question.activity.id}`}>
        Question {index + 1}
        <span className="muted">
          {" "}
          · {question.points} {question.points === 1 ? "point" : "points"}
        </span>
      </h2>
      {info && (
        <div className="activity-prompt">
          <LessonMarkdown markdown={info.prompt} />
        </div>
      )}
      {!renderer ? (
        <p role="note">This question needs a part of KGPractica this version doesn&apos;t have.</p>
      ) : (
        <>
          {renderer.ownsSubmit && (
            <p className="muted">
              “Submit for checking” saves your answer. Results appear after you finish.
            </p>
          )}
          <renderer.Render
            data={question.activity.data}
            idPrefix={`q${String(index)}`}
            disabled={saving}
            feedback={null}
            onChange={onChange}
            onSubmit={(r) => void save(r)}
            draft={null}
          />
          {!renderer.ownsSubmit && (
            <div className="btn-row">
              <Button
                variant="primary"
                disabled={!response || saving}
                onClick={() => void save(response)}
              >
                {saving ? "Saving…" : "Save answer"}
              </Button>
            </div>
          )}
        </>
      )}
      {reviewAttempt !== null && (
        <section className="self-review" aria-label="Review your answer">
          <p>Tick each point that your answer does.</p>
          {criteria.map((c) => (
            <div key={c.id} className="choice">
              <input
                type="checkbox"
                id={`q${String(index)}-r-${c.id}`}
                checked={met.includes(c.id)}
                onChange={() =>
                  setMet((m) => (m.includes(c.id) ? m.filter((x) => x !== c.id) : [...m, c.id]))
                }
              />
              <label htmlFor={`q${String(index)}-r-${c.id}`}>
                <InlineMarkdown>{c.criterion}</InlineMarkdown>
              </label>
            </div>
          ))}
          <Button variant="primary" disabled={saving} onClick={() => void review(reviewAttempt)}>
            Save self-review
          </Button>
        </section>
      )}
      <p className="muted" role="status">
        {status}
      </p>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </article>
  );
}

function InProgress({
  contentId,
  moduleId,
  session,
  onFinished,
}: {
  contentId: string;
  moduleId: string;
  session: SessionView;
  onFinished: (result: AssessmentResult) => void;
}) {
  const [index, setIndex] = useState(0);
  const [answered, setAnswered] = useState<Set<string>>(
    () =>
      new Set(
        session.questions
          .filter((q) => q.response !== null && q.awaiting_review === null)
          .map((q) => q.activity.id),
      ),
  );
  const [confirm, setConfirm] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = session.questions[index];
  const guard = useFocusGuard(contentId, moduleId, session.session_id);

  const finish = useCallback(async () => {
    setConfirm(false);
    setFinishing(true);
    setError(null);
    try {
      onFinished(await finishAssessment(contentId, moduleId, session.session_id));
    } catch (e: unknown) {
      setError(errorText(e));
      setFinishing(false);
    }
  }, [contentId, moduleId, session.session_id, onFinished]);

  const unanswered = session.questions.length - answered.size;
  const last = index >= session.questions.length - 1;
  return (
    <div className="assessment">
      {guard.left + guard.stopped === 0 ? (
        // Quiet while nothing has happened; the counts appear the moment something is noted.
        <p className="watch-line">
          {guard.lock === "locked"
            ? "Full screen"
            : guard.lock === "locking"
              ? "Starting full screen…"
              : "Not full screen"}{" "}
          · nothing noted
        </p>
      ) : (
        <dl className="fact-grid watch-strip" aria-label="Noted for your trainer">
          <div className={guard.left > 0 ? "is-noted" : undefined}>
            <dt>Times you left the window</dt>
            <dd>{guard.left}</dd>
          </div>
          <div className={guard.stopped > 0 ? "is-noted" : undefined}>
            <dt>Copy, paste or shortcuts blocked</dt>
            <dd>{guard.stopped}</dd>
          </div>
        </dl>
      )}
      <p className="watch-message" role="status">
        {guard.message}
      </p>
      {guard.lock === "unavailable" && (
        <p className="notice-focus is-warning" role="alert">
          This computer didn&apos;t allow full screen. Stay in this window: switching away is still
          counted for your trainer.
        </p>
      )}
      <div className="assessment-bar">
        <span className="assessment-count">
          Question {index + 1} of {session.questions.length} · {answered.size} answered
        </span>
        {session.deadline && <Timer deadline={session.deadline} onExpire={() => void finish()} />}
      </div>
      <nav aria-label="Questions" className="question-nav">
        <ol>
          {session.questions.map((q, i) => (
            <li key={q.activity.id}>
              <button
                type="button"
                className={`q-dot${answered.has(q.activity.id) ? " is-answered" : ""}`}
                aria-current={i === index ? "step" : undefined}
                onClick={() => setIndex(i)}
              >
                {i + 1}
                {answered.has(q.activity.id) && <CheckIcon />}
                <span className="visually-hidden">
                  {answered.has(q.activity.id) ? ", answered" : ", not answered"}
                </span>
              </button>
            </li>
          ))}
        </ol>
      </nav>
      {guard.away ? (
        <div className="card">
          <h2>Questions hidden</h2>
          <p>
            You switched away from the checkpoint, and this was counted for your trainer.
            {session.deadline ? " The timer is still running." : ""}
          </p>
          <Button variant="primary" onClick={() => window.focus()}>
            Back to the checkpoint
          </Button>
        </div>
      ) : guard.paused ? (
        <div className="card" role="status">
          <h2>Questions hidden</h2>
          <p>
            Windows put something on top of the checkpoint, like the Start menu or a notification.
            Come back within 5 seconds and it isn&apos;t counted.
          </p>
        </div>
      ) : null}
      <div hidden={guard.away || guard.paused}>
        {current && (
          <LessonContextFor contentId={contentId} moduleId={moduleId}>
            <ProctoredContext.Provider value={true}>
              <Question
                key={current.activity.id}
                contentId={contentId}
                moduleId={moduleId}
                session={session}
                question={current}
                index={index}
                onSaved={(id, _r, review) =>
                  setAnswered((set) => {
                    const next = new Set(set);
                    if (review === null) next.add(id);
                    else next.delete(id);
                    return next;
                  })
                }
              />
            </ProctoredContext.Provider>
          </LessonContextFor>
        )}
      </div>
      <div className="btn-row quiz-actions">
        <Button onClick={() => setIndex(index - 1)} disabled={index === 0}>
          <ArrowLeftIcon /> Previous question
        </Button>
        {!last && (
          <Button variant="primary" onClick={() => setIndex(index + 1)}>
            Next question <ArrowRightIcon />
          </Button>
        )}
        <span className="spacer" />
        {/* Finishing is the main action only on the last question, so it isn't pressed early. */}
        <Button
          variant={last ? "primary" : "secondary"}
          onClick={() => setConfirm(true)}
          disabled={finishing}
        >
          {finishing
            ? "Finishing…"
            : unanswered > 0 && last
              ? `Finish (${String(unanswered)} not answered)`
              : "Finish the checkpoint"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {confirm && (
        <Dialog
          title="Finish the checkpoint?"
          onCancel={() => setConfirm(false)}
          actions={
            <>
              <Button variant="primary" onClick={() => void finish()}>
                Finish and hand in
              </Button>
              <Button onClick={() => setConfirm(false)}>Keep working</Button>
            </>
          }
        >
          <p>
            {unanswered === 0
              ? "Every question has a saved answer."
              : `${String(unanswered)} ${unanswered === 1 ? "question has" : "questions have"} no saved answer and will score 0.`}{" "}
            You can&apos;t change answers after finishing.
          </p>
        </Dialog>
      )}
    </div>
  );
}

/** Lesson context (for prompts) and coder services (for code questions) inside an assessment. */
function LessonContextFor({
  contentId,
  moduleId,
  children,
}: {
  contentId: string;
  moduleId: string;
  children: React.ReactNode;
}) {
  const navigate = useNavigate();
  const lesson = useMemo<LessonContextValue>(
    () => ({
      contentId,
      moduleId,
      lessonFiles: {},
      onOpenModule: (id) => void navigate(routes.lesson(id)),
    }),
    [contentId, moduleId, navigate],
  );
  const coder = useMemo<CoderServices>(
    () => ({
      runtime,
      runtimeLabel,
      loadDataset: (name) => getDataset(contentId, moduleId, name),
      // Assessment answers are saved as attempts, not drafts.
      saveDraft: () => Promise.resolve(),
      loadTddHarness: (activityId) => getTddHarness(contentId, moduleId, activityId),
      packs: { list: getRuntimePacks, check: checkRuntimePack, install: installRuntimePack },
    }),
    [contentId, moduleId],
  );
  return (
    <LessonContext.Provider value={lesson}>
      <CoderServicesContext.Provider value={coder}>{children}</CoderServicesContext.Provider>
    </LessonContext.Provider>
  );
}

/** The score as a ring; the same numbers are always written out beside it. */
export function ScoreRing({ percent, passMark }: { percent: number; passMark: number }) {
  const r = 52;
  const length = 2 * Math.PI * r;
  const shown = Math.max(0, Math.min(100, percent));
  const mark = (passMark / 100) * 360 - 90;
  return (
    <svg className="score-ring" viewBox="0 0 128 128" width="128" height="128" aria-hidden="true">
      <circle className="score-track" cx="64" cy="64" r={r} />
      <circle
        className="score-value"
        cx="64"
        cy="64"
        r={r}
        strokeDasharray={`${String((shown / 100) * length)} ${String(length)}`}
        transform="rotate(-90 64 64)"
      />
      <line
        className="score-mark"
        x1="64"
        y1="4"
        x2="64"
        y2="20"
        transform={`rotate(${String(mark + 90)} 64 64)`}
      />
      <text x="64" y="70" textAnchor="middle" className="score-text">
        {percent}%
      </text>
    </svg>
  );
}

function Result({
  contentId,
  result,
  passMark,
  canRetake,
  onRetake,
}: {
  contentId: string;
  result: AssessmentResult;
  passMark: number;
  canRetake: boolean;
  onRetake: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const objective = result.questions.filter((q) => !q.self_reviewed);
  const reviewed = result.questions.filter((q) => q.self_reviewed);
  const row = (q: AssessmentResult["questions"][number], i: number) => {
    const right = q.feedback.filter((f) => f.correct).length;
    const full = q.earned >= q.points * 100;
    const none = q.earned === 0;
    return (
      <li
        key={q.activity_id}
        className={`review-row ${full ? "is-full" : none ? "is-none" : "is-part"}`}
      >
        <span className="review-icon">
          {full ? <CheckCircleIcon /> : none ? <XCircleIcon /> : <CircleIcon />}
        </span>
        <span className="review-text">
          {q.title || `Question ${String(i + 1)}`}: {points(q.earned)} of {q.points}{" "}
          {q.points === 1 ? "point" : "points"}
          {!q.answered && <span className="muted"> (no answer)</span>}
          {q.feedback.length > 1 && (
            <span className="muted">
              {" "}
              · {right} of {q.feedback.length} parts correct
            </span>
          )}
        </span>
      </li>
    );
  };
  return (
    <section
      className={`card result ${result.passed ? "result-pass" : "result-retry"}`}
      role="status"
      aria-live="polite"
    >
      <div className="score-head">
        <ScoreRing percent={result.percent} passMark={passMark} />
        <div>
          <h2 ref={heading} tabIndex={-1}>
            {result.passed ? "Passed" : "Not passed yet"}
          </h2>
          {result.expired && <p>Time ran out, so the answers you saved were submitted.</p>}
          <p>
            You scored {result.percent}% ({points(result.earned)} of {points(result.total)} points).
          </p>
          <p className="muted">
            Pass mark {passMark}%.{" "}
            {result.passed
              ? "Well done."
              : "Look at the questions below, revise the lesson, then try again."}
          </p>
        </div>
      </div>
      <MilestoneList milestones={result.milestones} />
      <h3>Questions</h3>
      <ul className="review-list">{objective.map(row)}</ul>
      {reviewed.length > 0 && (
        <>
          <h3>Self-reviewed answers</h3>
          <p className="muted">
            These scores are your own rubric review. Your trainer can review them later.
          </p>
          <ul className="review-list">{reviewed.map(row)}</ul>
        </>
      )}
      <div className="btn-row">
        <Link className="btn btn-primary" to={routes.course}>
          Back to the course
        </Link>
        {canRetake && <Button onClick={onRetake}>Try the checkpoint again</Button>}
      </div>
      <SendStatus contentId={contentId} />
    </section>
  );
}

/** A module's assessment: intro, timed attempt, and result (ADR-0008). */
export function AssessmentScreen({ contentId }: { contentId: string }) {
  const { moduleId = "" } = useParams();
  const queryClient = useQueryClient();
  const queryKey = useMemo(() => ["assessment", contentId, moduleId], [contentId, moduleId]);
  const view = useQuery<AssessmentView, AppError>({
    queryKey,
    queryFn: () => getAssessment(contentId, moduleId),
    refetchOnWindowFocus: false,
  });
  // The module's name, so the page says which checkpoint this is.
  const outline = useOutline(contentId);
  const moduleTitle = outline.data?.modules.find((m) => m.id === moduleId)?.title;
  const [session, setSession] = useState<SessionView | null>(null);
  const [result, setResult] = useState<AssessmentResult | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const github = useGitHubServices();
  const onFinished = useCallback(
    (r: AssessmentResult) => {
      // A finished checkpoint is sent to the trainer by itself (ADR-0027).
      void requestSend(contentId, github);
      setSession(null);
      setResult(r);
      // The cached view still holds the open session until it reloads.
      queryClient.setQueryData<AssessmentView>(queryKey, (old) => old && { ...old, session: null });
      void queryClient.invalidateQueries({ queryKey });
      void queryClient.invalidateQueries({ queryKey: ["course-progress"] });
    },
    [queryClient, queryKey, contentId, github],
  );

  if (view.isPending) return <StateView kind="loading" title="Opening the checkpoint…" />;
  if (view.isError) {
    return (
      <StateView
        kind="error"
        title="The checkpoint could not be opened"
        actions={
          <Link className="btn btn-ghost" to={routes.course}>
            Back to the course
          </Link>
        }
      >
        <p>{describeError(view.error)}</p>
      </StateView>
    );
  }

  const open = session ?? view.data.session;
  // A result just returned wins; an attempt that expired while away shows when nothing is open.
  const resultToShow = result ?? (open ? null : view.data.expired_result);

  async function start() {
    setStarting(true);
    setError(null);
    try {
      setResult(null);
      setSession(await startAssessment(contentId, moduleId));
    } catch (e: unknown) {
      setError(errorText(e));
    } finally {
      setStarting(false);
    }
  }

  return (
    <div className="quiz">
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <Link to={routes.course}>Course</Link>
        <span aria-hidden="true"> / </span>
        {moduleTitle && (
          <>
            <Link to={routes.lesson(moduleId)}>{moduleTitle}</Link>
            <span aria-hidden="true"> / </span>
          </>
        )}
        <span>Checkpoint</span>
      </nav>
      {/* The breadcrumb is hidden while a checkpoint runs; the heading names the module (F39). */}
      <h1 className="quiz-title">
        {view.data.title}
        {moduleTitle && <span className="quiz-title-module">{moduleTitle}</span>}
      </h1>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {resultToShow ? (
        <Result
          contentId={contentId}
          result={resultToShow}
          passMark={view.data.passing_percent}
          canRetake={view.data.can_start}
          onRetake={() => {
            setResult(null);
            queryClient.setQueryData<AssessmentView>(
              queryKey,
              (old) => old && { ...old, expired_result: null },
            );
          }}
        />
      ) : open ? (
        <InProgress
          contentId={contentId}
          moduleId={moduleId}
          session={open}
          onFinished={onFinished}
        />
      ) : (
        <Intro view={view.data} starting={starting} onStart={() => void start()} />
      )}
    </div>
  );
}
