import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { forwardRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { activityRegistry } from "..";
import type { ActivityView } from "../../ipc/bindings/ActivityView";
import { LessonContext } from "../../markdown/context";
import { RuntimeClient } from "../../runtime/client";
import type { WorkerLike } from "../../runtime/client";
import type { FromWorker, ToWorker } from "../../runtime/protocol";
import { CASE_FILE, evaluateJs } from "../../runtime/regex/cases";
import type { RegexCase } from "../../runtime/regex/cases";
import { TDD_FILE } from "../../runtime/tdd";
import { mockCommands } from "../../test/ipc";
import { NO_PACKS } from "../../test/packs";
import { ActivityHost } from "../ActivityHost";
import type { CodeEditorHandle, CodeEditorProps } from "./CodeEditor";
import { CoderServicesContext } from "./services";
import { NO_MILESTONES } from "../../test/results";

vi.mock("./CodeEditor", () => ({
  CodeEditor: forwardRef<CodeEditorHandle, CodeEditorProps>(function FakeEditor(props, _ref) {
    const [value, setValue] = useState(props.initialCode);
    return (
      <textarea
        aria-label={props.label}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          props.onChange(e.target.value);
        }}
      />
    );
  }),
}));

function client(run: (m: Extract<ToWorker, { type: "run" }>) => string) {
  return new RuntimeClient(() => {
    const w: WorkerLike = {
      onmessage: null,
      onerror: null,
      terminate: () => undefined,
      postMessage: (m: ToWorker) =>
        queueMicrotask(() => {
          const emit = (data: FromWorker) => w.onmessage?.({ data } as MessageEvent<FromWorker>);
          if (m.type === "init") emit({ type: "ready", meta: { engine: "fake", version: "1" } });
          if (m.type !== "run") return;
          emit({ type: "output", id: m.id, stream: "stdout", text: `${run(m)}\n` });
          emit({ type: "run-result", id: m.id, result: { exit_code: 0, check_passed: null } });
        }),
    };
    return w;
  }, "/");
}

const jsRegex = client((m) =>
  JSON.stringify(evaluateJs(JSON.parse(m.request.files?.[CASE_FILE] ?? "{}") as RegexCase)),
);

/** A scripted Python stand-in for the TDD program: correct code adds, strong tests check 2 + 3. */
const tddPython = client((m) => {
  const { impl, tests } = JSON.parse(m.request.files?.[TDD_FILE] ?? "{}") as {
    impl: string;
    tests: string;
  };
  const correct = impl.includes("return a + b");
  if (tests === "HIDDEN")
    return JSON.stringify({ ran: 1, failures: correct ? 0 : 1, errors: 0, report: "" });
  const ran = tests.includes("def test") ? 1 : 0;
  const strong = tests.includes("add(2, 3), 5");
  return JSON.stringify({
    ran,
    failures: ran && strong && !correct ? 1 : 0,
    errors: 0,
    report: "test_sum ... ok",
  });
});

function setup(activity: ActivityView) {
  const submits: Record<string, unknown>[] = [];
  mockCommands({
    submit_attempt: (args) => {
      submits.push(args);
      return {
        outcome: {
          attempt_id: 1,
          status: "scored",
          score: { score: 1, max: 1 },
          passed: true,
          feedback: [],
          xp_awarded: [],
          activity_mastered: false,
        },
        explanations: [],
        milestones: NO_MILESTONES,
        progress: { ...activity.progress, attempts: 1, passed: true },
      };
    },
  });
  const utils = render(
    <QueryClientProvider client={new QueryClient()}>
      <LessonContext.Provider
        value={{ contentId: "py", moduleId: "m1", lessonFiles: {}, onOpenModule: vi.fn() }}
      >
        <CoderServicesContext.Provider
          value={{
            runtime: (kind) => (kind === "regex" ? jsRegex : tddPython),
            runtimeLabel: () => "Test runtime",
            loadDataset: () => Promise.reject(new Error("none")),
            saveDraft: () => Promise.resolve(),
            packs: NO_PACKS,
            loadTddHarness: () =>
              Promise.resolve({
                reference_solution: "def add(a, b):\n    return a + b\n",
                mutants: [{ id: "sub", code: "def add(a, b):\n    return a - b\n" }],
                hidden_tests: "HIDDEN",
              }),
          }}
        >
          <main>
            <ActivityHost
              contentId="py"
              moduleId="m1"
              activity={activity}
              registry={activityRegistry}
              onProgress={vi.fn()}
            />
          </main>
        </CoderServicesContext.Provider>
      </LessonContext.Provider>
    </QueryClientProvider>,
  );
  return { ...utils, submits };
}

const progress = (id: string) => ({
  activity_id: id,
  attempts: 0,
  passed: false,
  mastered: false,
  best_score: null,
  awaiting_review: null,
});

