import { isObj, str } from "../../activities/guards";
import type { Response } from "../../ipc/bindings/Response";
import type { SolutionAnswer } from "../../ipc/bindings/SolutionAnswer";
import type { SolutionTask } from "../../ipc/bindings/SolutionTask";
import { draftSolutions, getRuntimePacks, judgeSolutions } from "../../ipc/commands";
import { C_PACK_NAME, C_PACK_VERSION } from "../../runtime/c/version";
import type { RuntimeClient } from "../../runtime/client";
import { parseTests, runTests, toSubmission, type TestOutcome } from "../../runtime/harness";
import type { RunResult, RuntimeKind } from "../../runtime/protocol";
import { newRuntime } from "../../runtime/runtimes";
import { runSuite, suitePassed } from "../../runtime/tdd";

export interface SolutionProblem {
  module: string;
  task: string;
  message: string;
}

/** What trying the solutions found (ADR-0051). */
export interface SolutionReport {
  /** Solutions that ran, whether they were right or not. */
  tried: number;
  /** A right answer would be marked wrong. */
  failed: SolutionProblem[];
  /** The starter already gets full marks. */
  easy: SolutionProblem[];
  /** Tasks that could not be tried, and why. */
  untried: SolutionProblem[];
}

/** One run of a task's code: an answer to judge, and what to say when it is wrong. */
interface Ran {
  response: Response | null;
  /** For tasks that are not judged by their answer (TDD). */
  passed?: boolean;
  why: string;
  /** Why this run says nothing about the solution. */
  skip?: string;
}

const short = (text: string, max = 160) => {
  const line = text.trim();
  return line.length > max ? `${line.slice(0, max)}…` : line;
};
const lastLine = (text: string) => short(text.trim().split("\n").at(-1) ?? "");

function whyRun(r: RunResult): string {
  if (r.timed_out) return "it ran longer than the time limit";
  if (r.output_limited) return "it printed too much";
  if (r.stderr.trim()) return `it stopped with “${lastLine(r.stderr)}”`;
  return `it printed “${short(r.stdout)}”`;
}

function whyTest({ test, result }: TestOutcome): string {
  const why =
    !result.timed_out && !result.output_limited && result.check_message
      ? short(result.check_message)
      : whyRun(result);
  const wanted =
    test.expected.stdout !== undefined ? `, expected “${short(test.expected.stdout)}”` : "";
  return `the test “${test.name}” fails: ${why}${wanted}`;
}

const PACKAGE = "It needs a Python package that this check does not have.";
const noPackage = (stderr: string) => stderr.includes("ModuleNotFoundError");

async function runTask(
  task: SolutionTask,
  files: Record<string, string>,
  client: RuntimeClient,
): Promise<Ran> {
  const data = isObj(task.data) ? task.data : {};
  const { [task.entry]: source = "", ...others } = files;
  const dataset = task.dataset === null ? {} : { dataset: task.dataset };
  switch (str(data, "type")) {
    case "sql-query": {
      const r = await client.query({ source, ...dataset });
      return r.error || r.truncated || !r.columns.length
        ? { response: null, why: r.error ? short(r.error) : "it gives no table that can be marked" }
        : {
            response: { kind: "query_result", columns: r.columns, rows: r.rows },
            why: `the query gives ${String(r.rows.length)} rows with the columns ${r.columns.join(", ")}, which is not the expected table`,
          };
    }
    case "predict-output": {
      const r = await client.run({ source, stdin: str(data, "stdin") ?? "", ...dataset });
      const wanted = short(str(data, "expected_output") ?? "");
      return {
        response:
          r.timed_out || r.output_limited ? null : { kind: "predicted_output", output: r.stdout },
        why: `${whyRun(r)}, but the expected answer is “${wanted}”`,
        ...(noPackage(r.stderr) ? { skip: PACKAGE } : {}),
        // How much of an error message the student has to write is the author's choice.
        ...(r.exit_code !== 0 && r.stderr.trim() && !noPackage(r.stderr)
          ? {
              skip: "The program ends with an error. Compare it with the expected answer yourself.",
            }
          : {}),
      };
    }
    case "tdd": {
      const r = await runSuite(client, source, str(data, "hidden_tests") ?? "");
      const none = r.ran === 0 && r.error === undefined && !r.timedOut;
      return {
        response: null,
        passed: none || suitePassed(r),
        why: `the hidden tests fail: ${r.error ?? lastLine(r.report)}`,
        ...(noPackage(r.error ?? r.report) ? { skip: PACKAGE } : {}),
      };
    }
    default: {
      const { outcomes } = await runTests(client, source, parseTests(data.tests) ?? [], {
        ...dataset,
        ...(str(data, "type") === "project-step" ? { files: others, entry: task.entry } : {}),
      });
      const wrong = outcomes.find((o) => !o.passed);
      return {
        response: { kind: "test_run", results: toSubmission(outcomes) },
        why: wrong ? whyTest(wrong) : "its result is not accepted",
        ...(outcomes.some((o) => noPackage(o.result.stderr)) ? { skip: PACKAGE } : {}),
      };
    }
  }
}

