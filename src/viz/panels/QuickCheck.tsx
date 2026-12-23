import { useMemo, useState } from "react";
import { isObj, optStr, str } from "../../activities/guards";
import { each } from "./data";
import { CodeLines, NotAPanel, Panel } from "./Panel";
import { CheckIcon, CloseIcon } from "../../ui/icons";

function parse(data: unknown) {
  if (!isObj(data)) return null;
  const question = str(data, "question");
  const options = each(data, "options", (o) => {
    const id = str(o, "id");
    const text = str(o, "text");
    const why = str(o, "why");
    if (id === null || text === null || why === null) return null;
    return { id, text, why, correct: o.correct === true };
  });
  if (question === null || !options?.length) return null;
  return {
    question,
    options,
    code: optStr(data, "code"),
    language: optStr(data, "language") ?? "",
  };
}

/** viz:check@1: one question, answered at once and as often as the learner likes. Not graded. */
export function QuickCheck({ data }: { data: unknown }) {
  const panel = useMemo(() => parse(data), [data]);
  const [chosen, setChosen] = useState<string | null>(null);
  if (!panel) return <NotAPanel />;
  const answer = panel.options.find((o) => o.id === chosen);
  return (
    <Panel
      title="Quick check"
      description={panel.question}
      onReset={answer ? () => setChosen(null) : undefined}
    >
      {panel.code !== undefined && (
        <CodeLines code={panel.code} language={panel.language} marked={[]} markLabel="" />
      )}
      <div className="check-options" role="group" aria-label={panel.question}>
        {panel.options.map((o) => {
          const mine = o.id === chosen;
          return (
            <button
              key={o.id}
              type="button"
              aria-pressed={mine}
              className={mine ? (o.correct ? "is-right" : "is-wrong") : undefined}
              onClick={() => setChosen(o.id)}
            >
              {mine && (o.correct ? <CheckIcon /> : <CloseIcon />)}
              {o.text}
            </button>
          );
        })}
      </div>
      <div aria-live="polite">
        {answer && (
          <p
            key={answer.id}
            className={`panel-result panel-in tone-${answer.correct ? "success" : "danger"}`}
          >
            <strong>{answer.correct ? "Correct." : "Not quite."}</strong> {answer.why}
          </p>
        )}
      </div>
    </Panel>
  );
}
