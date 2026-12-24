import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import type { ActivityProgress } from "../ipc/bindings/ActivityProgress";
import type { ActivityView } from "../ipc/bindings/ActivityView";
import type { AttemptResult } from "../ipc/bindings/AttemptResult";
import { LessonContext } from "../markdown/context";
import { mockCommands } from "../test/ipc";
import { activityRegistry } from ".";
import { ActivityHost } from "./ActivityHost";
import { NO_MILESTONES } from "../test/results";
import { chooseOption } from "../test/select";

function progress(id: string, extra: Partial<ActivityProgress> = {}): ActivityProgress {
  return {
    activity_id: id,
    attempts: 0,
    passed: false,
    mastered: false,
    best_score: null,
    awaiting_review: null,
    ...extra,
  };
}

function view(
  type: string,
  data: Record<string, unknown>,
  extra: Partial<ActivityProgress> = {},
): ActivityView {
  const id = String(data.id);
  return {
    id,
    type,
    version: 1,
    data: { type, version: 1, ...data },
    progress: progress(id, extra),
    draft: null,
    earlier_version: false,
  };
}

function result(
  passed: boolean,
  feedback: { item: string; correct: boolean }[],
  extra: Partial<AttemptResult> = {},
): AttemptResult {
  return {
    outcome: {
      attempt_id: 1,
      status: "scored",
      score: { score: feedback.filter((f) => f.correct).length, max: Math.max(1, feedback.length) },
      passed,
      feedback,
      xp_awarded: passed ? [{ reason: "first_pass", amount: 29 }] : [],
      activity_mastered: false,
    },
    explanations: [],
    milestones: NO_MILESTONES,
    progress: progress("a", { attempts: 1, passed }),
    ...extra,
  };
}

function host(activity: ActivityView, onNext?: () => void) {
  const client = new QueryClient();
  const onProgress = vi.fn();
  const utils = render(
    <QueryClientProvider client={client}>
      <LessonContext.Provider
        value={{ contentId: "py", moduleId: "m1", lessonFiles: {}, onOpenModule: vi.fn() }}
      >
        <main>
          <ActivityHost
            contentId="py"
            moduleId="m1"
            activity={activity}
            registry={activityRegistry}
            onProgress={onProgress}
            onNext={onNext}
          />
        </main>
      </LessonContext.Provider>
    </QueryClientProvider>,
  );
  return { ...utils, onProgress };
}

const MC = view("multiple-choice", {
  id: "mc-1",
  title: "Valid names",
  prompt: "Which is a valid name?",
  hints: ["Names cannot start with a digit.", "Try `total`."],
  options: [
    { id: "a", text: "`total`" },
    { id: "b", text: "`1total`" },
  ],
});

