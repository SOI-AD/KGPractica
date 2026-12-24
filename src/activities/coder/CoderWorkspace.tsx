import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { ItemFeedback } from "../../ipc/bindings/ItemFeedback";
import type { Response } from "../../ipc/bindings/Response";
import { explainCError, explainPythonError, explainSqlError } from "../../runtime/errors";
import { C_PACK_NAME, C_PACK_VERSION } from "../../runtime/c/version";
import { RuntimePackGate } from "./RuntimePackGate";
import { TraceLauncher } from "../../viz/python/TraceLauncher";
import { SqlStepsLauncher } from "../../viz/sql/SqlStepsLauncher";
import type { ErrorExplanation } from "../../runtime/errors";
import { runTests } from "../../runtime/harness";
import type { TestCase, TestOutcome } from "../../runtime/harness";
import type { RunResult, RuntimeKind } from "../../runtime/protocol";
import { Button } from "../../ui/components/Button";
import { Dialog } from "../../ui/components/Dialog";
import { Tabs } from "../../ui/components/Tabs";
import { InfoIcon, PlayIcon } from "../../ui/icons";
import { CodeEditor } from "./CodeEditor";
import { languageForPath } from "./languages";
import type { CodeEditorHandle, CodeLanguage } from "./CodeEditor";
import { useCoderServices } from "./services";
import { useDraft } from "./useDraft";
import { TestCases } from "./TestCases";

export interface CoderData {
  id: string;
  language: CodeLanguage;
  starterCode: string;
  tests: TestCase[];
  dataset?: string;
  /**
   * A guided-project step (ADR-0022): the project folder at this step. The entry file runs;
   * the other files sit next to it. `stepFiles` are the files this step adds, which Reset
   * restores.
   */
  project?: {
    entry: string;
    files: { path: string; content: string }[];
    stepFiles: Record<string, string>;
    /** Python web projects: the WSGI app's name, which turns on Preview (ADR-0024). */
    webApp?: string;
  };
}

type Busy = null | "starting" | "running" | { testing: number; of: number; submit: boolean };
type Panel = "output" | "tests" | "visualize" | "preview";

const RUNTIME: Partial<Record<CodeLanguage, RuntimeKind>> = {
  python: "python",
  sql: "sql",
  c: "c",
};
const LANGUAGE_LABEL: Record<CodeLanguage, string> = { python: "Python", sql: "SQL", c: "C" };

function explain(language: CodeLanguage, stderr: string): ErrorExplanation | null {
  if (language === "python") return explainPythonError(stderr);
  if (language === "c") return explainCError(stderr);
  return explainSqlError(stderr);
}

/** Interactive input is available for languages that read standard input. */
function readsInput(language: CodeLanguage): boolean {
  return language === "python" || language === "c";
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : "Your code stopped unexpectedly. Press Run to try again.";
}

/** Plain status of one run, never color alone. */
function runSummary(r: RunResult): string {
  if (r.timed_out) return "Stopped: the program ran longer than the time limit.";
  if (r.output_limited) return "Stopped: the program printed more than 2 MiB.";
  return r.exit_code === 0 ? "Finished." : `Finished with exit code ${String(r.exit_code)}.`;
}

/**
 * Coder workspace (ADR-0015): editor, Run with optional input, Run tests, and Submit, with an
 * Output and a Tests panel. Code runs only in the sandboxed WebAssembly worker.
 */
type CoderProps = Parameters<typeof CoderBody>[0];

/** C needs its runtime pack first; the workspace starts only once it is installed. */
export function CoderWorkspace(props: CoderProps) {
  if (props.data.language === "c") {
    return (
      <RuntimePackGate name={C_PACK_NAME} version={C_PACK_VERSION} label="C">
        <CoderBody {...props} />
      </RuntimePackGate>
    );
  }
  return <CoderBody {...props} />;
}

