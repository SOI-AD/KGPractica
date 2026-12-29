/** When modules open by themselves (ADR-0060), in the learner's own time zone. */

interface Timed {
  opens_at: string | null;
  waiting_for: string[];
}

const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** "today at 9:00 AM", "tomorrow at 9:00 AM" or "Tue, Jan 5 at 9:00 AM". */
export function openingTime(iso: string, now = new Date()): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const days = Math.round((midnight(at) - midnight(now)) / 86_400_000);
  if (days === 0) return `today at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  const date = at.toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(at.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
  return `${date} at ${time}`;
}

/**
 * For a closed module: its time, or, when this computer's clock is already past it, what it waits
 * for. Only GitHub's clock opens a module (ADR-0061).
 */
export function opensWhen(iso: string, now = new Date()): string {
  return Date.parse(iso) <= now.getTime()
    ? "once KGPractica has checked the date online"
    : openingTime(iso, now);
}

/** Why a module is closed, and what opens it. */
export function lockText(m: Timed, now?: Date): string {
  const before = m.waiting_for.join(", ");
  if (m.opens_at)
    return `Opens ${opensWhen(m.opens_at, now)}${before ? `, if you have completed: ${before}` : ""}.`;
  return `Opens when you complete: ${before || "the earlier modules"}.`;
}
