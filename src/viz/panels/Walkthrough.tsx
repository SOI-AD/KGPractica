import { useMemo } from "react";
import { isObj, str } from "../../activities/guards";
import { Stepper } from "../Stepper";
import { each, numbers } from "./data";
import { CodeLines, NotAPanel, Panel } from "./Panel";

interface State {
  lines: number[];
  caption: string;
  values: { name: string; value: string; changed: boolean }[];
  output: string;
}

/** Works out what is on screen after each step: values and output carry forward. */
function parse(data: unknown) {
  if (!isObj(data)) return null;
  const description = str(data, "description");
  const code = str(data, "code");
  const values = new Map<string, string>();
  let output = "";
  const steps = each(data, "steps", (o): State | null => {
    const caption = str(o, "caption");
    if (caption === null) return null;
    const changed = isObj(o.values) ? o.values : {};
    for (const [name, value] of Object.entries(changed)) {
      if (value === "") values.delete(name);
      else values.set(name, String(value));
    }
    const added = str(o, "output");
    if (added !== null) output = output ? `${output}\n${added}` : added;
    return {
      caption,
      lines: numbers(o, "lines"),
      values: [...values].map(([name, value]) => ({ name, value, changed: name in changed })),
      output,
    };
  });
  if (description === null || code === null || !steps?.length) return null;
  return { description, code, language: str(data, "language") ?? "", steps };
}

/** viz:walkthrough@1: authored steps through code in any language. Nothing is run. */
export function Walkthrough({ data }: { data: unknown }) {
  const panel = useMemo(() => parse(data), [data]);
  if (!panel) return <NotAPanel />;
  return (
    <Panel description={panel.description}>
      <Stepper
        guided
        label={panel.description}
        count={panel.steps.length}
        caption={(i) => panel.steps[i]?.caption ?? ""}
      >
        {(i) => {
          const state = panel.steps[i];
          return (
            <div className="panel-split">
              <CodeLines
                code={panel.code}
                language={panel.language}
                marked={state?.lines ?? []}
                markLabel="this step"
              />
              <div>
                <p className="panel-label">Values</p>
                {state?.values.length ? (
                  <dl className="panel-values">
                    {state.values.map((v) => (
                      <div key={v.name} className={v.changed ? "is-changed" : undefined}>
                        <dt>{v.name}</dt>
                        <dd>
                          {v.value}
                          {v.changed && <span className="visually-hidden"> (changed)</span>}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className="muted">None yet.</p>
                )}
                <p className="panel-label">Output</p>
                {state?.output ? (
                  <pre className="console">{state.output}</pre>
                ) : (
                  <p className="muted">Nothing printed yet.</p>
                )}
              </div>
            </div>
          );
        }}
      </Stepper>
    </Panel>
  );
}
