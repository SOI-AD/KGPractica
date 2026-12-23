import { useState } from "react";
import { Link } from "react-router";
import { routes } from "../../app/routes";
import type { PathModule } from "../../ipc/bindings/PathModule";
import { ArrowLeftIcon, ArrowRightIcon, CheckIcon } from "../../ui/icons";
import type { recommendation } from "./recommendation";

export function CourseMap({
  modules,
  next,
}: {
  modules: PathModule[];
  next: ReturnType<typeof recommendation>;
}) {
  const [selected, select] = useState<number | null>(null);
  const suggested = modules.findIndex((m) => m.module_id === next?.moduleId);
  const initial =
    suggested >= 0
      ? suggested
      : Math.max(
          0,
          modules.findIndex((m) => m.unlocked && !m.complete),
        );
  const index = Math.min(selected ?? initial, modules.length - 1);
  const item = modules[index];
  const action = next?.moduleId === item?.module_id ? next : null;
  if (!item) return null;
  const start = Math.max(0, Math.min(index - 2, modules.length - 5));
  return (
    <section className="atlas" aria-label="Interactive course map">
      <div className="atlas-info" aria-live="polite">
        <strong className="atlas-title">{item.title}</strong>
        <p className="atlas-meta">
          <span className={`atlas-state${action ? " is-next" : ""}`}>
            {item.complete
              ? "Complete"
              : !item.unlocked
                ? "Locked"
                : action
                  ? "Up next"
                  : "Available"}
          </span>{" "}
          Module {index + 1} of {modules.length} · {item.estimated_minutes} min
          {item.levels.length > 0 &&
            ` · ${item.levels.length} ${item.levels.length === 1 ? "level" : "levels"}`}
          {item.checkpoint ? " · Checkpoint" : ""}
        </p>
        {item.unlocked ? (
          <div className="atlas-actions">
            <Link className="btn btn-primary" to={action?.to ?? routes.lesson(item.module_id)}>
              {action?.label ?? (item.complete ? "Review lesson" : "Read lesson")}
              <ArrowRightIcon />
            </Link>
            {action && action.kind !== "lesson" && (
              <Link to={routes.lesson(item.module_id)}>Review lesson</Link>
            )}
          </div>
        ) : (
          <p>Finish {item.waiting_for.join(", ") || "earlier modules"} to unlock.</p>
        )}
      </div>
      <div className="atlas-board">
        <div className="terrain">
          {modules.slice(start, start + 5).map((m, i) => (
            <button
              type="button"
              aria-label={"Inspect " + m.title}
              key={m.module_id}
              aria-pressed={index === i + start}
              className={m.complete ? "is-done" : m.unlocked ? undefined : "is-locked"}
              onClick={() => select(i + start)}
            >
              <span className="tile" />
              <strong>{m.complete ? <CheckIcon /> : String(start + i + 1).padStart(2, "0")}</strong>
            </button>
          ))}
        </div>
        {modules.length > 1 && (
          <div className="atlas-tools">
            <button
              type="button"
              disabled={!index}
              onClick={() => select(index - 1)}
              aria-label="Previous module"
            >
              <ArrowLeftIcon />
            </button>
            {index !== initial && next ? (
              <button type="button" className="return-current" onClick={() => select(null)}>
                Back to current
              </button>
            ) : (
              <span>Explore modules</span>
            )}
            <button
              type="button"
              disabled={index === modules.length - 1}
              onClick={() => select(index + 1)}
              aria-label="Next module"
            >
              <ArrowRightIcon />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
