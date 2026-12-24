import { describeError } from "../../app/errors";
import { StateView } from "../../ui/components/StateView";
import { LockIcon, TrophyIcon } from "../../ui/icons";
import { useCourseProgress } from "./useCourseProgress";

function date(rfc3339: string): string {
  return new Date(rfc3339).toLocaleDateString(undefined, {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

/** Earned and upcoming badges, with how to earn each (ADR-0007). Breaks never cost a badge. */
export function AchievementsScreen({ contentId }: { contentId: string }) {
  const progress = useCourseProgress(contentId);
  if (progress.isPending) return <StateView kind="loading" title="Loading achievements…" />;
  if (progress.isError) {
    return (
      <StateView kind="error" title="Achievements could not be loaded">
        <p>{describeError(progress.error)}</p>
      </StateView>
    );
  }
  const earned = progress.data.achievements.filter((a) => a.earned_at !== null);
  const upcoming = progress.data.achievements.filter((a) => a.earned_at === null);
  return (
    <>
      <h1>Achievements</h1>
      <p className="muted">
        {progress.data.xp} XP
        {progress.data.frozen_xp > 0 && (
          <>
            {" "}
            (<s>{progress.data.frozen_xp} XP</s> frozen)
          </>
        )}{" "}
        · {earned.length} of {progress.data.achievements.length} badges. Badges are never taken
        away, and taking a break never resets anything.
      </p>
      {/* The rules of ADR-0007, in the learner's words. */}
      <details className="earn-rules">
        <summary>How you earn points</summary>
        <ul>
          <li>Pass a task for the first time and you get its points.</li>
          <li>
            Each hint you open takes 10% off those points. You always keep at least half, and hints
            never change your mark or whether you pass.
          </li>
          <li>
            Passed a task without full marks? Get full marks on it later for a bonus of a fifth of
            its points, once.
          </li>
          <li>Finish a module to get the rest of its points.</li>
          <li>Doing a task again at the same mark or lower gives no more points.</li>
        </ul>
      </details>
      <section aria-labelledby="earned-title">
        <h2 id="earned-title" className="section-title">
          Earned
        </h2>
        {earned.length === 0 ? (
          <p className="muted">No badges yet. Pass your first activity to earn “First steps”.</p>
        ) : (
          <ul className="badge-list">
            {earned.map((a) => (
              <li key={a.id} className="card badge-earned">
                <span className="badge-medal" aria-hidden="true">
                  <TrophyIcon />
                </span>
                <p className="badge-title">{a.title}</p>
                <p className="muted">{a.how_to_earn}</p>
                {/* The date on its own ruled line, apart from how it was earned (F47). */}
                <p className="badge-earned-on">Earned {date(a.earned_at ?? "")}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="upcoming-title">
        <h2 id="upcoming-title" className="section-title">
          Still to earn
        </h2>
        {upcoming.length === 0 ? (
          <p>You have earned every badge.</p>
        ) : (
          <ul className="badge-list">
            {upcoming.map((a) => (
              <li key={a.id} className="card badge-upcoming">
                <span className="badge-medal" aria-hidden="true">
                  <LockIcon />
                </span>
                <p className="badge-title">{a.title}</p>
                <p className="muted">{a.how_to_earn}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
