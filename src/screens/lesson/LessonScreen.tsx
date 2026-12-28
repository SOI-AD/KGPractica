import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { describeError } from "../../app/errors";
import { routes } from "../../app/routes";
import type { AppError } from "../../ipc/bindings/AppError";
import type { Lesson } from "../../ipc/bindings/Lesson";
import { getLesson } from "../../ipc/commands";
import type { LessonContextValue } from "../../markdown/context";
import { Button } from "../../ui/components/Button";
import { StateView } from "../../ui/components/StateView";
import { ArrowLeftIcon, ArrowRightIcon, ClockIcon, PencilIcon } from "../../ui/icons";
import { lockText } from "../course/opening";
import { useCourseProgress } from "../progress/useCourseProgress";
import { duration } from "../progress/coursePercent";
import { LessonView } from "./LessonView";
import { useLessonReading, useSaveLessonReading } from "./useLessonReading";
import { useOutline } from "./useOutline";

/**
 * The page already shows the lesson title, so a first heading that repeats it is left out
 * (lessons are often written with one).
 */
export function withoutRepeatedTitle(markdown: string, title: string): string {
  const match = /^\s*#[ \t]+(.+?)[ \t]*#*[ \t]*(\r?\n|$)/.exec(markdown);
  if (!match) return markdown;
  const same = (match[1] ?? "").trim().toLowerCase() === title.trim().toLowerCase();
  return same ? markdown.slice(match[0].length) : markdown;
}

export function LessonScreen({ contentId }: { contentId: string }) {
  const { moduleId = "" } = useParams();
  const navigate = useNavigate();
  const outline = useOutline(contentId);
  const progress = useCourseProgress(contentId);
  const status = progress.data?.modules.find((m) => m.module_id === moduleId);
  const lesson = useQuery<Lesson, AppError>({
    queryKey: ["lesson", contentId, moduleId],
    queryFn: () => getLesson(contentId, moduleId),
    // Not before the schedule opens the module (ADR-0060); it loads by itself then.
    enabled: !progress.isPending && !status?.opens_at,
  });
  const reading = useLessonReading(contentId);
  const saveReading = useSaveLessonReading(contentId);

  const markdown = useMemo(
    () => (lesson.data ? withoutRepeatedTitle(lesson.data.markdown, lesson.data.title) : ""),
    [lesson.data],
  );

  const context = useMemo<LessonContextValue | null>(() => {
    if (!lesson.data) return null;
    const lessonFiles: Record<string, string> = Object.fromEntries(
      (outline.data?.modules ?? []).map((m) => [m.id, m.lesson_file]),
    );
    lessonFiles[lesson.data.module_id] = lesson.data.lesson_file;
    return {
      contentId,
      moduleId,
      lessonFiles,
      onOpenModule: (id: string) => void navigate(routes.lesson(id)),
    };
  }, [lesson.data, outline.data, contentId, moduleId, navigate]);

  if (status?.opens_at)
    return (
      <StateView
        kind="empty"
        title={`${status.title} isn’t open yet`}
        actions={
          <Link className="btn btn-primary" to={routes.course}>
            Back to the course
          </Link>
        }
      >
        <p>{lockText(status)}</p>
      </StateView>
    );

  // The saved place decides which section opens. If it cannot be read, the lesson still opens.
  if (lesson.isPending || reading.isPending)
    return <StateView kind="loading" title="Opening the lesson…" />;
  if (lesson.isError) {
    return (
      <StateView
        kind="error"
        title="This lesson could not be opened"
        actions={
          <>
            <Button onClick={() => void lesson.refetch()}>Try again</Button>
            <Link className="btn btn-ghost" to={routes.course}>
              Back to the course
            </Link>
          </>
        }
      >
        <p>{describeError(lesson.error)}</p>
      </StateView>
    );
  }

  const modules = outline.data?.modules ?? [];
  const moduleIndex = modules.findIndex((m) => m.id === moduleId);
  const previous = moduleIndex > 0 ? modules[moduleIndex - 1] : undefined;
  const next = moduleIndex >= 0 ? modules[moduleIndex + 1] : undefined;

  const current = modules[moduleIndex];
  const hasPractice = (current?.activity_count ?? 0) > 0 && status?.unlocked !== false;
  const header = (
    <>
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <Link to={routes.course}>Course</Link>
        <span aria-hidden="true"> / </span>
        <span>{lesson.data.title}</span>
      </nav>
      <h1 id="lesson-title">{lesson.data.title}</h1>
      {current && (
        <p className="lesson-meta muted">
          <ClockIcon /> {duration(current.estimated_minutes)}
          {current.activity_count > 0 && (
            <>
              {" · "}
              <PencilIcon /> {current.activity_count} practice{" "}
              {current.activity_count === 1 ? "activity" : "activities"}
            </>
          )}
        </p>
      )}
    </>
  );
  // Until the lesson is marked complete, marking it is the one main action; then practice is (F49).
  const end = (lessonDone: boolean) => (
    <>
      {hasPractice && (
        <section className="practice-cta" aria-label="Levels">
          <span className="practice-cta-icon">
            <PencilIcon />
          </span>
          <div>
            <h2 className="practice-cta-title">Ready to practise?</h2>
            <p className="muted">Each level is one short task, saved as you go.</p>
          </div>
          <Link
            className={`btn ${lessonDone ? "btn-primary" : "btn-secondary"}`}
            to={routes.level(moduleId)}
          >
            {status?.complete
              ? "Review levels"
              : status?.started
                ? "Continue practice"
                : "Start practice"}{" "}
            <ArrowRightIcon />
          </Link>
        </section>
      )}
      <nav className="lesson-pager" aria-label="Lessons">
        {previous ? (
          <Link
            className="pager-card"
            to={routes.lesson(previous.id)}
            aria-label={`Previous: ${previous.title}`}
          >
            <span className="pager-dir">
              <ArrowLeftIcon /> Previous
            </span>
            <span className="pager-title">{previous.title}</span>
          </Link>
        ) : (
          <span />
        )}
        {next && (
          <Link
            className="pager-card pager-next"
            to={routes.lesson(next.id)}
            aria-label={`Next: ${next.title}`}
          >
            <span className="pager-dir">
              Next <ArrowRightIcon />
            </span>
            <span className="pager-title">{next.title}</span>
          </Link>
        )}
      </nav>
    </>
  );
  if (!context) return null;
  return (
    <LessonView
      key={`${contentId}/${moduleId}`}
      markdown={markdown}
      title={lesson.data.title}
      reading={reading.data?.find((r) => r.module_id === moduleId)}
      context={context}
      header={header}
      end={end}
      saveError={saveReading.error}
      onChange={saveReading.mutate}
    />
  );
}
