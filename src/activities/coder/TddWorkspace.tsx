import { useEffect, useRef, useState } from "react";
import type { ItemFeedback } from "../../ipc/bindings/ItemFeedback";
import type { Response } from "../../ipc/bindings/Response";
import { LessonMarkdown } from "../../markdown/LessonMarkdown";
import { checkGreen, checkRed } from "../../runtime/tdd";
import type { GreenCheck, Harness, RedCheck, SuiteResult } from "../../runtime/tdd";
import { Button } from "../../ui/components/Button";
import { CodeEditor } from "./CodeEditor";
import { useCoderServices } from "./services";
import { useDraft } from "./useDraft";
import { CellDoneIcon, CheckIcon, CloseIcon } from "../../ui/icons";

export interface TddData {
  id: string;
  specification: string;
  starterTests: string;
  starterCode: string;
  mutants: { id: string; description?: string }[];
  refactor: boolean;
}

type Step = "red" | "green" | "refactor";

interface Draft {
  tests: string;
  code: string;
}

function readDraft(draft: string | null, data: TddData): Draft {
  if (draft) {
    try {
      const v = JSON.parse(draft) as Partial<Draft>;
      if (typeof v.tests === "string" && typeof v.code === "string")
        return { tests: v.tests, code: v.code };
    } catch {
      // An unreadable draft falls back to the starter code.
    }
  }
  return { tests: data.starterTests, code: data.starterCode };
}

/** One check on the learner's tests, laid out like a test row: glyph, what, verdict. */
function Check({ ok, children }: { ok: boolean; children: string }) {
  return (
    <li className={ok ? "is-passed" : "is-failed"}>
      <span className="test-state" aria-hidden="true">
        {ok ? <CellDoneIcon /> : <CloseIcon />}
      </span>
      <span className="test-name">{children}</span>
      <span className="test-verdict">{ok ? "Yes" : "No"}</span>
    </li>
  );
}

function SuiteDetail({ title, suite }: { title: string; suite: SuiteResult }) {
  const summary =
    suite.error ??
    `${String(suite.ran)} ${suite.ran === 1 ? "test" : "tests"} ran: ${String(suite.ran - suite.failures - suite.errors)} passed, ${String(suite.failures)} failed${suite.errors > 0 ? `, ${String(suite.errors)} stopped with an error` : ""}.`;
  return (
    <details className="suite-detail">
      <summary>{title}</summary>
      <p>{summary}</p>
      {suite.report && (
        <>
          <p className="test-label">The full report from Python</p>
          <pre className="console">{suite.report}</pre>
        </>
      )}
    </details>
  );
}

