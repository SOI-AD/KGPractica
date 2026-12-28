import { Link } from "react-router";
import { routes } from "../../app/routes";
import type { LessonReading } from "../../ipc/bindings/LessonReading";
import type { PathModule } from "../../ipc/bindings/PathModule";
import { ArrowRightIcon, BookIcon, CheckIcon } from "../../ui/icons";
import { LevelTrack } from "../level/LevelScreen";
import { readingText } from "../lesson/useLessonReading";
import { lockText } from "./opening";
import type { recommendation } from "./recommendation";

/** The module the learner works on now: the one the recommendation points at, else the first
 * open module that is not complete, else the first. */
export function currentModuleIndex(
  modules: PathModule[],
  next: ReturnType<typeof recommendation>,
): number {
  const suggested = modules.findIndex((m) => m.module_id === next?.moduleId);
  if (suggested >= 0) return suggested;
  const open = modules.findIndex((m) => m.unlocked && !m.complete);
  if (open >= 0) return open;
  // Everything open is finished: the module that the schedule opens next (ADR-0060).
  return Math.max(
    0,
    modules.findIndex((m) => m.opens_at && !m.complete),
  );
}

/**
 * The top of the course page (ADR-0047): the current module as one printed label, with its
 * lesson, its level sheet (the red-framed label is the next level) and one primary action.
 * The path below lists every module once; this module is not repeated there.
 */
export function CurrentModule({
  modules,
  next,
  reading,
}: {
  modules: PathModule[];
  next: ReturnType<typeof recommendation>;
  reading: LessonReading | undefined;
}) {
  const index = currentModuleIndex(modules, next);
  const item = modules[index];
  if (!item) return null;
  const action = next?.moduleId === item.module_id ? next : null;
  const read = readingText(reading);
  const state = item.complete
    ? "Complete"
    : !item.unlocked
      ? "Locked"
      : action
        ? "In progress"
        : "Open";
  return (
    <section className="up-next" aria-labelledby="up-next-title">
      <div className="up-next-inner">
        <div className="up-next-head">
          <h2 id="up-next-title">{item.title}</h2>
          <p className="up-next-meta">
            <span className={`up-next-state${action ? " is-next" : ""}`}>{state}</span> Module{" "}
            {index + 1} of {modules.length} · {item.estimated_minutes} min
            {item.levels.length > 0 &&
              ` · ${String(item.levels.length)} ${item.levels.length === 1 ? "level" : "levels"}`}
            {item.checkpoint ? " · Checkpoint" : ""}
          </p>
          {item.unlocked && (
            <p className="up-next-lesson">
              <Link to={routes.lesson(item.module_id)}>
                <BookIcon /> Read the lesson
                <span className="visually-hidden">: {item.title}</span>
              </Link>
              {read && (
                <span className={`lesson-read${reading?.completed ? " is-done" : ""}`}>
                  {reading?.completed && <CheckIcon />} {read}
                </span>
              )}
            </p>
          )}
        </div>
        {item.unlocked ? (
          <div className="up-next-action">
            <Link className="btn btn-primary" to={action?.to ?? routes.lesson(item.module_id)}>
              {action?.label ?? (item.complete ? "Review lesson" : "Read lesson")}
              <ArrowRightIcon />
            </Link>
          </div>
        ) : (
          <p className="up-next-lock">
            {item.opens_at
              ? lockText(item)
              : `Finish ${item.waiting_for.join(", ") || "earlier modules"} to unlock.`}
          </p>
        )}
        {(item.levels.length > 0 || item.checkpoint) && (
          <div className="up-next-sheet">
            <LevelTrack module={item} variant="sheet" />
          </div>
        )}
      </div>
    </section>
  );
}
