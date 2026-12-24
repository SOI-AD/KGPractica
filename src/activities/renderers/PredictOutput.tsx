import { useId, useState } from "react";
import { CodeBlock } from "../../markdown/blocks/CodeBlock";
import { common, optStr, str } from "../guards";
import type { Common } from "../guards";
import { defineRenderer } from "../registry";
import type { RendererProps } from "../types";
import { feedbackFor, Mark } from "./shared";
import { COMPARE_MODES } from "../../runtime/compare";
import type { CompareMode } from "../../runtime/compare";

/** The compare rule for a typed prediction, in the learner's words. */
function predictRule(mode: CompareMode): string {
  switch (mode) {
    case "exact":
      return "It must match exactly, space for space.";
    case "trimmed":
      return "Spaces and blank lines at the very start or end don't matter.";
    case "ignore_whitespace":
    case "tokens":
      return "Spacing doesn't matter.";
    case "unordered_lines":
      return "The lines can be in any order.";
    case "float":
      return "Numbers close to the right value count.";
    case "regex":
      return "";
  }
}

interface PredictData extends Common {
  language: string;
  code: string;
  stdin?: string;
  compare: CompareMode;
}

function parse(data: unknown): PredictData | null {
  const c = common(data);
  const language = c && str(c.raw, "language");
  const code = c && str(c.raw, "code");
  if (!c || !language || code === null) return null;
  const stdin = optStr(c.raw, "stdin");
  // Scored with this mode (Rust scoring.rs); "trimmed" unless the course says otherwise.
  const mode = optStr(c.raw, "compare");
  const compare = COMPARE_MODES.find((m) => m === mode) ?? "trimmed";
  return { ...c, language, code, compare, ...(stdin !== undefined ? { stdin } : {}) };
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
        {/* How to write an answer of several lines, and how it is compared (F32). */}
        <p id={`${id}-hint`} className="field-hint">
          Put each line it prints on its own line, in order. {predictRule(data.compare)}
        </p>
        <textarea
          id={id}
          aria-describedby={`${id}-hint`}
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
