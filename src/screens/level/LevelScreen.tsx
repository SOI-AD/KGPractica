import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ErrorNote } from "../../ui/components/ErrorNote";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { activityRegistry } from "../../activities";
import { ActivityHost, TYPE_LABEL } from "../../activities/ActivityHost";
import { CoderServicesContext } from "../../activities/coder/services";
import type { CoderServices } from "../../activities/coder/services";
import { describeError } from "../../app/errors";
import { routes } from "../../app/routes";
import type { ActivityProgress } from "../../ipc/bindings/ActivityProgress";
import type { AppError } from "../../ipc/bindings/AppError";
import type { CoursePath } from "../../ipc/bindings/CoursePath";
import type { LevelCard } from "../../ipc/bindings/LevelCard";
import type { LevelStory } from "../../ipc/bindings/LevelStory";
import type { LevelSummary } from "../../ipc/bindings/LevelSummary";
import type { ModuleActivities } from "../../ipc/bindings/ModuleActivities";
import type { PathModule } from "../../ipc/bindings/PathModule";
import {
  checkRuntimePack,
  getCoursePath,
  getDataset,
  getLevelCard,
  getModuleActivities,
  getRuntimePacks,
  getTddHarness,
  installRuntimePack,
  saveDraft,
  saveProjectFile,
} from "../../ipc/commands";
import { LessonMarkdown } from "../../markdown/LessonMarkdown";
import { LessonContext } from "../../markdown/context";
import type { LessonContextValue } from "../../markdown/context";
import { runtime, runtimeLabel } from "../../runtime/runtimes";
import { Button } from "../../ui/components/Button";
import { StateView } from "../../ui/components/StateView";
import { BookIcon, CheckIcon, LockIcon, QuizIcon } from "../../ui/icons";
import { lockText, nextOpeningCheck } from "../course/opening";
import { useOutline } from "../lesson/useOutline";
import { useGitHubServices } from "../github/services";
import { requestSend } from "../submissions/autoSubmit";
import { SendStatus } from "../submissions/SendStatus";
import { PracticeCoach } from "../progress/PracticeInsights";

export const coursePathKey = (contentId: string) => ["course-path", contentId] as const;

/** The level-by-level path (ADR-0025), shared by the course page and the level screen. */
export function useCoursePath(contentId: string) {
  return useQuery<CoursePath, AppError>({
    queryKey: coursePathKey(contentId),
    queryFn: () => getCoursePath(contentId),
    // Modules open on time without a restart, also offline (ADR-0060).
    networkMode: "always",
    refetchInterval: (query) => nextOpeningCheck(query.state.data?.modules),
    refetchIntervalInBackground: true,
  });
}

/** What a level is called: its own title, or the kind of task. */
export function levelName(level: LevelSummary): string {
  return level.title ?? TYPE_LABEL[level.kind] ?? "Task";
}

const STATE_TEXT: Record<LevelSummary["state"], string> = {
  done: "done",
  current: "your next level",
  open: "open",
  locked: "locked",
};

const STATE_WORD: Record<LevelSummary["state"], string> = {
  done: "Done",
  current: "Next",
  open: "Open",
  locked: "Locked",
};

/**
 * The row of levels, ending in the checkpoint. Locked levels aren't links.
 * `strip` (the level screen) shows numbered squares; `sheet` (the course page) is the press sheet
 * of ADR-0047: a label per level with its name, printed solid when done, framed in red when next,
 * and only a keyline while locked. The accessible name is the same in both.
 */
/** Narrowest a sheet label may get before the row wraps (matches the CSS minimum). */
const SHEET_MIN_REM = 8.75;

/**
 * Lays a press sheet out in even rows: as many columns as fit, then the fewest rows, with the
 * labels spread evenly over them (7 labels that fit 5 a row become 4 + 3, not 5 + 2) (F46).
 */
function useBalancedColumns<T extends HTMLElement>(count: number) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || count === 0 || typeof ResizeObserver === "undefined") return;
    const lay = () => {
      const style = getComputedStyle(el);
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const gap = parseFloat(style.columnGap) || 0;
      const inner =
        el.clientWidth -
        (parseFloat(style.paddingLeft) || 0) -
        (parseFloat(style.paddingRight) || 0);
      const fits = Math.max(1, Math.floor((inner + gap) / (SHEET_MIN_REM * rem + gap)));
      const rows = Math.ceil(count / fits);
      const cols = Math.ceil(count / rows);
      el.style.gridTemplateColumns = `repeat(${String(cols)}, minmax(0, 1fr))`;
    };
    lay();
    const observer = new ResizeObserver(lay);
    observer.observe(el);
    return () => observer.disconnect();
  }, [count]);
  return ref;
}