describe("regex activity", () => {
  const RX: ActivityView = {
    id: "rx",
    type: "regex",
    version: 1,
    data: {
      id: "rx",
      type: "regex",
      version: 1,
      prompt: "Match a year and month.",
      flavor: "javascript",
      flags: ["ignore_case"],
      must_match: ["2024-12"],
      must_not_match: ["24-12", ""],
      groups: [{ input: "2024-12", expected: ["2024", "12"] }],
    },
    progress: progress("rx"),
    draft: null,
    earlier_version: false,
  };

  it("checks each case and submits the outcomes", async () => {
    const { container, submits } = setup(RX);
    expect(screen.getByText(/Flags: ignore case/)).toBeInTheDocument();
    expect(screen.getByText("(empty string)")).toBeInTheDocument();
    expect((await axe(container)).violations).toEqual([]);
    const input = screen.getByRole("textbox", { name: /Pattern/ });
    await userEvent.type(input, "(\\d{{4})-(\\d{{2})");
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByText("4 of 4 cases correct.")).toBeInTheDocument();
    await userEvent.clear(input);
    await userEvent.type(input, "\\d+-\\d+");
    await userEvent.click(screen.getByRole("button", { name: "Check pattern" }));
    // `\d+-\d+` also matches "24-12" and captures no groups.
    expect(await screen.findByText("2 of 4 cases correct.")).toBeInTheDocument();
    const groups = screen.getByRole("heading", { name: "Captured groups" }).closest("section");
    if (!groups) throw new Error("no groups section");
    expect(within(groups).getByText("Not correct")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Submit for checking" }));
    await waitFor(() =>
      expect(submits[0]?.response).toEqual({
        kind: "regex_checks",
        pattern: "\\d+-\\d+",
        must_match: [true],
        must_not_match: [false, true],
        groups: [false],
      }),
    );
  });

  it("shows pattern errors", async () => {
    setup(RX);
    await userEvent.type(screen.getByRole("textbox", { name: /Pattern/ }), "(");
    await userEvent.click(screen.getByRole("button", { name: "Check pattern" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Invalid regular expression|Unterminated group/i,
    );
  });
});

describe("tdd activity", () => {
  const TDD: ActivityView = {
    id: "tdd",
    type: "tdd",
    version: 1,
    data: {
      id: "tdd",
      type: "tdd",
      version: 1,
      prompt: "Write tests for add().",
      language: "python",
      specification: "`add(a, b)` returns the sum.",
      starter_tests: "import unittest\n",
      starter_code: "def add(a, b):\n    pass\n",
      mutants: [{ id: "sub", description: "Subtracts instead of adding" }],
    },
    progress: progress("tdd"),
    draft: null,
    earlier_version: false,
  };

  it("walks Red, Green and Refactor, then submits each phase", async () => {
    const { container, submits } = setup(TDD);
    expect(screen.getByRole("heading", { name: "Specification" })).toBeInTheDocument();
    expect((await axe(container)).violations).toEqual([]);

    const tests = screen.getByRole("textbox", { name: "Your tests" });
    await userEvent.type(tests, "def test_zero(): add(0, 0)");
    await userEvent.click(screen.getByRole("button", { name: "Check my tests" }));
    const weak = await screen.findByText("Your tests catch: Subtracts instead of adding");
    expect(weak.closest("li")).toHaveTextContent("No");

    await userEvent.clear(tests);
    await userEvent.type(tests, "def test_sum(): assertEqual(add(2, 3), 5)");
    await userEvent.click(screen.getByRole("button", { name: "Check my tests" }));
    await waitFor(() =>
      expect(
        screen.getByText("Your tests catch: Subtracts instead of adding").closest("li"),
      ).toHaveTextContent("Yes"),
    );
    expect(screen.getByRole("button", { name: "1. Red: write tests, done" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "2. Green: make them pass" }));
    const code = screen.getByRole("textbox", { name: "Your implementation" });
    await userEvent.clear(code);
    await userEvent.type(code, "def add(a, b): return a + b");
    await userEvent.click(screen.getByRole("button", { name: "Check implementation" }));
    await waitFor(() =>
      expect(screen.getByText("Your tests pass").closest("li")).toHaveTextContent("Yes"),
    );

    await userEvent.click(screen.getByRole("button", { name: "3. Refactor" }));
    const again = screen.getByRole("textbox", { name: "Your implementation" });
    expect(again).toHaveValue("def add(a, b): return a + b");
    await userEvent.clear(again);
    await userEvent.type(again, "def add(a, b):{Enter}    return a + b");
    await userEvent.click(screen.getByRole("button", { name: "Check refactor" }));
    await waitFor(() =>
      expect(
        screen.getByText("The code changed and the tests still pass").closest("li"),
      ).toHaveTextContent("Yes"),
    );

    await userEvent.click(screen.getByRole("button", { name: "Submit all steps for checking" }));
    await waitFor(() =>
      expect(submits[0]?.response).toEqual({
        kind: "tdd_phases",
        red: true,
        green: true,
        refactor: true,
      }),
    );
  });

  it("does not count Refactor without a passing Green first", async () => {
    const { submits } = setup(TDD);
    await userEvent.click(screen.getByRole("button", { name: "3. Refactor" }));
    expect(screen.getByText("Pass the Green step first; then refactor.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Submit all steps for checking" }));
    await waitFor(() =>
      expect(submits[0]?.response).toEqual({
        kind: "tdd_phases",
        red: false,
        green: false,
        refactor: false,
      }),
    );
  });
});
