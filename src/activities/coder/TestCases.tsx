import type { CompareMode } from "../../runtime/compare";
import type { TestCase, TestOutcome } from "../../runtime/harness";
import { CellDoneIcon, CellIcon, CloseIcon } from "../../ui/icons";

/**
 * The tests of a coding exercise, each read as three plain steps: what it runs, what it checks,
 * and (after a run) what happened. Output is shown line by line beside what was expected, with
 * the first different line marked, so a failure says where it went wrong.
 */
export function TestCases({
  tests,
  hiddenCount,
  outcomes,
  verdict,
}: {
  tests: TestCase[];
  hiddenCount: number;
  outcomes: TestOutcome[] | null;
  verdict: (id: string) => boolean | undefined;
}) {
  const firstFailure = tests.find((t) => verdict(t.id) === false)?.id;
  const ran = tests.filter((t) => verdict(t.id) !== undefined);
  const passed = ran.filter((t) => verdict(t.id) === true).length;
  return (
    <div className="test-cases">
      <p className="test-cases-summary">
        {ran.length === 0
          ? `${String(tests.length)} ${tests.length === 1 ? "test" : "tests"}. Press Run tests to check your code against ${tests.length === 1 ? "it" : "them"}.`
          : `${String(passed)} of ${String(ran.length)} passed.`}
      </p>
      <ol className="test-list">
        {tests.map((t, i) => {
          const v = verdict(t.id);
          const outcome = outcomes?.find((o) => o.test.id === t.id);
          return (
            <li key={t.id} className={v === false ? "is-failed" : v ? "is-passed" : undefined}>
              <details open={t.id === firstFailure}>
                <summary>
                  <span className="test-state" aria-hidden="true">
                    {v === true ? <CellDoneIcon /> : v === false ? <CloseIcon /> : <CellIcon />}
                  </span>
                  <span className="test-name">
                    <span className="test-number">Test {i + 1}</span> {t.name}
                    {!t.visible && <span className="muted"> (hidden test)</span>}
                  </span>
                  <span className="test-verdict">
                    {v === true ? "Passed" : v === false ? "Failed" : "Not run yet"}
                  </span>
                </summary>
                <TestDetail test={t} outcome={outcome} />
              </details>
            </li>
          );
        })}
      </ol>
      {hiddenCount > 0 && (
        <p className="muted">
          {hiddenCount} more {hiddenCount === 1 ? "test runs" : "tests run"} when you submit. A
          hidden test is shown if it fails.
        </p>
      )}
    </div>
  );
}

/** How the output is compared, in words a learner can act on. */
export function compareText(mode: CompareMode, tolerance: number): string {
  switch (mode) {
    case "exact":
      return "Exactly this, space for space.";
    case "trimmed":
      return "This text. Spaces and blank lines at the very start or end don't matter.";
    case "ignore_whitespace":
      return "This text. Spaces and line breaks don't matter.";
    case "tokens":
      return "These words and numbers, in this order. Spacing doesn't matter.";
    case "unordered_lines":
      return "These lines, in any order.";
    case "regex":
      return "Text that matches this pattern.";
    case "float":
      return tolerance > 0
        ? `These numbers, each within ${String(tolerance)} of the value shown.`
        : "These numbers.";
  }
}

function lines(text: string): string[] {
  const body = text.endsWith("\n") ? text.slice(0, -1) : text;
  return body === "" ? [] : body.split("\n");
}

/** The first line that differs, for the modes where a line-by-line reading is honest. */
export function firstDifferentLine(
  mode: CompareMode,
  expected: string,
  actual: string,
): number | null {
  if (mode !== "exact" && mode !== "trimmed") return null;
  const norm = (s: string) => (mode === "trimmed" ? s.trim() : s);
  const a = lines(norm(expected));
  const b = lines(norm(actual));
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return i;
  return null;
}

function lineAt(text: string, mode: CompareMode, i: number): string | undefined {
  return lines(mode === "trimmed" ? text.trim() : text)[i];
}