/** tdd (ADR-0018): Red, then Green, then an optional Refactor, one step at a time. */
export function TddWorkspace({
  data,
  idPrefix,
  disabled,
  feedback,
  draft,
  onSubmit,
}: {
  data: TddData;
  idPrefix: string;
  disabled: boolean;
  feedback: ItemFeedback[] | null;
  draft: string | null;
  onSubmit: (response: Response, runtimeMeta?: Record<string, string>) => void;
}) {
  const services = useCoderServices();
  const client = services.runtime("python");
  const [work, setWork] = useState<Draft>(() => readDraft(draft, data));
  const saving = useDraft(data.id);
  const [step, setStep] = useState<Step>("red");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [red, setRed] = useState<RedCheck | null>(null);
  const [green, setGreen] = useState<GreenCheck | null>(null);
  /** The implementation that first passed Green; Refactor needs a changed version that still passes. */
  const [greenCode, setGreenCode] = useState<string | null>(null);
  const [refactorDone, setRefactorDone] = useState(false);
  const harness = useRef<Promise<Harness> | null>(null);
  const locked = disabled || busy;

  useEffect(() => {
    client.start().catch(() => undefined);
  }, [client]);

  function update(next: Draft) {
    setWork(next);
    saving.change(JSON.stringify(next));
  }

  async function withHarness<T>(task: (h: Harness) => Promise<T>): Promise<T | null> {
    setBusy(true);
    setError(null);
    try {
      harness.current ??= services.loadTddHarness(data.id);
      return await task(await harness.current);
    } catch (e: unknown) {
      harness.current = null;
      setError(e instanceof Error ? e.message : "The check could not run.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function checkTests() {
    if (locked) return;
    const r = await withHarness((h) => checkRed(client, h, work.tests));
    if (r) setRed(r);
  }

  async function checkCode() {
    if (locked) return;
    const g = await withHarness((h) => checkGreen(client, h, work.tests, work.code));
    if (!g) return;
    setGreen(g);
    if (!g.passed) return;
    if (step === "refactor" && greenCode !== null && work.code !== greenCode) setRefactorDone(true);
    if (greenCode === null) setGreenCode(work.code);
  }

  async function submit() {
    if (locked) return;
    const result = await withHarness(async (h) => {
      const r = await checkRed(client, h, work.tests);
      const g = await checkGreen(client, h, work.tests, work.code);
      return { r, g };
    });
    if (!result) return;
    setRed(result.r);
    setGreen(result.g);
    saving.flush();
    const meta = client.runtimeMeta();
    onSubmit(
      {
        kind: "tdd_phases",
        red: result.r.passed,
        green: result.g.passed,
        refactor: data.refactor ? refactorDone && result.g.passed : null,
      },
      meta ? { ...meta } : undefined,
    );
  }

  const phase = (item: string): boolean | undefined =>
    feedback?.find((f) => f.item === item)?.correct;
  const steps: { key: Step; label: string; done: boolean }[] = [
    { key: "red", label: "1. Red: write tests", done: phase("red") ?? red?.passed ?? false },
    {
      key: "green",
      label: "2. Green: make them pass",
      done: phase("green") ?? green?.passed ?? false,
    },
    ...(data.refactor
      ? [{ key: "refactor" as Step, label: "3. Refactor", done: phase("refactor") ?? refactorDone }]
      : []),
  ];
  const description = (id: string) =>
    data.mutants.find((m) => m.id === id)?.description ?? `Bug "${id}"`;

  return (
    <section className="coder" aria-label="Test-driven development workspace">
      <div className="guidance">
        <h3>Specification</h3>
        <LessonMarkdown markdown={data.specification} />
      </div>
      <nav aria-label="TDD steps" className="btn-row">
        {steps.map((s) => (
          <Button
            key={s.key}
            variant={s.key === step ? "primary" : "secondary"}
            aria-current={s.key === step ? "step" : undefined}
            onClick={() => setStep(s.key)}
          >
            {s.done && <CheckIcon />}
            {s.label}
            {s.done && <span className="visually-hidden">, done</span>}
          </Button>
        ))}
      </nav>

      {step === "red" ? (
        <>
          <p className="muted">
            Write <code>unittest</code> tests for the specification. They must pass on a correct
            solution and catch each planted bug. Import the code with{" "}
            <code>from solution import …</code>.
          </p>
          <CodeEditor
            key="tests"
            initialCode={work.tests}
            language="python"
            label="Your tests"
            readOnly={disabled}
            onChange={(c) => update({ ...work, tests: c })}
            onRun={() => void checkTests()}
            onRunTests={() => void checkTests()}
          />
          <div className="btn-row">
            <Button onClick={() => void checkTests()} disabled={locked}>
              {busy ? "Checking…" : "Check my tests"}
            </Button>
          </div>
          {red && (
            <div role="status">
              <ul className="case-list is-checks">
                <Check
                  ok={
                    red.reference.error === undefined &&
                    red.reference.ran > 0 &&
                    red.reference.failures + red.reference.errors === 0
                  }
                >
                  Your tests pass on a correct solution
                </Check>
                {red.mutants.map((m) => (
                  <Check key={m.id} ok={m.caught}>
                    {`Your tests catch: ${description(m.id)}`}
                  </Check>
                ))}
              </ul>
              <SuiteDetail
                title="Details: your tests on a correct solution"
                suite={red.reference}
              />
            </div>
          )}
        </>
      ) : (
        <>
          <p className="muted">
            {step === "green"
              ? "Write the implementation so your tests, and the author's tests, pass."
              : "Improve the code without changing what it does (clearer names, less repetition), then check that the tests still pass."}
          </p>
          <CodeEditor
            key="code"
            initialCode={work.code}
            language="python"
            label="Your implementation"
            readOnly={disabled}
            onChange={(c) => update({ ...work, code: c })}
            onRun={() => void checkCode()}
            onRunTests={() => void checkCode()}
          />
          <div className="btn-row">
            <Button onClick={() => void checkCode()} disabled={locked}>
              {busy ? "Checking…" : step === "green" ? "Check implementation" : "Check refactor"}
            </Button>
          </div>
          {step === "refactor" && greenCode === null && (
            <p className="muted">Pass the Green step first; then refactor.</p>
          )}
          {green && (
            <div role="status">
              <ul className="case-list is-checks">
                <Check
                  ok={
                    green.own.error === undefined &&
                    green.own.ran > 0 &&
                    green.own.failures + green.own.errors === 0
                  }
                >
                  Your tests pass
                </Check>
                <Check
                  ok={
                    green.passed ||
                    (green.hidden.failures === 0 &&
                      green.hidden.errors === 0 &&
                      green.hidden.error === undefined)
                  }
                >
                  The author&apos;s tests pass
                </Check>
                {step === "refactor" && (
                  <Check ok={refactorDone}>The code changed and the tests still pass</Check>
                )}
              </ul>
              <SuiteDetail title="Details: your tests" suite={green.own} />
              {green.hidden.ran > 0 && (
                <SuiteDetail title="Details: the author's tests" suite={green.hidden} />
              )}
            </div>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <div className="btn-row">
        <Button variant="primary" onClick={() => void submit()} disabled={locked}>
          Submit all steps for checking
        </Button>
        <span className="muted" id={`${idPrefix}-tdd-note`}>
          Submitting checks your current tests and code again.
        </span>
      </div>
    </section>
  );
}
