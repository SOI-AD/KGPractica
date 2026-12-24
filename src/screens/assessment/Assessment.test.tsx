import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import type { AssessmentResult } from "../../ipc/bindings/AssessmentResult";
import type { AssessmentView } from "../../ipc/bindings/AssessmentView";
import type { SessionView } from "../../ipc/bindings/SessionView";
import { mockCommands } from "../../test/ipc";
import type { Handler } from "../../test/ipc";
import { NO_MILESTONES } from "../../test/results";
import { AssessmentScreen, Timer } from "./AssessmentScreen";

const progress = (id: string) => ({
  activity_id: id,
  attempts: 0,
  passed: false,
  mastered: false,
  best_score: null,
  awaiting_review: null,
});

function mc(id: string, prompt: string) {
  return {
    activity: {
      id,
      type: "multiple-choice",
      version: 1,
      data: {
        id,
        type: "multiple-choice",
        version: 1,
        prompt,
        options: [
          { id: "a", text: "Yes" },
          { id: "b", text: "No" },
        ],
      },
      progress: progress(id),
      draft: null,
      earlier_version: false,
    },
    points: 10,
    required: true,
    response: null,
    awaiting_review: null,
  };
}

const SESSION: SessionView = {
  session_id: 7,
  started_at: "2026-12-14T10:00:00Z",
  deadline: null,
  multiplier_percent: 100,
  questions: [mc("q1", "Is 2 even?"), mc("q2", "Is 3 even?")],
};

function intro(extra: Partial<AssessmentView> = {}): AssessmentView {
  return {
    module_id: "m1",
    assessment_id: "a1",
    title: "Basics checkpoint",
    description: "Check your understanding.",
    question_count: 2,
    passing_percent: 70,
    time_limit_minutes: 20,
    effective_limit_seconds: 1800,
    multiplier_percent: 150,
    attempt_limit: 3,
    attempts_used: 1,
    best_percent: 50,
    can_start: true,
    blocked_reason: null,
    session: null,
    history: [
      {
        session_id: 1,
        started_at: "2026-12-13T09:00:00Z",
        status: "expired",
        percent: 50,
        voided: false,
      },
    ],
    expired_result: null,
    ...extra,
  };
}

const RESULT: AssessmentResult = {
  session_id: 7,
  expired: false,
  earned: 1000,
  total: 2000,
  percent: 50,
  passed: false,
  questions: [
    {
      activity_id: "q1",
      title: "q1",
      points: 10,
      earned: 1000,
      answered: true,
      self_reviewed: false,
      feedback: [{ item: "a", correct: true }],
    },
    {
      activity_id: "q2",
      title: "q2",
      points: 10,
      earned: 0,
      answered: false,
      self_reviewed: false,
      feedback: [],
    },
  ],
  milestones: NO_MILESTONES,
};