describe("ActivityHost", () => {
  it("multiple choice: wrong then right, keyboard only, with hints counted", async () => {
    const calls: Record<string, unknown>[] = [];
    let attempt = 0;
    mockCommands({
      submit_attempt: (args) => {
        calls.push(args);
        attempt += 1;
        return attempt === 1
          ? result(false, [{ item: "b", correct: false }])
          : result(true, [{ item: "a", correct: true }], {
              explanations: ["Names start with a letter."],
            });
      },
    });
    const { container, onProgress } = host(MC);
    expect(screen.getByRole("heading", { name: "Valid names" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check answer" })).toBeDisabled();
    expect(
      screen.getByText(/takes 10% off the points you get for passing this task/),
    ).toBeInTheDocument();
    expect((await axe(container)).violations).toEqual([]);

    await userEvent.click(screen.getByRole("button", { name: "Show hint 1 of 2" }));
    expect(screen.getByText("Names cannot start with a digit.")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("radio", { name: "1total" }));
    await userEvent.click(screen.getByRole("button", { name: "Check answer" }));
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent("Not yet");
    expect(screen.getByText("Not correct")).toBeInTheDocument();
    // The chosen tile is marked in words and by its border, never color alone.
    const wrongTile = screen.getByRole("radio", { name: "1total" }).closest(".choice-tile");
    expect(wrongTile).toHaveClass("is-wrong");
    expect(wrongTile).toHaveTextContent("B");
    expect(screen.getByText("Multiple choice")).toBeInTheDocument();
    expect(screen.queryByText("Names start with a letter.")).toBeNull();
    expect(calls[0]).toMatchObject({
      contentId: "py",
      moduleId: "m1",
      activityId: "mc-1",
      response: { kind: "choice", selected: "b" },
      hintsUsed: 1,
    });
    expect(typeof calls[0]?.startedAt).toBe("string");
    expect(onProgress).toHaveBeenCalledTimes(1);
    expect((await axe(container)).violations).toEqual([]);

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByRole("radio", { name: "1total" })).not.toBeChecked();
    await userEvent.click(screen.getByRole("radio", { name: "total" }));
    await userEvent.click(screen.getByRole("button", { name: "Check answer" }));
    expect(await screen.findByText("Correct", { selector: "h3" })).toBeInTheDocument();
    expect(screen.getByText("+29 XP")).toBeInTheDocument();
    expect(screen.getByText(/You got it right\./)).toBeInTheDocument();
    expect(screen.getByText("Names start with a letter.")).toBeInTheDocument();
  });

  it("shows no earlier-version note for an unchanged activity", () => {
    host(MC);
    expect(screen.queryByText(/earlier version are kept/)).not.toBeInTheDocument();
  });

  it("shows the earlier-version note after a course update", () => {
    host({ ...MC, earlier_version: true });
    expect(screen.getByRole("note")).toHaveTextContent(
      /Your attempts on the earlier version are kept and still count/,
    );
  });

  it("can be completed with the keyboard alone", async () => {
    const calls: Record<string, unknown>[] = [];
    mockCommands({
      submit_attempt: (args) => (calls.push(args), result(true, [{ item: "a", correct: true }])),
    });
    host(MC);
    await userEvent.tab();
    expect(screen.getByRole("radio", { name: "total" })).toHaveFocus();
    await userEvent.keyboard(" ");
    expect(screen.getByRole("radio", { name: "total" })).toBeChecked();
    // A radio group is one tab stop.
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Show hint 1 of 2" })).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Check answer" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByRole("heading", { name: /Correct/ })).toHaveFocus();
    expect(calls[0]?.hintsUsed).toBe(0);
  });

  it("checks the answer with Ctrl+Enter, and not before there is one", async () => {
    const calls: Record<string, unknown>[] = [];
    mockCommands({
      submit_attempt: (args) => (calls.push(args), result(true, [{ item: "a", correct: true }])),
    });
    host(MC);
    expect(screen.getByRole("button", { name: "Check answer" })).toHaveAttribute(
      "aria-keyshortcuts",
      "Control+Enter",
    );
    await userEvent.tab();
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    expect(calls).toHaveLength(0);
    await userEvent.keyboard(" ");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    expect(await screen.findByRole("heading", { name: /Correct/ })).toBeInTheDocument();
    expect(calls).toHaveLength(1);
  });

  it("never runs the code a learner is asked about (critique F3)", () => {
    host(
      view("predict-output", {
        id: "p-1",
        title: "Predict",
        prompt: "What does this print?\n\n```python\nprint(1 + 1)\n```",
        language: "python",
        code: "print(2 * 3)",
      }),
    );
    // Neither the code to predict nor code in the prompt can be run or stepped through.
    expect(screen.queryByRole("button", { name: /Try it/ })).toBeNull();
    expect(screen.getAllByRole("button", { name: /Copy/ }).length).toBeGreaterThan(0);
  });

  it("keeps the answer and explains when saving fails", async () => {
    mockCommands({
      submit_attempt: () => {
        throw { code: "storage_unavailable", message: "The progress database could not be opened" };
      },
    });
    host(MC);
    await userEvent.click(screen.getByRole("radio", { name: "total" }));
    await userEvent.click(screen.getByRole("button", { name: "Check answer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be opened");
    expect(screen.getByRole("radio", { name: "total" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Check answer" })).toBeEnabled();
  });

  it("multi-select sends the chosen options in authored order", async () => {
    const calls: Record<string, unknown>[] = [];
    mockCommands({ submit_attempt: (args) => (calls.push(args), result(true, [])) });
    host(
      view("multi-select", {
        id: "ms",
        prompt: "Select the numbers.",
        options: [
          { id: "a", text: "1" },
          { id: "b", text: "x" },
          { id: "c", text: "2" },
        ],
      }),
    );
    await userEvent.click(screen.getByRole("checkbox", { name: "2" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "1" }));
    await userEvent.click(screen.getByRole("button", { name: "Check answer" }));
    await waitFor(() =>
      expect(calls[0]?.response).toEqual({ kind: "multi_choice", selected: ["a", "c"] }),
    );
  });

  it("fill-blanks needs every blank and marks each one", async () => {
    const calls: Record<string, unknown>[] = [];
    mockCommands({
      submit_attempt: (args) => (
        calls.push(args),
        result(false, [
          { item: "op", correct: false },
          { item: "n", correct: true },
        ])
      ),
    });
    host(
      view("fill-blanks", {
        id: "fb",
        prompt: "Complete it.",
        template: "x {{op}} {{n}}",
        blanks: [{ id: "op" }, { id: "n" }],
      }),
    );
    await userEvent.type(screen.getByRole("textbox", { name: "Blank 1 of 2" }), "==");
    expect(screen.getByRole("button", { name: "Check answer" })).toBeDisabled();
    await userEvent.type(screen.getByRole("textbox", { name: "Blank 2 of 2" }), "1");
    await userEvent.click(screen.getByRole("button", { name: "Check answer" }));
    await screen.findByRole("status");
    expect(calls[0]?.response).toEqual({ kind: "blanks", answers: { op: "==", n: "1" } });
    expect(screen.getByText("Not correct")).toBeInTheDocument();
    expect(screen.getByText("Correct")).toBeInTheDocument();
  });

  it("matching uses a labelled select per item", async () => {
    const calls: Record<string, unknown>[] = [];
    mockCommands({ submit_attempt: (args) => (calls.push(args), result(true, [])) });
    const { container } = host(
      view("matching", {
        id: "m",
        prompt: "Match the pairs.",
        left: [
          { id: "l1", text: "int" },
          { id: "l2", text: "str" },
        ],
        right: [
          { id: "r2", text: "'a'" },
          { id: "r1", text: "1" },
        ],
      }),
    );
    expect((await axe(container)).violations).toEqual([]);
    await chooseOption("int", "B");
    expect(screen.getByRole("button", { name: "Check answer" })).toBeDisabled();
    await chooseOption("str", "A");
    await userEvent.click(screen.getByRole("button", { name: "Check answer" }));
    await waitFor(() =>
      expect(calls[0]?.response).toEqual({
        kind: "pairs",
        pairs: [
          { left: "l1", right: "r1" },
          { left: "l2", right: "r2" },
        ],
      }),
    );
  });

  it("ordering moves items with keyboard shortcuts and announces each move", async () => {
    const calls: Record<string, unknown>[] = [];
    mockCommands({ submit_attempt: (args) => (calls.push(args), result(true, [])) });
    host(
      view("ordering", {
        id: "o",
        prompt: "Order the steps.",
        items: [
          { id: "i2", text: "Compute" },
          { id: "i1", text: "Read" },
          { id: "i3", text: "Print" },
        ],
      }),
    );
    const handle = screen.getByRole("button", { name: /Reorder: Read/ });
    handle.focus();
    await userEvent.keyboard("{ArrowUp}");
    expect(screen.getByText("Read moved to position 1 of 3.")).toBeInTheDocument();
    // Focus follows the moved item so keyboard users can keep moving it.
    expect(screen.getByRole("button", { name: /Reorder: Read, position 1/ })).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Check answer" }));
    await waitFor(() =>
      expect(calls[0]?.response).toEqual({ kind: "order", order: ["i1", "i2", "i3"] }),
    );
  });

  it("ordering drags directly across several rows without native data transfers", async () => {
    const calls: Record<string, unknown>[] = [];
    mockCommands({ submit_attempt: (args) => (calls.push(args), result(true, [])) });
    const { container } = host(
      view("ordering", {
        id: "o",
        prompt: "Order the steps.",
        items: [
          { id: "a", text: "Print" },
          { id: "b", text: "Read" },
          { id: "c", text: "Compute" },
        ],
      }),
    );
    const list = container.querySelector("ol.ordering");
    if (!list) throw new Error("Missing ordering list");
    vi.spyOn(list, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 300, 150));
    Array.from(list.children).forEach((row, i) => {
      vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(0, i * 50, 300, 50));
    });
    const handle = screen.getByRole("button", { name: /Reorder: Print/ });
    fireEvent.pointerDown(handle, {
      pointerId: 1,
      isPrimary: true,
      button: 0,
      clientX: 20,
      clientY: 25,
    });
    fireEvent.pointerMove(handle, { pointerId: 1, isPrimary: true, clientX: 20, clientY: 125 });
    expect(list.children[2]).toHaveClass("order-drop-after");
    fireEvent.pointerUp(handle, { pointerId: 1, isPrimary: true, clientX: 20, clientY: 125 });
    expect(screen.getByRole("button", { name: /Reorder: Print, position 3/ })).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Check answer" }));
    await waitFor(() =>
      expect(calls[0]?.response).toEqual({ kind: "order", order: ["b", "c", "a"] }),
    );
    expect(screen.getByRole("button", { name: /Reorder: Print/ })).toBeDisabled();
  });

  it("ordering supports click-to-place and cancellation", async () => {
    mockCommands({});
    const { container } = host(
      view("ordering", {
        id: "o",
        prompt: "Order the steps.",
        items: [
          { id: "a", text: "Print" },
          { id: "b", text: "Read" },
          { id: "c", text: "Compute" },
        ],
      }),
    );
    expect((await axe(container)).violations).toEqual([]);
    const handle = screen.getByRole("button", { name: /Reorder: Print/ });
    await userEvent.click(handle);
    expect(handle).toHaveAttribute("aria-pressed", "true");
    await userEvent.keyboard("{Escape}");
    expect(handle).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(handle);
    await userEvent.click(screen.getByRole("button", { name: /Reorder: Compute/ }));
    expect(screen.getByRole("button", { name: /Reorder: Print, position 3/ })).toHaveFocus();
  });

  it("ordering keeps the indentation of lines of code", async () => {
    mockCommands({});
    const { container } = host(
      view("ordering", {
        id: "o",
        prompt: "Put the countdown in order.",
        items: [
          { id: "a", text: "    print(count)" },
          { id: "b", text: "while count > 0:" },
          { id: "c", text: "    count = count - 1" },
        ],
      }),
    );
    const lines = [...container.querySelectorAll("code.order-code")].map((c) => c.textContent);
    expect(lines).toEqual(["    print(count)", "while count > 0:", "    count = count - 1"]);
    // Screen readers hear the indentation instead of four silent spaces.
    expect(
      screen.getByRole("button", { name: /Reorder: print\(count\) \(indented 4 spaces\)/ }),
    ).toBeInTheDocument();
    screen.getByRole("button", { name: /Reorder: while count > 0:/ }).focus();
    await userEvent.keyboard("{Home}");
    expect(screen.getByText("while count > 0: moved to position 1 of 3.")).toBeInTheDocument();
  });

  it("predict-output shows the code without running it", async () => {
    const calls: Record<string, unknown>[] = [];
    mockCommands({
      submit_attempt: (args) => (
        calls.push(args),
        result(true, [{ item: "output", correct: true }])
      ),
    });
    host(
      view("predict-output", {
        id: "p",
        prompt: "Predict.",
        language: "python",
        code: "print(2 + 3)",
        stdin: "7",
      }),
    );
    expect(
      screen.getByText((_, el) => el?.tagName === "CODE" && el.textContent === "print(2 + 3)"),
    ).toBeInTheDocument();
    expect(screen.getByText("7")).toBeInTheDocument();
    // The field says how to write several lines and how the answer is compared (F32).
    expect(screen.getByRole("textbox", { name: "What it prints" })).toHaveAccessibleDescription(
      "Put each line it prints on its own line, in order. Spaces and blank lines at the very start or end don't matter.",
    );
    await userEvent.type(screen.getByRole("textbox", { name: "What it prints" }), "5");
    await userEvent.click(screen.getByRole("button", { name: "Check answer" }));
    await waitFor(() =>
      expect(calls[0]?.response).toEqual({ kind: "predicted_output", output: "5" }),
    );
  });

  it("short answer is saved, then self-reviewed against the rubric", async () => {
    const calls: [string, Record<string, unknown>][] = [];
    mockCommands({
      submit_attempt: (args) => {
        calls.push(["submit", args]);
        return {
          ...result(false, []),
          outcome: {
            ...result(false, []).outcome,
            attempt_id: 7,
            status: "needs_review",
            score: null,
          },
        };
      },
      record_self_review: (args) => {
        calls.push(["review", args]);
        return {
          ...result(true, []),
          outcome: {
            ...result(true, []).outcome,
            attempt_id: 7,
            status: "needs_review",
            score: { score: 1, max: 2 },
          },
        };
      },
    });
    const { container } = host(
      view("short-answer", {
        id: "sa",
        prompt: "Explain a variable.",
        response_guidance: "Use one sentence.",
        max_length: 200,
        rubric: [
          { id: "r1", criterion: "Mentions a name" },
          { id: "r2", criterion: "Mentions a value" },
        ],
      }),
    );
    expect(screen.getByText("Use one sentence.")).toBeInTheDocument();
    await userEvent.type(
      screen.getByRole("textbox", { name: "Your answer" }),
      "A name for a value.",
    );
    expect(screen.getByText("19 of 200 characters")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Check answer" }));
    const heading = await screen.findByRole("heading", { name: "Review your answer" });
    expect(heading).toHaveFocus();
    expect((await axe(container)).violations).toEqual([]);
    await userEvent.click(screen.getByRole("checkbox", { name: "Mentions a name" }));
    await userEvent.click(screen.getByRole("button", { name: "Finish self-review" }));
    expect(
      await screen.findByText("Checked by you. Your trainer will look at it too."),
    ).toBeInTheDocument();
    expect(screen.getByText("You ticked 1 of 2 points your answer does.")).toBeInTheDocument();
    expect(calls[1]).toEqual([
      "review",
      { contentId: "py", moduleId: "m1", activityId: "sa", attemptId: 7, met: ["r1"] },
    ]);
  });

  it("resumes a pending self-review", () => {
    mockCommands({});
    host(
      view(
        "practical-task",
        {
          id: "pt",
          prompt: "Build it.",
          instructions: "Write a calculator.",
          deliverable: { kind: "code", language: "python" },
          rubric: [{ id: "r1", criterion: "Adds numbers", points: 5 }],
        },
        { attempts: 1, awaiting_review: 3 },
      ),
    );
    expect(screen.getByRole("heading", { name: "Review your answer" })).toBeInTheDocument();
    expect(screen.getByText("(5 points)")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("shows a visible compatibility error for unknown or malformed activities", () => {
    mockCommands({});
    host(view("code-editor", { id: "c", prompt: "Write code." }));
    const note = screen.getByRole("note", { name: "Activity not available" });
    expect(note).toHaveTextContent("activity:code-editor@1");
    expect(screen.queryByRole("button", { name: "Check answer" })).toBeNull();
  });

  it("flags data that does not fit its renderer", () => {
    mockCommands({});
    host(view("multiple-choice", { id: "bad", prompt: "Broken", options: "nope" }));
    expect(screen.getByRole("note", { name: "Activity not available" })).toHaveTextContent(
      "doesn't match",
    );
  });

  it("offers the next activity after a result", async () => {
    mockCommands({ submit_attempt: () => result(true, [{ item: "a", correct: true }]) });
    const next = vi.fn();
    host(MC, next);
    await userEvent.click(screen.getByRole("radio", { name: "total" }));
    await userEvent.click(screen.getByRole("button", { name: "Check answer" }));
    const status = await screen.findByRole("status");
    expect(within(status).getByText("+29 XP")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Next activity" }));
    expect(next).toHaveBeenCalled();
  });
});
