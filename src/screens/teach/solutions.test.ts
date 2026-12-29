// @vitest-environment node
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { loadPyodide } from "pyodide";
import initSqlJs from "sql.js";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SolutionAnswer } from "../../ipc/bindings/SolutionAnswer";
import type { SolutionTask } from "../../ipc/bindings/SolutionTask";
import { RuntimeClient, type WorkerLike } from "../../runtime/client";
import type { FromWorker, RuntimeKind, ToWorker } from "../../runtime/protocol";
import { createPythonEngine, type PythonEngine } from "../../runtime/python/engine";
import { createSqlEngine, type SqlEngine } from "../../runtime/sql/engine";
import { trySolutions } from "./solutions";

const ipc = vi.hoisted(() => ({
  draftSolutions: vi.fn(),
  judgeSolutions: vi.fn(),
  getRuntimePacks: vi.fn(),
}));
vi.mock("../../ipc/commands", () => ipc);

let py: PythonEngine;
let sql: SqlEngine;
beforeAll(async () => {
  const require = createRequire(import.meta.url);
  py = createPythonEngine(
    await loadPyodide({ indexURL: dirname(require.resolve("pyodide/package.json")) }),
  );
  sql = createSqlEngine(await initSqlJs(), "test");
}, 120_000);

/** The real engines behind the real client, without a separate worker. */
function start(kind: RuntimeKind): RuntimeClient {
  return new RuntimeClient(() => {
    const send = (data: FromWorker) =>
      queueMicrotask(() => worker.onmessage?.({ data } as MessageEvent<FromWorker>));
    const worker: WorkerLike = {
      onmessage: null,
      onerror: null,
      terminate: () => undefined,
      postMessage: (m: ToWorker) => {
        if (m.type === "init") send({ type: "ready", meta: { engine: kind, version: "1" } });
        else if (m.type === "query")
          send({ type: "query-result", id: m.id, result: sql.query(m.request) });
        else if (m.type === "run") {
          const engine = kind === "sql" ? sql : py;
          const result = engine.run(m.request, (stream, text) =>
            send({ type: "output", id: m.id, stream, text }),
          );
          send({ type: "run-result", id: m.id, result });
        }
      },
    };
    return worker;
  }, "/runtimes/test/");
}

const task = (id: string, data: object, over: Partial<SolutionTask> = {}): SolutionTask => ({
  module_id: "m1",
  activity_id: id,
  language: "python",
  data: { id, ...data },
  entry: "main.py",
  solution: null,
  starter: null,
  dataset: null,
  practice: false,
  ...over,
});
const main = (code: string) => ({ "main.py": code });
const prints = (stdout: string) => ({
  type: "code-editor",
  tests: [{ id: "t1", name: "Prints it", expected: { stdout } }],
});

/** Stands in for Rust's scoring, which has its own tests. */
function judge(tasks: SolutionTask[]) {
  return (_: string, answers: SolutionAnswer[]) =>
    answers.map(({ activity_id, response }) => {
      const data = tasks.find((t) => t.activity_id === activity_id)?.data as {
        expected_output?: string;
        expected?: { rows: unknown };
        tests?: { expected: { stdout?: string } }[];
      };
      if (response.kind === "predicted_output")
        return response.output.trim() === data.expected_output;
      if (response.kind === "query_result")
        return JSON.stringify(response.rows) === JSON.stringify(data.expected?.rows);
      if (response.kind !== "test_run") return false;
      return response.results.every((r, i) => {
        const wanted = data.tests?.[i]?.expected.stdout;
        return r.check_passed !== false && (!wanted || r.stdout.trim() === wanted);
      });
    });
}

async function report(tasks: SolutionTask[]) {
  ipc.draftSolutions.mockResolvedValue(tasks);
  ipc.judgeSolutions.mockImplementation(judge(tasks));
  return trySolutions("d1", { start });
}

beforeEach(() => {
  vi.clearAllMocks();
  ipc.getRuntimePacks.mockResolvedValue({ configured: true, installed: [] });
});