const KINDS: Record<string, RuntimeKind> = { python: "python", sql: "sql", c: "c" };

/**
 * Runs every solution of a course in sandboxed workers of its own, and then asks Rust for the
 * verdict, so a solution is marked exactly like a student's answer.
 */
export async function trySolutions(
  id: string,
  {
    signal,
    onProgress,
    start = newRuntime,
    practiceOnly = false,
  }: {
    signal?: AbortSignal;
    onProgress?: (done: number, of: number) => void;
    start?: (kind: RuntimeKind) => RuntimeClient;
    /** Only the extra exercises (ADR-0058). */
    practiceOnly?: boolean;
  } = {},
): Promise<SolutionReport> {
  const report: SolutionReport = { tried: 0, failed: [], easy: [], untried: [] };
  const tasks = (await draftSolutions(id)).filter((t) => t.practice || !practiceOnly);
  const clients = new Map<RuntimeKind, RuntimeClient>();
  const stop = () => {
    for (const c of clients.values()) c.reset();
  };
  signal?.addEventListener("abort", stop);
  const ran: { task: SolutionTask; run: Ran; starter: boolean }[] = [];
  try {
    const hasC =
      tasks.some((t) => t.language === "c") &&
      (await getRuntimePacks()).installed.some(
        (p) => p.name === C_PACK_NAME && p.version === C_PACK_VERSION,
      );
    for (const [i, task] of tasks.entries()) {
      signal?.throwIfAborted();
      onProgress?.(i, tasks.length);
      const at = (message: string) => ({ module: task.module_id, task: task.activity_id, message });
      const kind = KINDS[task.language];
      // Students get an extra exercise only when it is proven, so "unknown" is not enough.
      const unproven = task.practice ? report.failed : report.untried;
      if (!task.solution) {
        unproven.push(at("There is no solution in the course’s folder."));
        continue;
      }
      if (!kind || (kind === "c" && !hasC)) {
        report.untried.push(at("The C tools are not installed. Open a C task once to add them."));
        continue;
      }
      const client = clients.get(kind) ?? start(kind);
      clients.set(kind, client);
      const run = await runTask(task, task.solution, client);
      if (run.skip) {
        unproven.push(at(run.skip));
        continue;
      }
      ran.push({ task, run, starter: false });
      if (task.starter) {
        signal?.throwIfAborted();
        ran.push({ task, run: await runTask(task, task.starter, client), starter: true });
      }
    }
    signal?.throwIfAborted();
  } finally {
    signal?.removeEventListener("abort", stop);
    stop();
  }

  const answers: SolutionAnswer[] = [];
  for (const { task, run } of ran)
    if (run.response)
      answers.push({
        module_id: task.module_id,
        activity_id: task.activity_id,
        response: run.response,
      });
  const verdicts = answers.length ? await judgeSolutions(id, answers) : [];
  let next = 0;
  for (const { task, run, starter } of ran) {
    const passed = run.response ? verdicts[next++] === true : run.passed === true;
    const at = { module: task.module_id, task: task.activity_id };
    if (starter) {
      if (passed)
        (task.practice ? report.failed : report.easy).push({
          ...at,
          message: "The starter already passes, so the student has nothing to do.",
        });
      continue;
    }
    report.tried += 1;
    if (!passed)
      report.failed.push({
        ...at,
        message: `The course’s own solution is marked wrong: ${run.why}.`,
      });
  }
  return report;
}