/** "Line 3: it should print 144, but you printed 24." Missing or extra lines are said so. */
export function differenceText(
  i: number,
  expected: string | undefined,
  actual: string | undefined,
): string {
  const n = `Line ${String(i + 1)}`;
  if (actual === undefined) return `${n} is missing: it should print ${expected ?? ""}.`;
  if (expected === undefined) return `${n} is extra: it shouldn't be printed.`;
  if (expected.trimEnd() === actual.trimEnd())
    return `${n} has different spaces at the end. Remove the extra spaces.`;
  return `${n}: it should print ${expected}, but you printed ${actual === "" ? "an empty line" : actual}.`;
}

function Lines({ text, mark, label }: { text: string; mark: number | null; label: string }) {
  const rows = lines(text);
  if (rows.length === 0)
    return (
      <p className="test-output is-empty" aria-label={label}>
        Nothing printed
      </p>
    );
  return (
    <ol className="test-output" aria-label={label}>
      {rows.map((row, i) => (
        <li key={i} className={i === mark ? "is-different" : undefined}>
          <span>{row === "" ? " " : row}</span>
          {i === mark && <span className="visually-hidden"> (different)</span>}
        </li>
      ))}
    </ol>
  );
}

function TestDetail({ test, outcome }: { test: TestCase; outcome: TestOutcome | undefined }) {
  const r = outcome?.result;
  const expected = test.expected.stdout;
  const mark =
    r && outcome && !outcome.passed && expected !== undefined
      ? firstDifferentLine(test.compare, expected, r.stdout)
      : null;
  const files = Object.keys(test.files ?? {});
  const finishes = test.expected.exit_code === 0;
  return (
    <div className="test-detail">
      <section className="test-step">
        <h4>1. Runs your program</h4>
        {test.stdin !== "" ? (
          <>
            <p>Typing this as input:</p>
            <Lines text={test.stdin} mark={null} label="Input" />
          </>
        ) : (
          <p className="muted">With no input typed.</p>
        )}
        {test.args && test.args.length > 0 && (
          <p>
            With these arguments: <code>{test.args.join(" ")}</code>
          </p>
        )}
        {files.length > 0 && (
          <p>
            With {files.length === 1 ? "this file" : "these files"}:{" "}
            {files.map((f, i) => (
              <span key={f}>
                {i > 0 && ", "}
                <code>{f}</code>
              </span>
            ))}
          </p>
        )}
      </section>

      <section className="test-step">
        <h4>2. Checks</h4>
        {expected !== undefined && (
          <div className={r ? "test-compare" : undefined}>
            <div>
              <p className="test-label">It should print</p>
              <Lines text={expected} mark={mark} label="It should print" />
              <p className="test-rule">{compareText(test.compare, test.tolerance)}</p>
            </div>
            {r && (
              <div>
                <p className="test-label">You printed</p>
                <Lines text={r.stdout} mark={mark} label="You printed" />
                {mark !== null && (
                  <p className="test-rule is-different">
                    {differenceText(
                      mark,
                      lineAt(expected, test.compare, mark),
                      lineAt(r.stdout, test.compare, mark),
                    )}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
        {test.check && test.visible && (
          <>
            <p className="test-label">Then it runs these checks on your code</p>
            <pre className="test-check">
              <code>{test.check}</code>
            </pre>
          </>
        )}
        {test.check && !test.visible && (
          <p>Then it runs some checks on your code that stay hidden.</p>
        )}
        {test.expected.exit_code !== undefined && (
          <p>
            {finishes
              ? "It should finish without an error."
              : `It should stop with exit code ${String(test.expected.exit_code)}.`}
          </p>
        )}
      </section>

      {r && (r.timed_out || r.check_message || r.stderr || r.output_limited) && (
        <section className="test-step">
          <h4>3. What went wrong</h4>
          {r.timed_out && (
            <p>
              Your program took longer than {Math.round(test.timeoutMs / 1000)} seconds, the limit
              for this test. Look for a loop that never ends.
            </p>
          )}
          {r.output_limited && <p>Your program printed too much, so it was stopped.</p>}
          {r.check_message && (
            <p>
              A check failed: <strong>{r.check_message}</strong>
            </p>
          )}
          {r.stderr && (
            <>
              <p className="test-label">Your program stopped with this error</p>
              <pre className="console console-error">{r.stderr}</pre>
            </>
          )}
        </section>
      )}
    </div>
  );
}
