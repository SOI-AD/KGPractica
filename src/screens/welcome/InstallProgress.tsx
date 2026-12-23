import type { InstallStage } from "../../ipc/bindings/InstallStage";
import { ArrowRightIcon, CheckIcon, CircleIcon } from "../../ui/icons";

const STAGES: { stage: InstallStage; label: string }[] = [
  { stage: "downloading", label: "Downloading the course" },
  { stage: "validating", label: "Checking the course content" },
  { stage: "installing", label: "Saving it on this computer" },
];

export function InstallProgress({ current }: { current: InstallStage | null }) {
  const index = current ? STAGES.findIndex((s) => s.stage === current) : 0;
  return (
    <section className="card" aria-labelledby="install-title">
      <h2 id="install-title">Setting up your course</h2>
      <ol className="steps">
        {STAGES.map((s, i) => {
          const state = i < index ? "done" : i === index ? "current" : "pending";
          return (
            <li key={s.stage} aria-current={state === "current" ? "step" : undefined}>
              <span aria-hidden="true">
                {state === "done" ? (
                  <CheckIcon />
                ) : state === "current" ? (
                  <ArrowRightIcon />
                ) : (
                  <CircleIcon />
                )}
              </span>
              <span>
                {s.label}
                <span className="visually-hidden">
                  {state === "done" ? " (done)" : state === "current" ? " (in progress)" : ""}
                </span>
              </span>
            </li>
          );
        })}
      </ol>
      <p role="status" className="muted">
        {STAGES[index]?.label ?? "Working"}…
      </p>
    </section>
  );
}
