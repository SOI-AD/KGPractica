import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { useState } from "react";
import { routes } from "../../app/routes";
import { learningView } from "../../ipc/commands";
import type { PracticeRecommendation } from "../../ipc/bindings/PracticeRecommendation";

/** Marks an extra exercise that the app chose for this learner (ADR-0058). */
export const PERSONALIZED = "Personalized to you";

const REASON = {
  personalized: "A new exercise for a skill you missed.",
  targeted: "Try a different exercise in this topic to strengthen your understanding.",
  retry: "Your latest independent try did not pass.",
  reinforce: "You passed after a miss. Try again to check your understanding.",
  next: "You have passed practice in this topic. Try another available exercise.",
} satisfies Record<PracticeRecommendation["reason"], string>;

const CONCEPT_STATE = {
  needs_practice: "Needs practice",
  improving: "Improving",
  more_evidence: "More evidence needed",
  demonstrated: "Independent passes",
} as const;

export function usePracticeView(contentId: string) {
  return useQuery({
    queryKey: ["practice-insights", contentId],
    queryFn: () => learningView(contentId, "read"),
    retry: false,
    networkMode: "always",
  });
}

/** A short intervention in the task itself, only after repeated scored misses. */
export function PracticeCoach({
  contentId,
  moduleId,
  attempts,
}: {
  contentId: string;
  moduleId: string;
  attempts: number;
}) {
  const view = usePracticeView(contentId);
  if (!view.data?.enabled) return null;
  const extra = view.data.plan.find((p) => p.reason === "personalized" && p.module === moduleId);
  return (
    <aside className="practice-coach" aria-label="Practice guidance">
      <span>{attempts} attempts so far. Take a moment to revisit the explanation.</span>
      <Link to={routes.lesson(moduleId)}>Review the lesson</Link>
      {extra && (
        <Link to={routes.practice(moduleId, extra.activity)}>Practise this skill first</Link>
      )}
    </aside>
  );
}

function Plan({ items }: { items: PracticeRecommendation[] }) {
  return (
    <ol className="personal-plan">
      {items.map((item) => (
        <li key={item.module + "/" + item.activity}>
          <div>
            <small className="muted">
              {item.reason === "personalized" && `${PERSONALIZED} · `}
              {item.title}
            </small>
            <strong>{item.label}</strong>
            <p>{REASON[item.reason]}</p>
          </div>
          <Link
            className="btn btn-secondary"
            to={
              item.reason === "personalized"
                ? routes.practice(item.module, item.activity)
                : routes.level(item.module, item.activity)
            }
          >
            {item.reason === "retry"
              ? "Review"
              : item.reason === "reinforce"
                ? "Practise again"
                : "Try"}{" "}
            {item.label}
          </Link>
        </li>
      ))}
    </ol>
  );
}

export function PracticeInsights({
  contentId,
  compact = false,
}: {
  contentId: string;
  compact?: boolean;
}) {
  const client = useQueryClient();
  const [dismissed, dismiss] = useState(false);
  const key = ["practice-insights", contentId];
  const view = usePracticeView(contentId);
  const update = useMutation({
    networkMode: "always",
    mutationFn: (action: "enable" | "disable" | "reset") => learningView(contentId, action),
    onSuccess: (data) => client.setQueryData(key, data),
  });
  const data = view.data;
  if (!data) return null;
  if (compact) {
    if (!data.enabled || !data.plan.length || dismissed) return null;
    const weak = data.insights.filter((i) => i.state === "needs_practice").length;
    return (
      <section className="learning-panel personalized-practice" aria-label="Optional practice">
        <div className="practice-plan-heading">
          <div>
            <h2>Your practice plan</h2>
            <p>
              {weak > 0
                ? `${weak} ${weak === 1 ? "topic needs" : "topics need"} practice.`
                : "Selected for your current practice needs."}
            </p>
          </div>
          <button type="button" className="btn" onClick={() => dismiss(true)}>
            Dismiss
          </button>
        </div>
        <Plan items={data.plan} />
      </section>
    );
  }
  return (
    <details className="learning-panel">
      <summary>Personalized practice · {data.enabled ? "On" : "Off"}</summary>
      {data.enabled &&
        (data.plan.length > 0 ? (
          <Plan items={data.plan} />
        ) : (
          <p>
            {data.insights.length
              ? "No extra practice suggested right now. Continue along your course path."
              : "Complete independent practice to build your plan."}
          </p>
        ))}
      {data.enabled && data.insights.length > 0 && (
        <details className="practice-evidence">
          <summary>How you are doing by topic</summary>
          <div className="evidence-list">
            {data.insights.map((i) => (
              <div className="evidence-line" key={i.module + "/" + i.activity}>
                <strong>{i.title}</strong>
                <span>
                  {i.latest_passed} of {i.attempts} distinct exercises passed on latest independent
                  try
                </span>
                <span className={`evidence-state evidence-${i.state}`}>
                  {CONCEPT_STATE[i.state]}
                </span>
                {i.recovered > 0 && (
                  <small className="muted">{i.recovered} passed after a miss</small>
                )}
              </div>
            ))}
          </div>
          <p className="muted">
            Uses the latest 512 scored, unaided practice attempts on this computer. Suggestions
            never change marks or unlock levels.
          </p>
        </details>
      )}
      <div className="btn-row">
        <button
          className="btn btn-secondary"
          disabled={update.isPending}
          onClick={() => update.mutate(data.enabled ? "disable" : "enable")}
        >
          {data.enabled ? "Turn off suggestions" : "Enable suggestions"}
        </button>
        {data.enabled && data.insights.length > 0 && (
          <button
            className="btn"
            disabled={update.isPending}
            onClick={() => update.mutate("reset")}
          >
            Reset suggestions
          </button>
        )}
      </div>
      {update.isError && <p role="alert">Could not update your practice preferences.</p>}
    </details>
  );
}
