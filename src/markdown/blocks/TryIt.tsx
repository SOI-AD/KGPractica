import { useEffect, useId, useRef, useState } from "react";
import { CodeEditor } from "../../activities/coder/CodeEditor";
import type { CodeEditorHandle } from "../../activities/coder/CodeEditor";
import { explainPythonError } from "../../runtime/errors";
import type { RunResult } from "../../runtime/protocol";
import { Button } from "../../ui/components/Button";
import { CloseIcon, PlayIcon } from "../../ui/icons";
import { useVizServices } from "../../viz/services";

function summary(r: RunResult): string {
  if (r.timed_out) return "Stopped: the program ran longer than the time limit.";
  if (r.output_limited) return "Stopped: the program printed too much.";
  return r.exit_code === 0 ? "Finished." : "Finished with an error.";
}

/**
 * A lesson example the learner can edit and run (DESIGN §4). Nothing runs until they press Run;
 * the code runs only in the sandboxed Python worker (ADR-0015), and nothing is saved.
 */
export function TryIt({ source, onClose }: { source: string; onClose: () => void }) {
  const services = useVizServices();
  const editor = useRef<CodeEditorHandle>(null);
  const code = useRef(source);
  const [stdin, setStdin] = useState("");
  const [busy, setBusy] = useState<"starting" | "running" | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const stdinId = useId();

  useEffect(() => {
    // Load Python while the learner reads the example. No code runs until they press Run.
    services
      .python()
      .start()
      .catch(() => undefined);
  }, [services]);

  async function run() {
    setError(null);
    setResult(null);
    const client = services.python();
    try {
      if (client.status !== "ready") setBusy("starting");
      await client.start();
      setBusy("running");
      setResult(await client.run({ source: code.current, stdin, interactive: false }));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Python stopped unexpectedly.");
    } finally {
      setBusy(null);
    }
  }

  const explanation = result?.stderr ? explainPythonError(result.stderr) : null;

  return (
    <section className="try-it" aria-labelledby={titleId}>
      <header className="try-it-head">
        <h3 id={titleId}>Try it yourself</h3>
        <span className="muted">Change the code and run it. Nothing here is saved or graded.</span>
        <button type="button" className="icon-btn" aria-label="Close Try it" onClick={onClose}>
          <CloseIcon />
        </button>
      </header>
      <CodeEditor
        ref={editor}
        initialCode={source}
        language="python"
        label="Example code"
        onChange={(c) => {
          code.current = c;
        }}
        onRun={() => void run()}
        onRunTests={() => void run()}
      />
      {/input\s*\(/.test(source) && (
        <div className="try-it-stdin">
          <label htmlFor={stdinId}>Input for the program (one answer per line)</label>
          <textarea
            id={stdinId}
            className="mono"
            rows={2}
            value={stdin}
            onChange={(e) => setStdin(e.target.value)}
          />
        </div>
      )}
      <div className="btn-row">
        <Button variant="primary" onClick={() => void run()} disabled={busy !== null}>
          <PlayIcon />{" "}
          {busy === "starting" ? "Starting Python…" : busy === "running" ? "Running…" : "Run"}
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            editor.current?.setCode(source);
            setResult(null);
          }}
        >
          Reset
        </Button>
        <span className="muted" aria-live="polite">
          {result ? summary(result) : ""}
        </span>
      </div>
      {error && (
        <p role="alert" className="tone-danger">
          {error}
        </p>
      )}
      {result && (
        <div className="try-it-output">
          {explanation && <p className="tone-danger">{explanation.summary}</p>}
          {result.stdout === "" && !result.stderr ? (
            <p className="muted">The program printed nothing.</p>
          ) : (
            <pre
              className="console"
              // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable output must be keyboard-focusable (WCAG 2.1.1)
              tabIndex={0}
              aria-label="Program output"
            >
              {result.stdout}
              {result.stderr && <span className="console-err">{result.stderr}</span>}
            </pre>
          )}
        </div>
      )}
    </section>
  );
}
