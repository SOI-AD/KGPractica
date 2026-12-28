import { useState } from "react";
import { ErrorNote } from "../../ui/components/ErrorNote";
import { Link } from "react-router";
import { describeError } from "../../app/errors";
import { routes } from "../../app/routes";
import type { InstalledCourse } from "../../ipc/bindings/InstalledCourse";
import type { LessonReading } from "../../ipc/bindings/LessonReading";
import type { ModuleProgress } from "../../ipc/bindings/ModuleProgress";
import type { ModuleSummary } from "../../ipc/bindings/ModuleSummary";
import { lockText } from "./opening";
import { recommendation } from "./recommendation";
import type { PathModule } from "../../ipc/bindings/PathModule";
import { Button } from "../../ui/components/Button";
import { ProgressBar } from "../../ui/components/ProgressBar";
import { StateView } from "../../ui/components/StateView";
import { StatusBadge } from "../../ui/components/StatusBadge";
import {
  ArrowRightIcon,
  BookIcon,
  CheckIcon,
  ChevronDownIcon,
  ClockIcon,
  LayersIcon,
  LockIcon,
  SignalIcon,
} from "../../ui/icons";
import { readingText, useLessonReading } from "../lesson/useLessonReading";
import { useOutline } from "../lesson/useOutline";
import { coursePercent, duration } from "../progress/coursePercent";
import { useCourseOutcome } from "../progress/SkillsScreen";
import { useCourseProgress } from "../progress/useCourseProgress";
import { useProject } from "../project/ProjectScreen";
import { ContentUpdates, type UpdateServices } from "../shell/ContentUpdates";
import { CONTENT_UPDATE_SERVICES } from "../shell/contentUpdateServices";
import { LevelTrack, useCoursePath } from "../level/LevelScreen";
import { LevelCells } from "../progress/LevelCells";
import { CurrentModule, currentModuleIndex } from "./CourseMap";
import { VerificationBadge, VerificationNotice } from "./Verification";

/** A module's state in words, never colour alone (DESIGN §2). */
function ModuleState({ p }: { p: ModuleProgress }) {
  if (p.mastered) return <StatusBadge tone="success">Mastered</StatusBadge>;
  if (p.complete) return <StatusBadge tone="success">Complete</StatusBadge>;
  if (!p.unlocked) return <StatusBadge tone="neutral">Locked</StatusBadge>;
  if (p.started) return <StatusBadge tone="info">In progress</StatusBadge>;
  return <StatusBadge tone="info">Ready to start</StatusBadge>;
}

function StageNote({ m, p }: { m: PathModule; p: ModuleProgress | undefined }) {
  if (m.placed_out && !m.complete)
    return (
      <p className="placed-note">
        <CheckIcon /> Opened by your placement test. Take the checkpoint to complete it.
      </p>
    );
  if (
    p &&
    !p.complete &&
    m.checkpoint?.state === "open" &&
    m.levels.every((l) => l.state === "done")
  )
    return (
      <p className="placed-note">
        <CheckIcon /> Every level done. The checkpoint is next.
      </p>
    );
  return null;
}

