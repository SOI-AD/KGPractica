import { useQueries, useQuery } from "@tanstack/react-query";
import { ErrorNote } from "../../ui/components/ErrorNote";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { describeError } from "../../app/errors";
import { routes } from "../../app/routes";
import type { AppError } from "../../ipc/bindings/AppError";
import type { InstalledCourse } from "../../ipc/bindings/InstalledCourse";
import type { ProjectView } from "../../ipc/bindings/ProjectView";
import { getProject } from "../../ipc/commands";
import { LessonMarkdown } from "../../markdown/LessonMarkdown";
import { CourseCover } from "../../ui/components/CourseCover";
import { ProgressBar } from "../../ui/components/ProgressBar";
import { StatusBadge } from "../../ui/components/StatusBadge";
import { StateView } from "../../ui/components/StateView";
import { useCourseProgress } from "../progress/useCourseProgress";
import { ArrowRightIcon, CheckIcon } from "../../ui/icons";

const projectKey = (contentId: string) => ["course-progress", contentId, "project"] as const;

/** Under ["course-progress"], so passing a step refreshes it. */
export function useProject(contentId: string) {
  return useQuery<ProjectView | null, AppError>({
    queryKey: projectKey(contentId),
    queryFn: () => getProject(contentId),
  });
}

function finished(p: ProjectView): boolean {
  return p.steps.length > 0 && p.steps_passed === p.steps.length;
}

/** The explanation a project opens with, written from the course's own description. */
function aboutMarkdown(p: ProjectView, courseTitle: string): string {
  const parts = [
    `## ${p.title}`,
    p.summary,
    `Built step by step in **${courseTitle}**, ${String(p.steps.length)} ${
      p.steps.length === 1 ? "step" : "steps"
    }. The file \`${p.entry}\` is the one that runs.`,
  ];
  if (p.result) parts.push("### What it does when it's finished", p.result);
  return parts.join("\n\n");
}

/**
 * Projects (ADR-0022): a showcase of the projects the learner finished, one card each, across
 * all their courses, and the ones still in progress. A card opens the project's files.
 */