describe("trying the solutions", () => {
  it("accepts an extra exercise only when it is proven", async () => {
    const extra = (id: string, code: string | null, starter = "print()") =>
      task(id, prints("6"), {
        solution: code === null ? null : main(code),
        starter: main(starter),
        practice: true,
      });
    const tasks = [
      extra("good", "print(6)"),
      extra("none", null),
      extra("package", "import missing_package"),
      extra("easy", "print(6)", "print(6)"),
      task("level", prints("6"), { solution: main("print(5)") }),
    ];
    const r = await report(tasks);
    expect(r.failed.map((f) => f.task).sort()).toEqual(["easy", "level", "none", "package"]);
    expect([r.easy, r.untried]).toEqual([[], []]);
    // On its own, without the course's other tasks.
    const only = await trySolutions("d1", { start, practiceOnly: true });
    expect(only.failed.map((f) => f.task).sort()).toEqual(["easy", "none", "package"]);
  });

  it("finds an expected output that the course's own solution does not give", async () => {
    const r = await report([
      task("right", prints("6"), { solution: main("print(2 * 3)"), starter: main("print()") }),
      task("wrong", prints("7"), { solution: main("print(2 * 3)") }),
    ]);
    expect(r.tried).toBe(2);
    expect(r.easy).toEqual([]);
    expect(r.failed).toEqual([
      {
        module: "m1",
        task: "wrong",
        message:
          "The course’s own solution is marked wrong: the test “Prints it” fails: it printed “6”, expected “7”.",
      },
    ]);
  });

  it("uses the message of a failed check, and finds a starter that already passes", async () => {
    const checked = (check: string) => ({
      type: "code-editor",
      tests: [{ id: "t1", name: "Adds", expected: {}, check }],
    });
    const add = main("def add(a, b):\n    return a + b\n");
    const r = await report([
      task("bad", checked("assert add(1, 1) == 3, 'should be 3'"), { solution: add }),
      task("easy", checked("assert add(1, 1) == 2"), { solution: add, starter: add }),
    ]);
    expect(r.failed.map((p) => p.task)).toEqual(["bad"]);
    expect(r.failed[0]?.message).toContain("should be 3");
    expect(r.easy.map((p) => p.task)).toEqual(["easy"]);
  });

  it("runs predictions, queries, projects and TDD", async () => {
    const shop = "CREATE TABLE t (n INTEGER); INSERT INTO t VALUES (1), (2);";
    const tests = (n: number) =>
      `import unittest\nfrom solution import f\nclass T(unittest.TestCase):\n    def test_f(self):\n        self.assertEqual(f(), ${String(n)})\n`;
    const f = main("def f():\n    return 1\n");
    const query = { language: "sql", entry: "main.sql", dataset: shop };
    const select = { "main.sql": "SELECT n FROM t WHERE n > 1" };
    const r = await report([
      task(
        "p-ok",
        { type: "predict-output", expected_output: "23" },
        { solution: main("print('2' + '3')") },
      ),
      task(
        "p-bad",
        { type: "predict-output", expected_output: "5" },
        { solution: main("print('2' + '3')") },
      ),
      task(
        "q-ok",
        { type: "sql-query", expected: { rows: [[2]] } },
        { ...query, solution: select },
      ),
      task(
        "q-bad",
        { type: "sql-query", expected: { rows: [[1]] } },
        { ...query, solution: select },
      ),
      task(
        "project",
        { ...prints("hi"), type: "project-step" },
        {
          entry: "app.py",
          solution: { "app.py": "import part\nprint(part.x)", "part.py": "x = 'hi'" },
        },
      ),
      task("tdd-ok", { type: "tdd", hidden_tests: tests(1) }, { solution: f }),
      task("tdd-bad", { type: "tdd", hidden_tests: tests(2) }, { solution: f }),
    ]);
    expect(r.failed.map((p) => p.task)).toEqual(["p-bad", "q-bad", "tdd-bad"]);
    expect(r.tried).toBe(7);
  });

  it("does not call a task wrong when it could not be tried", async () => {
    const r = await report([
      task("none", prints("1")),
      task("c", prints("1"), { language: "c", entry: "main.c", solution: { "main.c": "" } }),
      task("package", prints("1"), { solution: main("import flask_not_here") }),
      task(
        "error",
        { type: "predict-output", expected_output: "ZeroDivisionError" },
        { solution: main("1 / 0") },
      ),
    ]);
    expect(r.failed).toEqual([]);
    expect(r.tried).toBe(0);
    expect(r.untried.map((p) => p.task)).toEqual(["none", "c", "package", "error"]);
    expect(ipc.judgeSolutions).not.toHaveBeenCalled();
  });

  it("stops when the teacher leaves", async () => {
    const stop = new AbortController();
    ipc.draftSolutions.mockResolvedValue([
      task("a", prints("1"), { solution: main("print(1)") }),
      task("b", prints("1"), { solution: main("print(1)") }),
    ]);
    const seen: number[] = [];
    const onProgress = (done: number) => {
      seen.push(done);
      if (done === 1) stop.abort();
    };
    await expect(trySolutions("d1", { start, signal: stop.signal, onProgress })).rejects.toThrow();
    expect(seen).toEqual([0, 1]);
    expect(ipc.judgeSolutions).not.toHaveBeenCalled();
  });
});