export function LevelTrack({
  module: m,
  activeId,
  onCheckpointPage = false,
  variant = "strip",
}: {
  module: PathModule;
  activeId?: string;
  onCheckpointPage?: boolean;
  variant?: "strip" | "sheet";
}) {
  const sheet = variant === "sheet";
  const count = m.levels.length + (m.checkpoint ? 1 : 0);
  const sheetRef = useBalancedColumns<HTMLOListElement>(sheet ? count : 0);
  const checkpointState =
    m.checkpoint?.state === "passed"
      ? "Passed"
      : m.checkpoint?.state === "locked"
        ? "After the levels"
        : "Open";
  return (
    <ol ref={sheetRef} className={`level-track is-${variant}`} aria-label={`Levels of ${m.title}`}>
      {m.levels.map((level) => {
        const label = `Level ${String(level.number)}: ${levelName(level)}, ${STATE_TEXT[level.state]}`;
        const icon =
          level.state === "done" ? <CheckIcon /> : level.state === "locked" ? <LockIcon /> : null;
        const inner = sheet ? (
          <>
            {level.state === "current" && (
              <span className="level-tag" aria-hidden="true">
                Next
              </span>
            )}
            <span className="level-label-number">Level {level.number}</span>
            <span className="level-label-name">{levelName(level)}</span>
            <span className="level-label-state">
              {icon}
              {STATE_WORD[level.state]}
            </span>
          </>
        ) : level.state === "done" ? (
          // A done pip keeps its number, with a tick in the corner, so levels stay findable (F36).
          <>
            <span>{level.number}</span>
            <span className="level-pip-tick">
              <CheckIcon />
            </span>
          </>
        ) : (
          (icon ?? <span>{level.number}</span>)
        );
        const current = level.activity_id === activeId ? "step" : undefined;
        const cls = `${sheet ? "level-label" : "level-pip"} is-${level.state}`;
        return (
          <li key={level.activity_id}>
            {level.state === "locked" ? (
              <span className={cls} role="img" aria-label={label} title={label}>
                {inner}
              </span>
            ) : (
              <Link
                className={cls}
                to={routes.level(m.module_id, level.activity_id)}
                aria-label={label}
                aria-current={current}
                title={sheet ? undefined : label}
              >
                {inner}
              </Link>
            )}
          </li>
        );
      })}
      {m.checkpoint && (
        <li>
          {m.checkpoint.state === "locked" ? (
            <span
              className={`${sheet ? "level-label" : "level-pip"} is-checkpoint is-locked`}
              role="img"
              aria-label="Checkpoint, locked: finish every level first"
              title="Checkpoint, locked: finish every level first"
            >
              {sheet ? (
                <>
                  <span className="level-label-number">
                    <QuizIcon /> Checkpoint
                  </span>
                  <span className="level-label-state">{checkpointState}</span>
                </>
              ) : (
                <QuizIcon />
              )}
            </span>
          ) : (
            <Link
              className={`${sheet ? "level-label" : "level-pip"} is-checkpoint is-${m.checkpoint.state}`}
              to={routes.quiz(m.module_id)}
              aria-label={
                m.checkpoint.state === "passed" ? "Checkpoint, passed" : "Checkpoint, open"
              }
              aria-current={onCheckpointPage ? "step" : undefined}
              title={
                sheet
                  ? undefined
                  : m.checkpoint.state === "passed"
                    ? "Checkpoint, passed"
                    : "Checkpoint, open"
              }
            >
              {sheet ? (
                <>
                  <span className="level-label-number">
                    <QuizIcon /> Checkpoint
                  </span>
                  <span className="level-label-state">
                    {m.checkpoint.state === "passed" && <CheckIcon />}
                    {checkpointState}
                  </span>
                </>
              ) : (
                <QuizIcon />
              )}
            </Link>
          )}
        </li>
      )}
    </ol>
  );
}

/** The level's story: open when the level starts, then folded behind a "Story" button. */
function StoryCard({ story, onStart }: { story: LevelStory; onStart: () => void }) {
  const id = useId();
  return (
    <section className="story-card" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{story.title}</h2>
      {story.scenario.split(/\n{2,}/).map((p) => (
        <p key={p}>{p}</p>
      ))}
      {story.context && (
        <p className="story-context">
          <strong>Why this matters:</strong> {story.context}
        </p>
      )}
      <div className="story-start">
        <p className="story-task">{story.task}</p>
        <Button variant="primary" onClick={onStart}>
          Start
        </Button>
      </div>
    </section>
  );
}

