import { useState } from "react";
import type { ReactNode } from "react";
import { NavLink, useLocation, useParams } from "react-router";
import { routes } from "../../app/routes";
import type { InstalledCourse } from "../../ipc/bindings/InstalledCourse";
import type { ModuleProgress } from "../../ipc/bindings/ModuleProgress";
import type { PathModule } from "../../ipc/bindings/PathModule";
import { ProgressBar } from "../../ui/components/ProgressBar";
import {
  BookIcon,
  CellDoneIcon,
  CheckIcon,
  ChevronDownIcon,
  CellIcon,
  CloseIcon,
  LockIcon,
  MenuIcon,
  PencilIcon,
  QuizIcon,
} from "../../ui/icons";
import { lockText } from "../course/opening";
import { coursePercent } from "../progress/coursePercent";
import { useCoursePath } from "../level/LevelScreen";
import { useCourseProgress } from "../progress/useCourseProgress";
import { useLessonReading } from "./useLessonReading";
import { useOutline } from "./useOutline";

function Status({ done, locked }: { done: boolean; locked: boolean }) {
  if (locked)
    return (
      <span className="side-status muted">
        <LockIcon />
        <span className="visually-hidden">, locked</span>
      </span>
    );
  if (done)
    return (
      <span className="side-status is-done">
        <CellDoneIcon />
        <span className="visually-hidden">, done</span>
      </span>
    );
  return (
    <span className="side-status muted">
      <CellIcon />
    </span>
  );
}

function practiceDone(p: ModuleProgress | undefined): boolean {
  return !!p && p.required_total > 0 && p.required_passed >= p.required_total;
}

function checkpointDone(p: ModuleProgress | undefined): boolean {
  return (
    !!p &&
    p.best_assessment_percent !== null &&
    p.best_assessment_percent >= p.minimum_assessment_percent
  );
}

/**
 * The learning view (DESIGN §4): the course contents on the left, the lesson, practice or
 * checkpoint in the middle. Below 1200 px the contents fold into a button.
 */
/** Levels done of all levels, the measure Home and the course page show (F42). */
function levelSteps(modules: PathModule[] | undefined) {
  if (!modules) return {};
  const levels = modules.flatMap((m) => m.levels);
  const done = levels.filter((l) => l.state === "done").length;
  return {
    steps: { done, total: levels.length },
    text: `${String(done)} of ${String(levels.length)} levels done`,
  };
}

export function CourseLayout({
  course,
  children,
}: {
  course: InstalledCourse;
  children: ReactNode;
}) {
  const { moduleId = "" } = useParams();
  const location = useLocation();
  const outline = useOutline(course.content_id);
  const progress = useCourseProgress(course.content_id);
  // Which checkpoints are open: only after every level of the module is done (ADR-0025).
  const path = useCoursePath(course.content_id);
  const reading = useLessonReading(course.content_id);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [drawer, setDrawer] = useState(false);
  const byId = new Map((progress.data?.modules ?? []).map((p) => [p.module_id, p]));
  const modules = outline.data?.modules ?? [];

  const contents = (
    <nav className="side-nav" aria-label="Course contents">
      <div className="side-head">
        <NavLink to={routes.course} className="side-course" end>
          {course.title}
        </NavLink>
        {progress.data && (
          <ProgressBar
            percent={coursePercent(progress.data)}
            label="Course progress"
            size="sm"
            {...levelSteps(path.data?.modules)}
          />
        )}
      </div>
      <ol className="side-modules">
        {modules.map((m, i) => {
          const p = byId.get(m.id);
          const locked = p?.unlocked === false;
          const checkpointLocked =
            locked ||
            path.data?.modules.find((pm) => pm.module_id === m.id)?.checkpoint?.state === "locked";
          const expanded = open[m.id] ?? m.id === moduleId;
          const listId = `side-${m.id}`;
          return (
            <li key={m.id} className={m.id === moduleId ? "is-current" : undefined}>
              <button
                type="button"
                className="side-module"
                aria-expanded={expanded}
                aria-controls={listId}
                onClick={() => setOpen((o) => ({ ...o, [m.id]: !expanded }))}
              >
                <span className={`side-number${p?.complete ? " is-done" : ""}`}>
                  {p?.complete ? <CheckIcon /> : i + 1}
                </span>
                <span className="side-module-title">{m.title}</span>
                <ChevronDownIcon />
              </button>
              {expanded && (
                <ul id={listId} className="side-items">
                  <li>
                    {p?.opens_at ? (
                      <span className="side-locked" title={lockText(p)}>
                        <BookIcon />
                        <span>Lesson</span>
                        <Status done={false} locked />
                      </span>
                    ) : (
                      <NavLink to={routes.lesson(m.id)} end onClick={() => setDrawer(false)}>
                        <BookIcon />
                        <span>Lesson</span>
                        <Status
                          done={
                            p?.complete ||
                            reading.data?.some((r) => r.module_id === m.id && r.completed) ||
                            false
                          }
                          locked={false}
                        />
                      </NavLink>
                    )}
                  </li>
                  {m.activity_count > 0 &&
                    (locked ? (
                      <li>
                        <span className="side-locked">
                          <PencilIcon />
                          <span>Levels</span>
                          <Status done={false} locked />
                        </span>
                      </li>
                    ) : (
                      <li>
                        <NavLink to={routes.level(m.id)} onClick={() => setDrawer(false)}>
                          <PencilIcon />
                          <span>
                            Levels
                            {p && (
                              <span className="side-detail">
                                {" "}
                                {p.activities_passed}/{p.activities_total}
                              </span>
                            )}
                          </span>
                          <Status done={practiceDone(p)} locked={false} />
                        </NavLink>
                      </li>
                    ))}
                  {p?.has_assessment &&
                    (checkpointLocked ? (
                      <li>
                        <span className="side-locked" title="Opens after the last level">
                          <QuizIcon />
                          <span>Checkpoint</span>
                          <Status done={false} locked />
                        </span>
                      </li>
                    ) : (
                      <li>
                        <NavLink to={routes.quiz(m.id)} onClick={() => setDrawer(false)}>
                          <QuizIcon />
                          <span>Checkpoint</span>
                          <Status done={checkpointDone(p)} locked={false} />
                        </NavLink>
                      </li>
                    ))}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );

  return (
    <div className={`learn-layout${drawer ? " drawer-open" : ""}`} data-path={location.pathname}>
      <aside className="learn-side">{contents}</aside>
      <div className="learn-main">
        <button
          type="button"
          className="btn btn-secondary btn-sm side-toggle"
          aria-expanded={drawer}
          onClick={() => setDrawer((d) => !d)}
        >
          {drawer ? <CloseIcon /> : <MenuIcon />}
          Course contents
        </button>
        {children}
      </div>
    </div>
  );
}
