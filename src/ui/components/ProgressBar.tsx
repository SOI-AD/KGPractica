/** How many cells a bar has when it has no count of its own: each one is 5%. */
const PERCENT_CELLS = 20;
/** Above this many items, one cell each would be too small to read; percent cells are used. */
const MAX_ITEM_CELLS = 40;

/**
 * Progress as a row of printed cells (ADR-0047: done is solid navy, the rest a keyline), with the
 * value always also written as text (never colour alone). With `steps`, there is one cell per
 * item (sections read, levels done); otherwise each cell is 5%.
 */
export function ProgressBar({
  percent,
  label,
  text,
  size = "md",
  steps,
}: {
  /** 0–100; rounded down for display. */
  percent: number;
  /** What is measured, for screen readers ("Course progress"). */
  label: string;
  /** Visible text; defaults to "N% complete". */
  text?: string;
  size?: "sm" | "md";
  /** A real count, drawn one cell per item when there are few enough. */
  steps?: { done: number; total: number };
}) {
  const value = Math.max(0, Math.min(100, Math.floor(percent)));
  const byItem = steps !== undefined && steps.total > 0 && steps.total <= MAX_ITEM_CELLS;
  const cells = byItem ? steps.total : PERCENT_CELLS;
  const filled = byItem
    ? Math.max(0, Math.min(steps.total, steps.done))
    : Math.floor(value / (100 / PERCENT_CELLS));
  return (
    <div className={`progress progress-${size}`}>
      <div
        className="progress-track"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
      >
        {Array.from({ length: cells }, (_, i) => (
          <i key={i} className={i < filled ? "is-done" : undefined} />
        ))}
      </div>
      <span className="progress-text">{text ?? `${String(value)}% complete`}</span>
    </div>
  );
}