function setup(handlers: Record<string, Handler>) {
  const calls: [string, Record<string, unknown>][] = [];
  const wrapped = Object.fromEntries(
    Object.entries(handlers).map(([k, h]) => [
      k,
      (args: Record<string, unknown>) => (calls.push([k, args]), h(args)),
    ]),
  );
  mockCommands(wrapped);
  const utils = render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={["/assessment/m1"]}>
        <Routes>
          <Route path="/assessment/:moduleId" element={<AssessmentScreen contentId="py" />} />
          <Route path="/course" element={<p>Course page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...utils, calls };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("Assessment screen", () => {
  it("explains the assessment, including the accommodation, before starting", async () => {
    const { container } = setup({ get_assessment: () => intro() });
    expect(
      await screen.findByRole("heading", { level: 1, name: "Basics checkpoint" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("30 minutes (20 minutes with your 1.5× time accommodation)"),
    ).toBeInTheDocument();
    expect(screen.getByText("1 used of 3")).toBeInTheDocument();
    expect(screen.getByText("70% or more")).toBeInTheDocument();
    expect(screen.getByText(/Your answers save as you go/)).toBeInTheDocument();
    expect(screen.getByText(/keeps going even if KGPractica closes/)).toHaveTextContent(
      "Every answer you gave is kept and counts, even if time runs out.",
    );
    await userEvent.click(screen.getByText("Earlier attempts (1)"));
    expect(screen.getByRole("row", { name: /50% Time ran out/ })).toBeInTheDocument();
    expect((await axe(container)).violations).toEqual([]);
  });

  it("says the result in words and warns before the last try", async () => {
    setup({ get_assessment: () => intro({ attempts_used: 2 }) });
    expect(
      await screen.findByText("Not passed yet: your best is 50%, and 70% passes."),
    ).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent("This is your last try.");
  });

  it("won't start before the levels are done, and says why", async () => {
    setup({
      get_assessment: () =>
        intro({
          can_start: false,
          blocked_reason:
            "Finish every level in this module first. The checkpoint opens after the last one.",
        }),
    });
    expect(await screen.findByText(/Finish every level in this module first/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start the checkpoint" })).toBeNull();
  });

  it("asks before starting the timer, then saves answers without revealing them", async () => {
    const { calls } = setup({
      get_assessment: () => intro(),
      start_assessment: () => SESSION,
      save_assessment_answer: () => ({ attempt_id: 11, needs_review: false }),
      finish_assessment: () => RESULT,
    });
    await userEvent.click(await screen.findByRole("button", { name: "Start the checkpoint" }));
    const dialog = screen.getByRole("dialog", { name: "Start the timer?" });
    expect(dialog).toHaveTextContent("You will have 30 minutes");
    // The safe choice has focus, so Enter never starts the timer by accident.
    expect(within(dialog).getByRole("button", { name: "Not yet" })).toHaveFocus();
    await userEvent.click(within(dialog).getByRole("button", { name: "Start now" }));

    expect(await screen.findByText("Is 2 even?")).toBeInTheDocument();
    expect(screen.getByText("Question 1 of 2 · 0 answered")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /hint/i })).toBeNull();
    // No Save button: choosing saves.
    expect(screen.queryByRole("button", { name: /Save answer/ })).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: "Yes" }));
    expect(
      await screen.findByText("Saved. You can change it until you finish."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Correct")).toBeNull();
    expect(screen.queryByText("Not correct")).toBeNull();
    expect(screen.getByRole("button", { name: "1, answered" })).toBeInTheDocument();
    expect(calls.find(([c]) => c === "save_assessment_answer")?.[1]).toEqual({
      contentId: "py",
      moduleId: "m1",
      sessionId: 7,
      activityId: "q1",
      response: { kind: "choice", selected: "a" },
    });

    // Next is the main action until the last question; there, Finish says what is unanswered.
    expect(screen.getByRole("button", { name: "Next question" })).toHaveClass("btn-primary");
    expect(screen.getByRole("button", { name: "Finish the checkpoint" })).not.toHaveClass(
      "btn-primary",
    );
    await userEvent.click(screen.getByRole("button", { name: "Next question" }));
    expect(screen.getByText("Is 3 even?")).toBeVisible();
    expect(screen.getByText("Is 2 even?")).not.toBeVisible();
    // Going back shows the choice that was made; moving never loses it.
    await userEvent.click(screen.getByRole("button", { name: "Previous question" }));
    expect(screen.getByRole("radio", { name: "Yes" })).toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Next question" }));
    expect(screen.queryByRole("button", { name: "Next question" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Finish (1 not answered)" }));
    const confirm = screen.getByRole("dialog", { name: "Finish the checkpoint?" });
    expect(confirm).toHaveTextContent("1 question has no saved answer and will score 0.");
    await userEvent.click(within(confirm).getByRole("button", { name: "Finish and hand in" }));

    const result = await screen.findByRole("heading", { name: /Not passed yet/ });
    expect(result).toHaveFocus();
    expect(screen.getByText("You scored 50% (10 of 20 points).")).toBeInTheDocument();
    expect(screen.getByText(/q2: 0 of 10 points/)).toHaveTextContent("(no answer)");
    // The ring repeats the written score, so screen readers skip it.
    const ring = document.querySelector("svg.score-ring");
    expect(ring).toHaveAttribute("aria-hidden", "true");
    expect(ring).toHaveTextContent("50%");
    expect(screen.getByText(/Pass mark \d+%\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try the checkpoint again" })).toBeInTheDocument();
    // The result is sent to the trainer by itself (ADR-0027); here GitHub isn't connected.
    expect(
      await screen.findByText(/Connect GitHub in Settings → Profile & GitHub/),
    ).toBeInTheDocument();
  });

  it("shows the result of an attempt that ran out of time while the app was closed", async () => {
    setup({
      get_assessment: () =>
        intro({
          expired_result: {
            ...RESULT,
            expired: true,
            passed: true,
            percent: 80,
            milestones: {
              module_completed_xp: 9,
              achievements: [
                {
                  id: "module_complete",
                  title: "Module complete",
                  how_to_earn: "x",
                  earned_at: "2026-12-14T10:20:00Z",
                },
              ],
            },
          },
        }),
    });
    expect(
      await screen.findByText("Time ran out, so the answers you saved were submitted."),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Passed/ })).toBeInTheDocument();
    expect(screen.getByText("Module complete: +9 XP")).toBeInTheDocument();
    expect(screen.getByText("Badge earned: Module complete")).toBeInTheDocument();
  });

  it("says why an assessment can't be started", async () => {
    setup({
      get_assessment: () =>
        intro({
          can_start: false,
          blocked_reason: "You have used all the attempts for this assessment.",
        }),
    });
    expect(await screen.findByRole("note")).toHaveTextContent("used all the attempts");
    expect(screen.queryByRole("button", { name: "Start the checkpoint" })).toBeNull();
  });

  it("resumes an open attempt where it was", async () => {
    const saved = {
      ...SESSION,
      questions: [
        { ...mc("q1", "Is 2 even?"), response: { kind: "choice", selected: "a" } },
        mc("q2", "Is 3 even?"),
      ],
    };
    setup({ get_assessment: () => intro({ session: saved, can_start: false }) });
    expect(await screen.findByText("Question 1 of 2 · 1 answered")).toBeInTheDocument();
    expect(
      screen.getByText("Your answer from before is saved. A new answer replaces it."),
    ).toBeInTheDocument();
  });

  it("allows internal ordering in a locked checkpoint while blocking external drops", async () => {
    const question = mc("q1", "Order the steps");
    const session: SessionView = {
      ...SESSION,
      questions: [
        {
          ...question,
          activity: {
            ...question.activity,
            type: "ordering",
            data: {
              id: "q1",
              type: "ordering",
              version: 1,
              prompt: "Order the steps",
              items: [
                { id: "a", text: "Print" },
                { id: "b", text: "Read" },
                { id: "c", text: "Compute" },
              ],
            },
          },
        },
      ],
    };
    const { container, calls } = setup({
      get_assessment: () => intro({ session, can_start: false }),
      set_checkpoint_lock: () => true,
      record_focus: () => true,
      save_assessment_answer: () => ({ attempt_id: 11, needs_review: false }),
    });
    const handle = await screen.findByRole("button", { name: /Reorder: Print/ });
    expect(document.documentElement.dataset.checkpoint).toBe("locked");
    const list = container.querySelector("ol.ordering");
    if (!list) throw new Error("Missing ordering list");
    vi.spyOn(list, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 300, 150));
    Array.from(list.children).forEach((row, i) => {
      vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(0, i * 50, 300, 50));
    });
    fireEvent.pointerDown(handle, {
      pointerId: 1,
      isPrimary: true,
      button: 0,
      clientX: 20,
      clientY: 25,
    });
    fireEvent.pointerMove(handle, { pointerId: 1, isPrimary: true, clientX: 20, clientY: 125 });
    fireEvent.pointerUp(handle, { pointerId: 1, isPrimary: true, clientX: 20, clientY: 125 });
    // Reordering saves by itself.
    await waitFor(() =>
      expect(calls.find(([name]) => name === "save_assessment_answer")?.[1].response).toEqual({
        kind: "order",
        order: ["b", "c", "a"],
      }),
    );
    expect(
      calls.filter(([name, args]) => name === "record_focus" && args.event === "drop"),
    ).toHaveLength(0);
    act(() => {
      expect(window.dispatchEvent(new Event("drop", { cancelable: true }))).toBe(false);
    });
    await waitFor(() =>
      expect(calls.some(([name, args]) => name === "record_focus" && args.event === "drop")).toBe(
        true,
      ),
    );
  });
});

describe("answers save as you go (critique F1)", () => {
  function predict(id: string) {
    const q = mc(id, "What does it print?");
    const data = {
      id,
      type: "predict-output",
      version: 1,
      prompt: "What does it print?",
      language: "python",
      code: "print(2 * 3)",
    };
    return { ...q, activity: { ...q.activity, type: "predict-output", data } };
  }

  it("saves typing that hasn't been saved yet when the learner finishes", async () => {
    const session = { ...SESSION, questions: [predict("q1")] };
    const { calls } = setup({
      get_assessment: () => intro({ session, can_start: false }),
      set_checkpoint_lock: () => true,
      save_assessment_answer: () => ({ attempt_id: 11, needs_review: false }),
      finish_assessment: () => RESULT,
    });
    // The code is the question: it can't be run from here.
    const box = await screen.findByRole("textbox");
    expect(screen.queryByRole("button", { name: /Try it/ })).toBeNull();
    await userEvent.type(box, "6");
    // Straight to Finish, before the typing pause ends.
    await userEvent.click(screen.getByRole("button", { name: /^Finish/ }));
    const confirm = screen.getByRole("dialog", { name: "Finish the checkpoint?" });
    await userEvent.click(within(confirm).getByRole("button", { name: "Finish and hand in" }));
    await screen.findByRole("heading", { name: /Not passed yet/ });
    const names = calls.map(([name]) => name);
    const saved = calls.filter(([name]) => name === "save_assessment_answer");
    expect(saved.at(-1)?.[1].response).toEqual({ kind: "predicted_output", output: "6" });
    expect(names.lastIndexOf("save_assessment_answer")).toBeLessThan(
      names.indexOf("finish_assessment"),
    );
    // One save for the typed answer, not one per key.
    expect(saved).toHaveLength(1);
  });

  it("saves nothing before the learner acts, and keeps an untouched order on request", async () => {
    const q = mc("q1", "Order the steps");
    const data = {
      id: "q1",
      type: "ordering",
      version: 1,
      prompt: "Order the steps",
      items: [
        { id: "a", text: "Read" },
        { id: "b", text: "Compute" },
      ],
    };
    const session = {
      ...SESSION,
      questions: [{ ...q, activity: { ...q.activity, type: "ordering", data } }],
    };
    const { calls } = setup({
      get_assessment: () => intro({ session, can_start: false }),
      set_checkpoint_lock: () => true,
      save_assessment_answer: () => ({ attempt_id: 11, needs_review: false }),
    });
    const keep = await screen.findByRole("button", { name: "Keep this order" });
    expect(calls.some(([name]) => name === "save_assessment_answer")).toBe(false);
    expect(screen.getByText("Question 1 of 1 · 0 answered")).toBeInTheDocument();
    await userEvent.click(keep);
    expect(await screen.findByText("Question 1 of 1 · 1 answered")).toBeInTheDocument();
    expect(calls.find(([name]) => name === "save_assessment_answer")?.[1].response).toEqual({
      kind: "order",
      order: ["a", "b"],
    });
    expect(screen.queryByRole("button", { name: "Keep this order" })).toBeNull();
  });
});

describe("Windows pop-ups during a checkpoint (ADR-0049)", () => {
  /** "0" while the quiet line says nothing is noted, otherwise the count in its cell. */
  function leftCount() {
    const label = screen.queryByText("Times you left the window");
    return label ? label.nextElementSibling?.textContent : "0";
  }

  it("doesn't count a short pop-up from Windows itself", async () => {
    let focused = true;
    vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
    const { calls } = setup({
      get_assessment: () => intro({ session: SESSION, can_start: false }),
      checkpoint_focus_owner: () => "system",
      record_focus: () => true,
    });
    await screen.findByText("Is 2 even?");
    focused = false;
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    expect(await screen.findByText(/like the Start menu or a notification/)).toBeInTheDocument();
    expect(screen.getByText("Is 2 even?")).not.toBeVisible();
    focused = true;
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(await screen.findByText("That wasn't counted.")).toBeInTheDocument();
    expect(screen.getByText("Is 2 even?")).toBeVisible();
    expect(leftCount()).toBe("0");
    expect(calls.some(([name, args]) => name === "record_focus" && args.event === "away")).toBe(
      false,
    );
  });

  it("counts leaving when another program takes over from the Start menu", async () => {
    let focused = true;
    let front = "system";
    vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
    const { calls } = setup({
      get_assessment: () => intro({ session: SESSION, can_start: false }),
      checkpoint_focus_owner: () => front,
      record_focus: () => true,
    });
    await screen.findByText("Is 2 even?");
    focused = false;
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    await screen.findByText(/like the Start menu or a notification/);
    front = "other";
    await waitFor(() => expect(leftCount()).toBe("1"));
    expect(screen.getByText(/this was counted for your trainer/)).toBeInTheDocument();
    expect(calls.some(([name, args]) => name === "record_focus" && args.event === "away")).toBe(
      true,
    );
  });
});

describe("Timer", () => {
  it("counts down, announces 5 minutes and 1 minute, and expires once", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-14T10:00:00Z") });
    const onExpire = vi.fn();
    render(<Timer deadline="2026-12-14T10:06:00Z" onExpire={onExpire} />);
    expect(screen.getByText("6:00")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(screen.getByRole("status")).toHaveTextContent("5 minutes left.");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(240_000);
    });
    expect(screen.getByRole("status")).toHaveTextContent("1 minute left.");
    expect(onExpire).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(62_000);
    });
    expect(screen.getByText("0:00")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Time is up.");
    expect(onExpire).toHaveBeenCalledTimes(1);
  });
});

describe("finishing when time runs out", () => {
  it("submits automatically without asking", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-14T10:00:00Z"), shouldAdvanceTime: true });
    const { calls } = setup({
      get_assessment: () =>
        intro({ session: { ...SESSION, deadline: "2026-12-14T10:00:03Z" }, can_start: false }),
      finish_assessment: () => ({ ...RESULT, expired: true }),
    });
    expect(await screen.findByText("Is 2 even?")).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    await waitFor(() => expect(calls.some(([c]) => c === "finish_assessment")).toBe(true));
    expect(
      await screen.findByText("Time ran out, so the answers you saved were submitted."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