function CoderBody({
  data,
  idPrefix,
  disabled,
  feedback,
  draft,
  onSubmit,
  debugging = false,
}: {
  data: CoderData;
  idPrefix: string;
  disabled: boolean;
  feedback: ItemFeedback[] | null;
  draft: string | null;
  onSubmit: (response: Response, runtimeMeta?: Record<string, string>) => void;
  debugging?: boolean;
}) {
  const services = useCoderServices();
  const kind = RUNTIME[data.language];
  const editor = useRef<CodeEditorHandle>(null);
  const project = data.project;
  // Project steps edit a folder; every other activity edits one file (`code`).
  const contents = useRef<Record<string, string>>(
    Object.fromEntries((project?.files ?? []).map((f) => [f.path, f.content])),
  );
  const [active, setActive] = useState(project?.entry ?? "");
  const [initialCode] = useState(() =>
    project ? (contents.current[project.entry] ?? "") : (draft ?? data.starterCode),
  );
  const code = useRef(initialCode);
  const saveProjectFile = services.saveProjectFile;
  const saveFile = useCallback(
    (path: string, text: string) =>
      saveProjectFile ? saveProjectFile(path, text) : Promise.resolve(),
    [saveProjectFile],
  );
  const saving = useDraft(project ? active : data.id, 800, project ? saveFile : undefined);
  /** The program and the files beside it, for a run. */
  const program = (): { source: string; files?: Record<string, string>; entry?: string } => {
    if (!project) return { source: code.current };
    const { [project.entry]: source = "", ...rest } = contents.current;
    return { source, files: rest, entry: project.entry };
  };
  const [stdin, setStdin] = useState("");
  const [busy, setBusy] = useState<Busy>(null);
  const [panel, setPanel] = useState<Panel>("output");
  const [run, setRun] = useState<RunResult | null>(null);
  const [live, setLive] = useState("");
  const [outcomes, setOutcomes] = useState<TestOutcome[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [previewPath, setPreviewPath] = useState("/");
  const [preview, setPreview] = useState<{ path: string; result: RunResult } | null>(null);
  const previewId = useId();
  const [status, setStatus] = useState("");
  const [waiting, setWaiting] = useState(false);
  const [line, setLine] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const stdinId = useId();
  const hintId = `${idPrefix}-coder-hint`;

  // A failed hidden test is shown from then on (CONTENT_SPECIFICATION §7).
  const failedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const o of outcomes ?? []) if (!o.passed) ids.add(o.test.id);
    for (const f of feedback ?? []) if (!f.correct) ids.add(f.item);
    return ids;
  }, [outcomes, feedback]);
  const shownTests = data.tests.filter((t) => t.visible || failedIds.has(t.id));
  const hiddenCount = data.tests.length - shownTests.length;

  const datasetCache = useRef<Promise<string> | null>(null);
  function dataset(): Promise<string | undefined> {
    if (!data.dataset) return Promise.resolve(undefined);
    datasetCache.current ??= services.loadDataset(data.dataset);
    return datasetCache.current;
  }

  useEffect(() => {
    if (!kind) return;
    // Warm the runtime while the learner reads the prompt.
    services
      .runtime(kind)
      .start()
      .catch(() => undefined);
  }, [kind, services]);

  useEffect(() => {
    if (waiting) inputRef.current?.focus();
  }, [waiting]);

  if (!kind) {
    return (
      <div className="unsupported" role="note" aria-label="Language not available">
        <strong>
          <span aria-hidden="true">⚠ </span>This activity uses {data.language.toUpperCase()}, which
          this version of KGPractica can&apos;t run yet.
        </strong>
        <p className="muted">
          A later version of KGPractica adds it. Your other activities still work.
        </p>
      </div>
    );
  }
  const client = services.runtime(kind);
  const working = busy !== null;
  const locked = disabled || working;

  async function start() {
    if (client.status !== "ready") {
      setBusy("starting");
      setStatus(`Starting ${services.runtimeLabel(kind ?? "python")}…`);
    }
    await client.start();
  }

  async function doRun() {
    if (locked) return;
    setError(null);
    setPanel("output");
    setRun(null);
    setLive("");
    try {
      await start();
      setBusy("running");
      setStatus("Running…");
      const ds = await dataset();
      const interactive = client.interactive && readsInput(data.language);
      const result = await client.run(
        { ...program(), stdin, interactive, ...(ds !== undefined ? { dataset: ds } : {}) },
        {
          // Errors are shown separately, after a plain-language summary.
          onOutput: (stream, text) => {
            if (stream === "stdout") setLive((l) => l + text);
          },
          onInputRequest: () => {
            setWaiting(true);
            setStatus("Waiting for your input…");
          },
        },
      );
      setWaiting(false);
      setRun(result);
      setStatus(runSummary(result));
    } catch (e: unknown) {
      setError(errorText(e));
      setStatus("");
    } finally {
      setBusy(null);
    }
  }

  async function doTests(submit: boolean) {
    if (locked) return;
    setError(null);
    setPanel("tests");
    try {
      await start();
      const ds = await dataset();
      const tests = submit ? data.tests : data.tests.filter((t) => t.visible);
      const { source, files, entry } = program();
      const runResult = await runTests(client, source, tests, {
        ...(ds !== undefined ? { dataset: ds } : {}),
        ...(files ? { files } : {}),
        ...(entry !== undefined ? { entry } : {}),
        onTest: (i) => {
          setBusy({ testing: i + 1, of: tests.length, submit });
          setStatus(`Running test ${String(i + 1)} of ${String(tests.length)}…`);
        },
      });
      setOutcomes(runResult.outcomes);
      const passed = runResult.outcomes.filter((o) => o.passed).length;
      setStatus(`${String(passed)} of ${String(tests.length)} tests passed.`);
      if (submit) {
        saving.flush();
        const meta = client.runtimeMeta();
        onSubmit({ kind: "test_run", results: runResult.results }, meta ? { ...meta } : undefined);
      }
    } catch (e: unknown) {
      setError(errorText(e));
      setStatus("");
    } finally {
      setBusy(null);
    }
  }

  /** One page from the learner's web app (ADR-0024), shown in a frame that runs nothing. */
  async function doPreview() {
    const app = project?.webApp;
    if (locked || !app) return;
    const path = previewPath.trim().startsWith("/") ? previewPath.trim() : `/${previewPath.trim()}`;
    setError(null);
    setPanel("preview");
    try {
      await start();
      setBusy("running");
      setStatus("Opening the page…");
      const result = await client.run({ ...program(), stdin: "", preview: { path, app } }, {});
      setPreview({ path, result });
      setStatus(result.page ? `The page answered ${result.page.status}.` : runSummary(result));
    } catch (e: unknown) {
      setError(errorText(e));
      setStatus("");
    } finally {
      setBusy(null);
    }
  }

  function send(text: string | null) {
    setWaiting(false);
    setStatus("Running…");
    // Echo the line so the console reads like a terminal.
    if (text !== null) setLive((l) => l + text + "\n");
    client.provideInput(text === null ? null : `${text}\n`);
    setLine("");
  }

  function resetCode() {
    setConfirmReset(false);
    editor.current?.setCode(project ? (project.stepFiles[active] ?? "") : data.starterCode);
  }
  // In a project, only the files this step adds can be reset.
  const canReset = !project || active in project.stepFiles;

  const explanation = run && run.stderr ? explain(data.language, run.stderr) : null;
  // The streamed transcript, including echoed input lines, is what the learner saw happen.
  const output = live;
  const verdict = (id: string): boolean | undefined =>
    feedback?.find((f) => f.item === id)?.correct ??
    outcomes?.find((o) => o.test.id === id)?.passed;

  return (
    <section className="coder" aria-label="Code workspace">
      {debugging && <p className="coder-hint">Find and fix the bug.</p>}
      <div className="coder-head">
        {/* The runtime's name already says the language ("Python", "SQL", …). */}
        <span className="coder-lang coder-runtime">{services.runtimeLabel(kind)}</span>
        <span className="info-tip">
          <button
            type="button"
            className="info-tip-button"
            aria-label="Keyboard shortcuts"
            aria-describedby={hintId}
          >
            <InfoIcon />
          </button>
          <span id={hintId} role="tooltip" className="info-tip-text">
            Ctrl+Enter runs. Ctrl+Shift+Enter runs the tests. Tab and Escape leave the editor;
            Ctrl+] indents.
          </span>
        </span>
      </div>
      {project && (
        <nav className="project-files" aria-label="Project files">
          <ul>
            {Object.keys(contents.current).map((path) => (
              <li key={path}>
                <button
                  type="button"
                  className="file-button"
                  aria-current={path === active ? "true" : undefined}
                  onClick={() => {
                    saving.flush();
                    setActive(path);
                  }}
                >
                  {path}
                  {path === project.entry && <span className="muted"> (runs)</span>}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <CodeEditor
        key={project ? active : "code"}
        ref={editor}
        initialCode={project ? (contents.current[active] ?? "") : initialCode}
        language={project ? languageForPath(active) : data.language}
        label={project ? `File ${active}` : `${LANGUAGE_LABEL[data.language]} code`}
        describedBy={hintId}
        readOnly={disabled}
        onChange={(c) => {
          if (project) contents.current[active] = c;
          if (!project || active === project.entry) code.current = c;
          saving.change(c);
        }}
        onRun={() => void doRun()}
        onRunTests={() => void doTests(false)}
      />
      {!(client.interactive && readsInput(data.language)) && (
        <details className="stdin-box">
          <summary>Input for Run</summary>
          <label htmlFor={stdinId}>Text your program reads from input()</label>
          <textarea
            id={stdinId}
            className="mono"
            rows={3}
            value={stdin}
            onChange={(e) => setStdin(e.target.value)}
          />
        </details>
      )}
      <div className="coder-actions">
        <Button onClick={() => void doRun()} disabled={locked} aria-keyshortcuts="Control+Enter">
          <PlayIcon /> Run
        </Button>
        <Button
          onClick={() => void doTests(false)}
          disabled={locked}
          aria-keyshortcuts="Control+Shift+Enter"
        >
          Run tests
        </Button>
        {canReset && (
          <Button variant="ghost" onClick={() => setConfirmReset(true)} disabled={locked}>
            {project ? "Reset this file" : "Reset code"}
          </Button>
        )}
        {working && (
          <Button
            variant="ghost"
            onClick={() => {
              client.reset();
              setWaiting(false);
              setBusy(null);
              setStatus("Stopped.");
            }}
          >
            Stop
          </Button>
        )}
        <span className="muted coder-save" aria-live="polite">
          {saving.status === "saving" && "Saving…"}
          {saving.status === "saved" && "Saved"}
          {saving.status === "unsaved" && "Unsaved changes"}
          {saving.status === "failed" && "Not saved. It will retry when you edit again."}
        </span>
        <Button variant="primary" onClick={() => void doTests(true)} disabled={locked}>
          {busy && typeof busy === "object" && busy.submit ? "Checking…" : "Submit for checking"}
        </Button>
      </div>
      <p className="muted" role="status">
        {status}
      </p>
      {error && (
        <p role="alert" className="form-error">
          {error}{" "}
          <Button variant="ghost" onClick={() => client.reset()}>
            Restart
          </Button>
        </p>
      )}
      <Tabs
        label="Results"
        selected={panel}
        onSelect={setPanel}
        tabs={[
          { key: "output", label: "Output" },
          { key: "tests", label: `Tests (${String(data.tests.length)})` },
          // Visualize traces one file; a project's files work together, so it is left out.
          ...((data.language === "python" || data.language === "sql") && !project
            ? [{ key: "visualize" as Panel, label: "Visualize" }]
            : []),
          ...(project?.webApp ? [{ key: "preview" as Panel, label: "Preview" }] : []),
        ]}
      >
        {panel === "preview" ? (
          <div className="output preview-panel">
            <form
              className="preview-bar"
              onSubmit={(e) => {
                e.preventDefault();
                void doPreview();
              }}
            >
              <label htmlFor={previewId}>Page address</label>
              <input
                id={previewId}
                className="input mono"
                autoComplete="off"
                spellCheck={false}
                value={previewPath}
                onChange={(e) => setPreviewPath(e.target.value)}
              />
              <Button type="submit" variant="primary" disabled={locked}>
                Show page
              </Button>
            </form>
            {!preview && (
              <p className="muted">
                See the pages your app makes. Links and forms inside the page don&apos;t work here:
                type another address instead.
              </p>
            )}
            {preview?.result.page && (
              <>
                <p className="muted">
                  {preview.path}: {preview.result.page.status}
                  {preview.result.page.truncated && " (only the first 2 MB are shown)"}
                </p>
                {preview.result.page.content_type.startsWith("text/html") ? (
                  <iframe
                    className="preview-frame"
                    // Runs nothing: no scripts, no forms, no navigation, nothing fetched.
                    sandbox=""
                    title={`Your app's page ${preview.path}`}
                    srcDoc={preview.result.page.body}
                  />
                ) : preview.result.page.body !== "" ? (
                  <pre
                    className="console"
                    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable output must be keyboard-focusable (WCAG 2.1.1)
                    tabIndex={0}
                    aria-label="Page text"
                  >
                    {preview.result.page.body}
                  </pre>
                ) : (
                  <p className="muted">
                    This address sent {preview.result.page.content_type || "something"}, which
                    Preview doesn&apos;t show.
                  </p>
                )}
              </>
            )}
            {preview?.result.stderr && (
              <>
                {(() => {
                  const why = explain(data.language, preview.result.stderr);
                  return why ? (
                    <div className="unsupported" role="note" aria-label="Error">
                      <strong>
                        <span aria-hidden="true">⚠ </span>
                        {why.summary}
                      </strong>
                    </div>
                  ) : null;
                })()}
                <pre
                  className="console console-error"
                  // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable output must be keyboard-focusable (WCAG 2.1.1)
                  tabIndex={0}
                  aria-label="Error output"
                >
                  {preview.result.stderr}
                </pre>
              </>
            )}
          </div>
        ) : panel === "visualize" ? (
          <div className="output">
            {data.language === "sql" ? (
              <>
                <p className="muted">
                  See your statement taken apart: the rows each clause keeps, groups, and the final
                  result, on a fresh copy of the dataset.
                </p>
                <SqlStepsLauncher
                  label="Visualize my code"
                  getSource={() => code.current}
                  loadDataset={dataset}
                />
              </>
            ) : (
              <>
                <p className="muted">
                  Step through your code line by line: variables, objects and output at each step.
                  Uses the input from &quot;Input for Run&quot;, if any.
                </p>
                <TraceLauncher
                  label="Visualize my code"
                  getSource={() => ({ code: code.current, stdin })}
                />
              </>
            )}
          </div>
        ) : panel === "output" ? (
          <div className="output">
            {explanation && (
              <div className="unsupported" role="note" aria-label="Error">
                <strong>
                  <span aria-hidden="true">⚠ </span>
                  {explanation.summary}
                </strong>
                {explanation.line !== undefined && (
                  <>
                    {" "}
                    <Button
                      variant="ghost"
                      onClick={() => editor.current?.goToLine(explanation.line ?? 1)}
                    >
                      Go to line {explanation.line}
                    </Button>
                  </>
                )}
              </div>
            )}
            {waiting && (
              <form
                className="console-input"
                onSubmit={(e) => {
                  e.preventDefault();
                  send(line);
                }}
              >
                <label htmlFor={inputId}>Your program is waiting for input</label>
                <input
                  ref={inputRef}
                  id={inputId}
                  className="mono"
                  autoComplete="off"
                  spellCheck={false}
                  value={line}
                  onChange={(e) => setLine(e.target.value)}
                />
                <Button type="submit" variant="primary">
                  Send
                </Button>
                <Button onClick={() => send(null)}>End input</Button>
              </form>
            )}
            {output === "" && !run?.stderr ? (
              <p className="muted">
                {run ? "The program printed nothing." : "Run your code to see its output here."}
              </p>
            ) : (
              <pre
                className="console"
                // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable output must be keyboard-focusable (WCAG 2.1.1)
                tabIndex={0}
                aria-label="Program output"
              >
                {output}
              </pre>
            )}
            {run?.stderr && (
              <details open={!explanation}>
                <summary>Show full error</summary>
                <pre
                  className="console console-error"
                  // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable output must be keyboard-focusable (WCAG 2.1.1)
                  tabIndex={0}
                  aria-label="Error output"
                >
                  {run.stderr}
                </pre>
              </details>
            )}
          </div>
        ) : (
          <TestCases
            tests={shownTests}
            hiddenCount={hiddenCount}
            outcomes={outcomes}
            verdict={verdict}
          />
        )}
      </Tabs>
      {confirmReset && (
        <Dialog
          title={project ? `Reset ${active} to this step's version?` : "Reset to the starter code?"}
          onCancel={() => setConfirmReset(false)}
          actions={
            <>
              <Button variant="primary" onClick={resetCode}>
                {project ? "Reset this file" : "Reset code"}
              </Button>
              <Button onClick={() => setConfirmReset(false)}>Keep my code</Button>
            </>
          }
        >
          <p>
            Your current code is replaced with the starter code. Code you already submitted stays in
            your history.
          </p>
        </Dialog>
      )}
    </section>
  );
}