/** One module as a stage of the path (ADR-0025): its levels in a row, then the checkpoint. */
function Stage({
  module: m,
  summary,
  progress: p,
  reading,
  index,
  unit,
  titles,
  current = false,
}: {
  titles: Map<string, string>;
  /** Shown in full at the top of the page, so the path keeps only its heading row. */
  current?: boolean;
  module: PathModule;
  summary: ModuleSummary | undefined;
  progress: ModuleProgress | undefined;
  reading: LessonReading | undefined;
  index: number;
  unit: "Module" | "Milestone";
}) {
  const done = m.levels.filter((l) => l.state === "done").length;
  // Finished and locked modules fold to one line; the module in progress stays open (DESIGN §11).
  const fresh = m.unlocked && !m.complete && !p?.started && !m.placed_out && done === 0;
  const folded = m.complete || !m.unlocked;
  const read = readingText(reading);
  const head = (
    <>
      <span className={`module-number${m.complete ? " is-done" : ""}`} aria-hidden="true">
        {m.complete ? <CheckIcon /> : index + 1}
      </span>
      <div className="module-card-title">
        <h3>
          <span className="visually-hidden">
            {unit} {index + 1}:{" "}
          </span>
          {m.title}
        </h3>
        <p className="module-meta muted">
          <ClockIcon /> {duration(m.estimated_minutes)}
          <span aria-hidden="true">·</span>
          {fresh && m.levels.length > 0
            ? m.levels.length + " practice " + (m.levels.length === 1 ? "level" : "levels")
            : m.levels.length > 0
              ? `${String(done)} of ${String(m.levels.length)} ${m.levels.length === 1 ? "level" : "levels"} done`
              : "Lesson only"}
        </p>
        {!m.unlocked && (
          <p className="lock-note">
            <LockIcon /> {lockText(m)}
          </p>
        )}
      </div>
      <div className="module-card-state">{p && <ModuleState p={p} />}</div>
    </>
  );
  const body = (
    <>
      {m.description && <p className="module-description">{m.description}</p>}
      <StageNote m={m} p={p} />
      {summary && summary.prerequisites.length > 0 && m.unlocked && (
        <p className="muted module-prereq">
          Builds on: {summary.prerequisites.map((id) => titles.get(id) ?? id).join(", ")}
        </p>
      )}
      <p className="stage-links">
        {!m.opens_at && (
          <Link className={fresh ? "lesson-first" : undefined} to={routes.lesson(m.module_id)}>
            <BookIcon /> Read the lesson
            <span className="visually-hidden">: {m.title}</span>
          </Link>
        )}
        {read && (
          <span className={`lesson-read${reading?.completed ? " is-done" : ""}`}>
            {reading?.completed && <CheckIcon />} {read}
          </span>
        )}
      </p>
      {(m.levels.length > 0 || m.checkpoint) && (
        <>
          <p className="practice-label">
            {m.levels.length ? "Practice" : "Checkpoint"}
            {m.levels.length > 0 && m.checkpoint ? " & checkpoint" : ""}
          </p>
          <LevelTrack module={m} variant="sheet" />
        </>
      )}
      {summary && summary.learning_objectives.length > 0 && (
        <details className="objectives">
          <summary>What you will learn</summary>
          <ul>
            {summary.learning_objectives.map((o) => (
              <li key={o}>
                <CheckIcon /> {o}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
  if (current)
    return (
      <li className="stage is-current">
        <div className="stage-head">{head}</div>
        <p className="stage-here">
          You are here. <a href="#up-next-title">See its lesson and levels</a>
        </p>
      </li>
    );
  return (
    <li
      className={`stage${fresh ? " is-new" : ""}${m.unlocked ? "" : " is-locked"}${folded ? " is-folded" : ""}`}
    >
      {folded ? (
        <details>
          <summary className="stage-head">
            {head}
            <ChevronDownIcon />
          </summary>
          {body}
        </details>
      ) : (
        <>
          <div className="stage-head">{head}</div>
          {body}
        </>
      )}
    </li>
  );
}

/** Offered before the course starts (ADR-0026); never required. */
function PlacementOffer({ count }: { count: number }) {
  return (
    <section className="card placement-offer" aria-labelledby="placement-offer-title">
      <div>
        <h2 id="placement-offer-title">Already know some of this?</h2>
        <p className="muted">
          Answer {count} questions to find your starting point, or begin with the first lesson.
        </p>
      </div>
      <Link className="btn btn-secondary" to={routes.placement}>
        Take the placement test
      </Link>
    </section>
  );
}

/** Keep the next lesson or activity above the curriculum and optional course details. */
export function CourseScreen({
  course,
  updates = CONTENT_UPDATE_SERVICES,
}: {
  course: InstalledCourse;
  /** Course updates (Settings has the same panel); tests substitute fakes. */
  updates?: UpdateServices;
}) {
  // Checking contacts GitHub, so it starts only when the learner asks (AGENTS.md invariant 4).
  const [checking, setChecking] = useState(false);
  const outline = useOutline(course.content_id);
  const progress = useCourseProgress(course.content_id);
  const reading = useLessonReading(course.content_id);
  const goal = useCourseOutcome(course.content_id);
  const project = useProject(course.content_id);
  const path = useCoursePath(course.content_id);
  // A project course (ADR-0022) leads with what the learner is building.
  const building = project.data?.is_course ? project.data : null;
  const nextStep = building?.steps.find((s) => !s.passed);
  if (outline.isPending) return <StateView kind="loading" title="Loading the course…" />;
  if (outline.isError) {
    return (
      <StateView
        kind="error"
        title="The course could not be loaded"
        actions={<Button onClick={() => void outline.refetch()}>Try again</Button>}
      >
        <p>{describeError(outline.error)}</p>
      </StateView>
    );
  }
  const { modules } = outline.data;
  if (modules.length === 0) {
    return <StateView kind="empty" title="This course has no modules yet" />;
  }
  const titles = new Map(modules.map((m) => [m.id, m.title]));
  const byId = new Map((progress.data?.modules ?? []).map((p) => [p.module_id, p]));
  const minutes = modules.reduce((sum, m) => sum + m.estimated_minutes, 0);
  const levels = [...new Set(modules.map((m) => m.difficulty))];
  const resume = progress.data ? recommendation(progress.data, reading.data) : null;

  const projectLesson = nextStep && byId.get(nextStep.module_id)?.started === false;
  const currentIndex = path.data ? currentModuleIndex(path.data.modules, resume) : -1;
  return (
    <div className="course-page course-overview">
      <section className="course-banner" aria-labelledby="course-title">
        <div className="course-banner-inner">
          <div className="course-heading">
            <nav aria-label="Breadcrumb" className="breadcrumbs">
              <Link to={routes.home}>Home</Link>
              <span aria-hidden="true">/</span>
              <span aria-current="page">Course</span>
            </nav>
            <h1 id="course-title">{course.title}</h1>
            {outline.data.description && (
              <p className="course-description">{outline.data.description}</p>
            )}
            <ul className="course-facts">
              <li>
                <LayersIcon /> {modules.length} {modules.length === 1 ? "module" : "modules"}
              </li>
              <li>
                <ClockIcon /> {duration(minutes)}
              </li>
              {levels.length === 1 && levels[0] && (
                <li>
                  <SignalIcon /> {levels[0].charAt(0).toUpperCase() + levels[0].slice(1)}
                </li>
              )}
            </ul>
          </div>
          {progress.data && (
            <div className="banner-progress">
              {path.data && path.data.modules.some((m) => m.levels.length > 0) ? (
                <LevelCells
                  path={path.data.modules}
                  percent={Math.floor(coursePercent(progress.data))}
                />
              ) : (
                <ProgressBar percent={coursePercent(progress.data)} label="Course progress" />
              )}
              <span>
                {progress.data.completed_modules} of {modules.length}{" "}
                {modules.length === 1 ? "module" : "modules"} finished
              </span>
            </div>
          )}
        </div>
      </section>

      <div className="page">
        {!!path.data?.modules.length && (
          <CurrentModule
            modules={path.data.modules}
            next={resume}
            reading={reading.data?.find(
              (r) => r.module_id === path.data?.modules[currentIndex]?.module_id,
            )}
          />
        )}
        {!path.data?.modules.length && resume && (
          <Link className="btn btn-primary" to={resume.to}>
            {resume.label}
          </Link>
        )}
        {progress.isError && (
          <ErrorNote error={progress.error} onRetry={() => void progress.refetch()}>
            Your progress couldn&apos;t be shown.
          </ErrorNote>
        )}
        <div className="course-columns">
          <div className="curriculum">
            {path.data?.placement.placed_module_title && (
              <p className="muted placement-note">
                Your placement test started you at {path.data.placement.placed_module_title}.
              </p>
            )}
            <h2 className="section-title">{building ? "Milestones" : "Your path"}</h2>
            <p className="muted path-intro">
              Read the lesson, practise the levels, then take the checkpoint.{" "}
              <Link to={routes.help}>How it works</Link>
            </p>
            {path.isPending && <p role="status">Loading your path…</p>}
            {path.isError && (
              <ErrorNote error={path.error} onRetry={() => void path.refetch()}>
                Your path couldn&apos;t be shown.
              </ErrorNote>
            )}
            {path.data && (
              <ol className="module-list path-list">
                {path.data.modules.map((m, i) => (
                  <Stage
                    key={m.module_id}
                    module={m}
                    summary={modules.find((x) => x.id === m.module_id)}
                    progress={byId.get(m.module_id)}
                    reading={reading.data?.find((r) => r.module_id === m.module_id)}
                    index={i}
                    titles={titles}
                    unit={building ? "Milestone" : "Module"}
                    current={i === currentIndex}
                  />
                ))}
              </ol>
            )}
          </div>
          <aside className="course-details" aria-label="Course details">
            {building && (
              <section className="card goal-card" aria-labelledby="building-title">
                <h2 className="goal-heading" id="building-title">
                  {building.title}
                </h2>
                <p className="goal-lead">You are building this, one step at a time.</p>
                <p>{building.summary}</p>
                <ProgressBar
                  label="Project steps done"
                  percent={
                    building.steps.length === 0
                      ? 0
                      : (100 * building.steps_passed) / building.steps.length
                  }
                  text={`${String(building.steps_passed)} of ${String(building.steps.length)} steps done`}
                />
                <p className="btn-row">
                  {nextStep?.unlocked && (
                    <Link
                      className="btn btn-secondary"
                      to={
                        projectLesson
                          ? routes.lesson(nextStep.module_id)
                          : routes.level(nextStep.module_id, nextStep.activity_id)
                      }
                    >
                      {projectLesson
                        ? "Read the project lesson"
                        : nextStep.step === 1
                          ? "Start step 1"
                          : `Continue with step ${String(nextStep.step)}`}
                      <ArrowRightIcon />
                    </Link>
                  )}
                  <Link to={routes.projectOf(course.content_id)}>See all steps and your files</Link>
                </p>
              </section>
            )}
            {goal.data?.outcome && goal.data.skills.length > 0 && (
              <section className="card goal-card" aria-labelledby="goal-title">
                <p className="goal-lead" id="goal-title">
                  By the end, you will be able to
                </p>
                <p className="goal-text">{goal.data.outcome}</p>
                <p className="muted">
                  {goal.data.skills_can_do} of {goal.data.skills.length} skills you can do so far.{" "}
                  <Link to={routes.skills}>See my skills</Link>
                </p>
              </section>
            )}
            {path.data?.placement.offered && (
              <PlacementOffer count={path.data.placement.question_count} />
            )}

            <VerificationNotice course={course} />
            <section className="card course-release">
              <div className="course-version">
                <span className="course-version-label">
                  Version {course.content_version} <VerificationBadge course={course} />
                </span>
                <button
                  type="button"
                  className="link-button"
                  aria-expanded={checking}
                  aria-controls="course-updates"
                  onClick={() => setChecking((v) => !v)}
                >
                  Check for updates
                </button>
              </div>

              <div id="course-updates">
                {checking && (
                  <div className="course-updates">
                    <ContentUpdates course={course} services={updates} autoCheck />
                    <Button variant="ghost" onClick={() => setChecking(false)}>
                      Close
                    </Button>
                  </div>
                )}
              </div>
            </section>
          </aside>
        </div>
      </div>
    </div>
  );
}