/** One level: story, Learn card, then the task; Next level once it's passed. */
export function LevelScreen({ contentId }: { contentId: string }) {
  const { moduleId = "" } = useParams();
  const [search] = useSearchParams();
  const asked = search.get("activity");
  const path = useCoursePath(contentId);
  const queryClient = useQueryClient();
  const activitiesKey = useMemo(
    () => ["module-activities", contentId, moduleId],
    [contentId, moduleId],
  );
  // Fetched once per visit: refetching would reshuffle items mid-answer.
  const activities = useQuery<ModuleActivities, AppError>({
    queryKey: activitiesKey,
    queryFn: () => getModuleActivities(contentId, moduleId),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    gcTime: 0,
  });

  const github = useGitHubServices();
  const onProgress = useCallback(
    (progress: ActivityProgress) => {
      const before = queryClient
        .getQueryData<ModuleActivities>(activitiesKey)
        ?.activities.find((a) => a.id === progress.activity_id)?.progress.passed;
      // A passed level sends the work to the trainer by itself (ADR-0027).
      if (progress.passed && !before) void requestSend(contentId, github);
      queryClient.setQueryData<ModuleActivities>(
        activitiesKey,
        (old) =>
          old && {
            ...old,
            activities: old.activities.map((a) =>
              a.id === progress.activity_id ? { ...a, progress } : a,
            ),
          },
      );
      void queryClient.invalidateQueries({ queryKey: coursePathKey(contentId) });
      void queryClient.invalidateQueries({ queryKey: ["course-progress"] });
      void queryClient.invalidateQueries({ queryKey: ["practice-insights", contentId] });
    },
    [queryClient, activitiesKey, contentId, github],
  );

  if (path.isPending || activities.isPending)
    return <StateView kind="loading" title="Loading the level…" />;
  const failed = path.isError ? path : activities.isError ? activities : null;
  if (failed?.error) {
    return (
      <StateView
        kind="error"
        title="This level could not be loaded"
        actions={
          <>
            <Button onClick={() => void failed.refetch()}>Try again</Button>
            <Link className="btn btn-ghost" to={routes.course}>
              Back to the course
            </Link>
          </>
        }
      >
        <p>{describeError(failed.error)}</p>
      </StateView>
    );
  }
  if (!path.data || !activities.data) return null;
  const module = path.data.modules.find((m) => m.module_id === moduleId);
  if (!module) return <StateView kind="empty" title="This module isn't in the course" />;
  if (module.levels.length === 0) {
    return (
      <StateView
        kind="empty"
        title="This module has no levels"
        actions={
          <Link className="btn btn-primary" to={routes.lesson(moduleId)}>
            Read the lesson
          </Link>
        }
      />
    );
  }
  const level =
    module.levels.find((l) => l.activity_id === asked) ??
    module.levels.find((l) => l.state === "current") ??
    module.levels.find((l) => l.state === "open") ??
    module.levels[0];
  if (!level) return null;
  return (
    <LevelView
      key={level.activity_id}
      contentId={contentId}
      module={module}
      level={level}
      activities={activities.data}
      onProgress={onProgress}
    />
  );
}

/** What a task's texts and code editors need from its module. */
export function useTaskContext(contentId: string, moduleId: string) {
  const navigate = useNavigate();
  const outline = useOutline(contentId);
  const lessonFile = outline.data?.modules.find((x) => x.id === moduleId)?.lesson_file;
  const context = useMemo<LessonContextValue>(
    () => ({
      contentId,
      moduleId,
      lessonFiles: Object.fromEntries(
        (outline.data?.modules ?? []).map((x) => [x.id, x.lesson_file]),
      ),
      onOpenModule: (id: string) => void navigate(routes.lesson(id)),
    }),
    [contentId, moduleId, outline.data, navigate],
  );
  const coder = useMemo<CoderServices>(
    () => ({
      runtime,
      runtimeLabel,
      loadDataset: (name) => getDataset(contentId, moduleId, name),
      saveDraft: (activityId, code) => saveDraft(contentId, moduleId, activityId, code),
      saveProjectFile: (path, code) => saveProjectFile(contentId, path, code),
      loadTddHarness: (activityId) => getTddHarness(contentId, moduleId, activityId),
      packs: { list: getRuntimePacks, check: checkRuntimePack, install: installRuntimePack },
    }),
    [contentId, moduleId],
  );
  return { lessonFile, context, coder };
}

