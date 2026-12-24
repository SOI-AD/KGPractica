import { useId, useState } from "react";
import { CodeBlock } from "../../markdown/blocks/CodeBlock";
import { common, optStr, str } from "../guards";
import type { Common } from "../guards";
import { defineRenderer } from "../registry";
import type { RendererProps } from "../types";
import { feedbackFor, Mark } from "./shared";

interface PredictData extends Common {
  language: string;
  code: string;
  stdin?: string;
}

function parse(data: unknown): PredictData | null {
  const c = common(data);
  const language = c && str(c.raw, "language");
  const code = c && str(c.raw, "code");
  if (!c || !language || code === null) return null;
  const stdin = optStr(c.raw, "stdin");
  return { ...c, language, code, ...(stdin !== undefined ? { stdin } : {}) };
}

/** The code is shown, never run: the learner predicts its output. */
function PredictOutput({ data, disabled, feedback, onChange }: RendererProps<PredictData>) {
  const [output, setOutput] = useState("");
  const id = useId();
  return (
    <>
      <CodeBlock lang={data.language} meta="" source={data.code} />
      {data.stdin !== undefined && (
        <>
          <p className="muted">Input given to the program:</p>
          <pre className="stdin" tabIndex={-1}>
            {data.stdin}
          </pre>
        </>
      )}
      <div className="field">
        <label htmlFor={id}>What it prints</label>
        <textarea
          id={id}
          className="input mono"
          rows={5}
          value={output}
          disabled={disabled}
          spellCheck={false}
          onChange={(e) => {
            setOutput(e.target.value);
            onChange({ kind: "predicted_output", output: e.target.value });
          }}
        />
        <Mark correct={feedbackFor(feedback, "output")} />
      </div>
    </>
  );
}

export const predictOutput = defineRenderer({
  type: "predict-output",
  version: 1,
  parse,
  Component: PredictOutput,
});
