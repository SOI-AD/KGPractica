import type { PathModule } from "../../ipc/bindings/PathModule";

/**
 * The course's levels as a row of cells (ADR-0047): printed solid when done, red for the next
 * one, keyline for the rest. The visible count carries the meaning; the percentage (which also
 * counts checkpoints) is left to screen readers, so two measures never sit side by side (F42).
 */
export function LevelCells({ path, percent }: { path: PathModule[]; percent: number }) {
  const levels = path.flatMap((m) => m.levels);
  const done = levels.filter((l) => l.state === "done").length;
  return (
    <div
      className="level-cells"
      role="progressbar"
      aria-label="Course progress"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
    >
      <p className="level-cells-count">
        <span className="num-lg">
          {done} of {levels.length}
        </span>{" "}
        levels done
      </p>
      <span className="level-cells-row" aria-hidden="true">
        {levels.map((l) => (
          <i key={l.activity_id} className={`is-${l.state}`} />
        ))}
      </span>
    </div>
  );
}