function LevelView({
  contentId,
  module: m,
  level,
  activities,
  onProgress,
}: {
  contentId: string;
  module: PathModule;
  level: LevelSummary;
  activities: ModuleActivities;
  onProgress: (progress: ActivityProgress) => void;
}) {
  const navigate = useNavigate();
  const moduleId = m.module_id;
  const card = useQuery<LevelCard, AppError>({
    queryKey: ["level-card", contentId, moduleId, level.activity_id],
    queryFn: () => getLevelCard(contentId, moduleId, level.activity_id),
    staleTime: Infinity,
  });
  const activity = activities.activities.find((a) => a.id === level.activity_id);
  const [started, setStarted] = useState(level.state === "done");
  const taskRef = useRef<HTMLElement>(null);
  // Pressing Start moves focus to the work, so keyboard and screen reader users land on it.
  // Only a change from not started to started does: never on opening the level.
  const wasStarted = useRef(started);
  useEffect(() => {
    if (started && !wasStarted.current) taskRef.current?.focus();
    wasStarted.current = started;
  }, [started]);

  const { lessonFile, context, coder } = useTaskContext(contentId, moduleId);

  if (level.state === "locked") {
    const current = m.levels.find((l) => l.state === "current");
    return (
      <StateView
        kind="empty"
        title={`Level ${String(level.number)} isn't open yet`}
        actions={
          current ? (
            <Link className="btn btn-primary" to={routes.level(moduleId, current.activity_id)}>
              Go to level {current.number}
            </Link>
          ) : (
            <Link className="btn btn-primary" to={routes.course}>
              Back to the course
            </Link>
          )
        }
      >
        <p>
          {m.unlocked ? "Levels open one at a time. Finish the one before it first." : lockText(m)}
        </p>
      </StateView>
    );
  }
  if (!activity) return <StateView kind="empty" title="This level's task is missing" />;

  const index = m.levels.findIndex((l) => l.activity_id === level.activity_id);
  const nextLevel = m.levels[index + 1];
  const passed = activity.progress.passed;
  const next = !passed
    ? undefined
    : nextLevel
      ? {
          label: "Next level",
          go: () => void navigate(routes.level(moduleId, nextLevel.activity_id)),
        }
      : m.checkpoint
        ? { label: "Go to the checkpoint", go: () => void navigate(routes.quiz(moduleId)) }
        : { label: "Back to the course", go: () => void navigate(routes.course) };
  const story = card.data?.story ?? null;
  const learn = card.data?.learn_markdown ?? null;
  // A course without levels shows its whole lesson as level 1: link to it instead.
  const wholeLesson = learn !== null && card.data?.learn_file === lessonFile;
  const showStory = story !== null && !started;

  return (
    <div className="level-page">
      <header className="level-head">
        <nav aria-label="Breadcrumb" className="breadcrumbs">
          <Link to={routes.course}>Course</Link>
          <span aria-hidden="true">/</span>
          <span>{m.title}</span>
        </nav>
        <div className="level-head-row">
          <h1 className="level-title">
            Level {level.number}: {levelName(level)}
          </h1>
          <div className="level-tools">
            {story && started && (
              <Button variant="ghost" onClick={() => setStarted(false)}>
                <BookIcon /> Story
              </Button>
            )}
            <Link className="btn btn-ghost" to={routes.lesson(moduleId)}>
              Read the lesson
            </Link>
          </div>
        </div>
        <LevelTrack module={m} activeId={level.activity_id} />
      </header>

      {card.isError && (
        <ErrorNote error={card.error} onRetry={() => void card.refetch()}>
          This level&apos;s introduction couldn&apos;t be shown. You can still do its tasks.
        </ErrorNote>
      )}
      {showStory ? (
        <StoryCard story={story} onStart={() => setStarted(true)} />
      ) : (
        <LessonContext.Provider value={context}>
          {learn !== null &&
            (wholeLesson ? (
              <section className="learn-card is-link" aria-labelledby="learn-title">
                <h2 id="learn-title">Read the lesson first</h2>
                <p>Then come back here for the task.</p>
                <Link className="btn btn-secondary" to={routes.lesson(moduleId)}>
                  <BookIcon /> Read the lesson
                </Link>
              </section>
            ) : (
              // The Learn file brings its own heading.
              <section className="learn-card" aria-label="Learn">
                <div className="lesson-body">
                  <LessonMarkdown markdown={learn} />
                </div>
              </section>
            ))}
          <section className="level-task" aria-label="Your task" ref={taskRef} tabIndex={-1}>
            {!passed &&
              activity.progress.attempts >= 2 &&
              activity.progress.awaiting_review === null &&
              activity.progress.best_score !== null && (
                <PracticeCoach
                  contentId={contentId}
                  moduleId={moduleId}
                  attempts={activity.progress.attempts}
                />
              )}
            <CoderServicesContext.Provider value={coder}>
              <ActivityHost
                contentId={contentId}
                moduleId={moduleId}
                activity={activity}
                registry={activityRegistry}
                onProgress={onProgress}
                onNext={next?.go}
                {...(next ? { nextLabel: next.label } : {})}
                afterResult={<SendStatus contentId={contentId} />}
              />
            </CoderServicesContext.Provider>
          </section>
        </LessonContext.Provider>
      )}
    </div>
  );
}