export function ProjectsScreen({ courses }: { courses: InstalledCourse[] }) {
  const results = useQueries({
    queries: courses.map((c) => ({
      queryKey: projectKey(c.content_id),
      queryFn: () => getProject(c.content_id),
    })),
  });
  if (results.some((r) => r.isPending))
    return <StateView kind="loading" title="Loading your projects…" />;
  const failed = results.find((r) => r.isError);
  const projects = courses
    .map((course, i) => ({ course, project: results[i]?.data ?? null }))
    .filter((x): x is { course: InstalledCourse; project: ProjectView } => x.project !== null);
  const done = projects.filter((x) => finished(x.project));
  const going = projects.filter((x) => !finished(x.project));

  return (
    <>
      <header className="page-header">
        <h1>Projects</h1>
        <p className="muted">
          Every course builds one real program, a step at a time. Finished ones are shown here.
        </p>
      </header>
      {failed?.error && (
        <ErrorNote error={failed.error}>
          One of your projects couldn&apos;t be shown. The others are below.
        </ErrorNote>
      )}
      {projects.length === 0 ? (
        <StateView kind="empty" title="Your courses have no projects yet">
          <p>
            Keep going with <Link to={routes.course}>your course</Link>.
          </p>
        </StateView>
      ) : (
        <>
          <section aria-labelledby="done-title">
            <h2 id="done-title" className="section-title">
              Finished
            </h2>
            {done.length === 0 ? (
              <p className="muted">
                Finish a project and it appears here as a card, with your files.
              </p>
            ) : (
              <ul className="project-showcase">
                {done.map(({ course, project: p }) => (
                  <li key={course.content_id} className="project-card">
                    <CourseCover id={p.id} title={p.title} className="project-card-cover" />
                    <div className="project-card-body">
                      <p className="project-card-state">
                        <CheckIcon /> Finished
                      </p>
                      <h3>
                        <Link
                          className="card-link"
                          to={routes.projectOf(course.content_id)}
                          aria-label={`${p.title}, from ${course.title}`}
                        >
                          {p.title}
                        </Link>
                      </h3>
                      <p className="muted project-card-course">{course.title}</p>
                      <p className="project-card-summary">{p.summary}</p>
                      <p className="muted project-card-meta">
                        {p.files.length} {p.files.length === 1 ? "file" : "files"} ·{" "}
                        {p.language === "c" ? "C" : "Python"}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {going.length > 0 && (
            <section aria-labelledby="going-title">
              <h2 id="going-title" className="section-title">
                In progress
              </h2>
              <ul className="project-progress-list">
                {going.map(({ course, project: p }) => (
                  <li key={course.content_id} className="card project-progress">
                    <div>
                      <h3>
                        <Link to={routes.projectOf(course.content_id)}>{p.title}</Link>
                      </h3>
                      <p className="muted">{course.title}</p>
                    </div>
                    <ProgressBar
                      percent={p.steps.length === 0 ? 0 : (100 * p.steps_passed) / p.steps.length}
                      label={`${p.title} steps done`}
                      text={
                        p.steps_passed === 0
                          ? "Not started"
                          : `${String(p.steps_passed)} of ${String(p.steps.length)} steps done`
                      }
                      size="sm"
                    />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </>
  );
}

const ABOUT = "About this project";

/** One project: what it is, its files (with an explanation first), and its steps. */
export function ProjectScreen({
  courses,
  activeId,
}: {
  courses: InstalledCourse[];
  activeId: string;
}) {
  const { contentId = activeId } = useParams();
  const progress = useCourseProgress(contentId);
  const course = courses.find((c) => c.content_id === contentId);
  const project = useProject(contentId);
  const [open, setOpen] = useState<string>(ABOUT);
  if (project.isPending) return <StateView kind="loading" title="Loading the project…" />;
  if (project.isError) {
    return (
      <StateView kind="error" title="This project could not be loaded">
        <p>{describeError(project.error)}</p>
      </StateView>
    );
  }
  const p = project.data;
  if (!p || !course) {
    return (
      <StateView kind="empty" title="This course has no project">
        <p>
          See <Link to={routes.project}>all your projects</Link>.
        </p>
      </StateView>
    );
  }
  const total = p.steps.length;
  const isActive = contentId === activeId;
  const next = p.steps.find((s) => !s.passed);
  const projectLesson =
    next && progress.data?.modules.find((m) => m.module_id === next.module_id)?.started === false;
  const file = p.files.find((f) => f.path === open);
  const first = p.steps[0];

  return (
    <>
      <nav aria-label="Breadcrumb" className="breadcrumbs">
        <Link to={routes.project}>Projects</Link>
        <span aria-hidden="true">/</span>
        <span>{p.title}</span>
      </nav>
      <header className="page-header project-head">
        <div>
          <h1>{p.title}</h1>
          <p className="muted">{course.title}</p>
        </div>
        {finished(p) ? (
          <StatusBadge tone="success">Finished</StatusBadge>
        ) : (
          <StatusBadge tone="info">
            {`${String(p.steps_passed)} of ${String(total)} steps done`}
          </StatusBadge>
        )}
      </header>
      {!finished(p) && (
        <ProgressBar
          label="Project steps done"
          percent={total === 0 ? 0 : (100 * p.steps_passed) / total}
          text={`${String(p.steps_passed)} of ${String(total)} steps done`}
        />
      )}
      {p.steps_passed === 0 && !p.files.some((f) => f.edited) && first && (
        <p className="notice project-not-started" role="note">
          You haven&apos;t started this project yet. Its first step is in{" "}
          <strong>{first.module_title}</strong>: “{first.title}”. Your own code will show here as
          you work on it.
        </p>
      )}
      {!finished(p) && next && isActive && next.unlocked && (
        <p className="btn-row">
          <Link
            className="btn btn-primary"
            to={
              projectLesson
                ? routes.lesson(next.module_id)
                : routes.level(next.module_id, next.activity_id)
            }
          >
            {projectLesson
              ? "Read the project lesson"
              : next.step === 1
                ? "Start step 1"
                : `Continue with step ${String(next.step)}`}
            <ArrowRightIcon />
          </Link>
        </p>
      )}

      <section className="project-browser" aria-label="Project files">
        <nav className="project-file-list" aria-label="Files">
          <ul>
            {[ABOUT, ...p.files.map((f) => f.path)].map((name) => (
              <li key={name}>
                <button
                  type="button"
                  className={name === ABOUT ? "file-button is-about" : "file-button"}
                  aria-current={name === open ? "true" : undefined}
                  onClick={() => setOpen(name)}
                >
                  {name}
                  {name === p.entry && <span className="muted"> (runs)</span>}
                  {p.files.find((f) => f.path === name && !f.edited) && (
                    <span className="file-tag">starter</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <div className="project-file-view">
          {open === ABOUT || !file ? (
            <div className="lesson-body">
              <LessonMarkdown markdown={aboutMarkdown(p, course.title)} />
            </div>
          ) : (
            <>
              <p className={`file-origin${file.edited ? " is-yours" : ""}`}>
                {file.edited
                  ? "Your code, as you last saved it."
                  : `Starter code from the course. Your own code replaces it when you work on ${
                      next ? `step ${String(next.step)}` : "the project"
                    }.`}
              </p>
              {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- long code scrolls; focusable for keyboard users (WCAG 2.1.1) */}
              <pre className="project-code" tabIndex={0} aria-label={`Contents of ${file.path}`}>
                <code>{file.content}</code>
              </pre>
            </>
          )}
        </div>
      </section>

      <section aria-labelledby="steps-title">
        <h2 id="steps-title" className="section-title">
          Steps
        </h2>
        <ol className="project-steps">
          {p.steps.map((s) => (
            <li key={s.activity_id} className="project-step-row">
              <span className="project-step-title">
                {s.step}. {s.title}
              </span>
              <span className="muted">{s.module_title}</span>
              {s.passed ? (
                <StatusBadge tone="success">Done</StatusBadge>
              ) : !s.unlocked ? (
                <StatusBadge tone="neutral">Locked</StatusBadge>
              ) : (
                <StatusBadge tone="neutral">Not done</StatusBadge>
              )}
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
