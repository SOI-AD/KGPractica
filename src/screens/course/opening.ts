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

/** Why a module is closed, and what opens it. */
export function lockText(m: Timed, now?: Date): string {
  const before = m.waiting_for.join(", ");
  if (m.opens_at)
    return `Opens ${openingTime(m.opens_at, now)}${before ? `, if you have completed: ${before}` : ""}.`;
  return `Opens when you complete: ${before || "the earlier modules"}.`;
}

/**
 * How long to wait before asking again whether a module has opened; `false` when none is waiting
 * for its time. At most a minute, so a computer that was asleep catches up quickly.
 */
export function nextOpeningCheck(
  modules: Pick<Timed, "opens_at">[] | undefined,
  now = Date.now(),
): number | false {
  const times = (modules ?? []).flatMap((m) => (m.opens_at ? [Date.parse(m.opens_at)] : []));
  if (times.length === 0) return false;
  return Math.min(60_000, Math.max(1_000, Math.min(...times) - now + 500));
}
