import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App";
import type { DraftCheck } from "../../ipc/bindings/DraftCheck";
import type { DraftSummary } from "../../ipc/bindings/DraftSummary";
import { APP_INFO, course, mockCommands, type Handler } from "../../test/ipc";
import { TeachScreen } from "../shell/TeachScreen";
import { trySolutions, type SolutionReport } from "./solutions";
import { requestSend, resetAutoSubmit } from "../submissions/autoSubmit";
import {
  STAGES,
  currentStage,
  draftReport,
  jobStage,
  nextStep,
  placeName,
  stageLabel,
  stageNote,
  stageState,
} from "./drafts";

const draft = (over: Partial<DraftSummary> = {}): DraftSummary => ({
  id: "d1",
  title: "Python for Banks",
  folder: "C:\\Courses\\python-for-banks-course",
  stage: "brief",
  modules_written: 0,
  modules_planned: null,
  sent: null,
  ...over,
});

const problems: DraftCheck = {
  diagnostics: {
    diagnostics: [
      {
        severity: "error",
        code: "unknown_reference",
        file: "modules/m1/module.json",
        location: "/levels/0",
        message: "no such task",
      },
    ],
  },
  quality: null,
};

const good: DraftCheck = {
  diagnostics: { diagnostics: [] },
  quality: {
    modules: [],
    findings: [
      { level: "advice", code: "no_hints", module_id: "m1", message: "1 task without hints." },
    ],
  },
};

vi.mock("./solutions", () => ({ trySolutions: vi.fn() }));
const solutions = (over: Partial<SolutionReport> = {}): SolutionReport => ({
  tried: 0,
  failed: [],
  easy: [],
  untried: [],
  ...over,
});
const failing = solutions({
  tried: 3,
  failed: [{ module: "m1", task: "m1-sum", message: "It is marked wrong." }],
  untried: [{ module: "m2", task: "m2-loop", message: "There is no solution." }],
});
beforeEach(() => {
  vi.mocked(trySolutions).mockResolvedValue(solutions());
});

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

/** Opens the list of courses, or `at`: `/teach/create/course?id=d1` is the first course's page. */
function open(handlers: Record<string, Handler>, at = "/teach/create") {
  mockCommands({
    get_ai_setup: () => ({ connected: false, model: null }),
    get_ai_writer: () => ({ course: "other", usual: null }),
    get_ai_progress: () => null,
    get_ai_usage: () => ({
      requests: 0,
      usage: { input: 0, cached: 0, output: 0, thinking: 0 },
      wasted: { input: 0, cached: 0, output: 0, thinking: 0 },
      by_part: [],
      today_requests: 0,
      today: { input: 0, cached: 0, output: 0, thinking: 0 },
    }),
    get_brief: () => "- Course title:",
    ...handlers,
  });
  render(
    <QueryClientProvider client={newClient()}>
      <MemoryRouter initialEntries={[at]}>
        <TeachScreen />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const COURSE = "/teach/create/course?id=d1";

describe("Create a course", () => {
  it("saves the template to a chosen folder, without signing in", async () => {
    const user = userEvent.setup();
    let list: DraftSummary[] = [];
    const titles: unknown[] = [];
    open({
      list_drafts: () => list,
      create_draft: ({ title }) => {
        titles.push(title);
        list = [draft()];
        return list[0];
      },
    });
    // With nothing in progress, the page leads with starting the first course (F28).
    expect(await screen.findByRole("heading", { name: "Start your first course" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Create course" })).toBeDisabled();
    await user.type(screen.getByLabelText("Course name"), "Python for Banks{Enter}");
    // The new course opens on its own page, at its first stage.
    expect(
      await screen.findByRole("heading", { name: "Python for Banks", level: 1 }),
    ).toBeVisible();
    expect(titles).toEqual(["Python for Banks"]);
    expect(screen.getByText("C:\\Courses\\python-for-banks-course")).toBeVisible();
    expect(screen.getByRole("button", { name: /^Lesson plan/ })).toHaveAttribute(
      "aria-current",
      "step",
    );
    expect(await screen.findByLabelText("Paste your lesson plan or syllabus")).toBeVisible();
    // Nothing to preview yet.
    expect(screen.queryByRole("button", { name: /Preview/ })).toBeNull();
  });

  it("changes nothing when the teacher cancels, and shows why saving failed", async () => {
    const user = userEvent.setup();
    let answer: Handler = () => null;
    open({ list_drafts: () => [], create_draft: (a) => answer(a) });
    const field = await screen.findByLabelText("Course name");
    await user.type(field, "Maths");
    await user.click(screen.getByRole("button", { name: "Create course" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Create course" })).toBeEnabled(),
    );
    expect(field).toHaveValue("Maths");
    expect(screen.getByRole("heading", { name: "Start your first course" })).toBeVisible();

    answer = () => {
      throw { code: "already_installed", message: "There is already a folder there." };
    };
    await user.click(screen.getByRole("button", { name: "Create course" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("There is already a folder there.");
  });

  it("opens the preview of a finished course", async () => {
    const user = userEvent.setup();
    const ids: unknown[] = [];
    open(
      {
        list_drafts: () => [draft({ stage: "course" })],
        preview_draft: ({ id }) => {
          ids.push(id);
          return { status: "opened" };
        },
      },
      COURSE,
    );
    await user.click(await screen.findByRole("button", { name: "Preview as a student" }));
    expect(await screen.findByText(/opened in its own window/)).toBeVisible();
    expect(ids).toEqual(["d1"]);
  });

  it("lists what must be fixed when the preview cannot open", async () => {
    const user = userEvent.setup();
    open(
      {
        list_drafts: () => [draft({ stage: "course" })],
        preview_draft: () => ({ status: "invalid", diagnostics: problems.diagnostics }),
        check_draft: () => problems,
      },
      COURSE,
    );
    await user.click(await screen.findByRole("button", { name: "Preview as a student" }));
    const result = await screen.findByRole("region", { name: "Check result" });
    expect(within(result).getByText("The preview needs these fixed first")).toBeVisible();
    expect(within(result).getByText("no such task")).toBeVisible();
  });

  it("copies the check for the AI", async () => {
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText");
    open({ list_drafts: () => [draft({ stage: "course" })], check_draft: () => good }, COURSE);
    await user.click(await screen.findByRole("button", { name: "Check my course" }));
    expect(await screen.findByRole("heading", { name: "Nothing has to be fixed" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Copy this list for the AI" }));
    expect(write.mock.calls[0]?.[0]).toContain("do step 4");
    expect(await screen.findByText(/The instructions are copied/)).toBeVisible();
  });

  it("lists the tasks whose own solution is marked wrong", async () => {
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText");
    vi.mocked(trySolutions).mockResolvedValue(failing);
    open({ list_drafts: () => [draft({ stage: "course" })], check_draft: () => good }, COURSE);
    await user.click(await screen.findByRole("button", { name: "Check my course" }));
    const result = await screen.findByRole("region", { name: "Check result" });
    expect(
      within(result).getByText("3 solutions were tried, and 1 would be marked wrong."),
    ).toBeVisible();
    expect(within(result).getByText("Must be fixed (1)")).toBeVisible();
    expect(within(result).getByText("Could not be tried (1)")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Copy this list for the AI" }));
    expect(write.mock.lastCall?.[0]).toContain(
      "must fix [solution_fails] m1, m1-sum: It is marked",
    );
  });

  it("can stop trying the solutions", async () => {
    const user = userEvent.setup();
    vi.mocked(trySolutions).mockImplementation((_, options) => {
      options?.onProgress?.(1, 5);
      return new Promise((_, reject) =>
        options?.signal?.addEventListener("abort", () => reject(new Error("stopped"))),
      );
    });
    open(
      {
        list_drafts: () => [draft({ stage: "course" })],
        get_outline: () => null,
        check_draft: () => good,
      },
      COURSE,
    );
    await user.click(await screen.findByRole("button", { name: "Check my course" }));
    expect(await screen.findByText("Trying the solutions of the tasks: 2 of 5")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Stop checking" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Check my course" })).toBeEnabled(),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("region", { name: "Check result" })).toBeNull();
  });

  it("removes a course from the list only", async () => {
    const user = userEvent.setup();
    let list = [draft({ stage: "missing" })];
    open({
      list_drafts: () => list,
      hide_draft: () => {
        list = [];
        return null;
      },
    });
    await user.click(await screen.findByRole("link", { name: /Folder not found/ }));
    expect(await screen.findByText("The course’s folder was not found")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Open folder" })).toBeNull();
    await user.click(screen.getByText("More"));
    await user.click(screen.getByRole("button", { name: "Remove from list" }));
    expect(await screen.findByRole("heading", { name: "Start your first course" })).toBeVisible();
  });
});

describe("Submit", () => {
  const ready = {
    status: "ready",
    repository: "SOI-AD/python-for-banks-course",
    updates: null,
    published_by: null,
    files: 40,
  };

  it("sends only after the teacher confirms, and then shows the approval", async () => {
    const user = userEvent.setup();
    let list = [draft({ stage: "course" })];
    const submit = vi.fn(() => {
      const sent = { repository: ready.repository, version: "1.0.0", request: 7 };
      list = [draft({ stage: "course", sent })];
      return sent;
    });
    open(
      {
        list_drafts: () => list,
        plan_submission: () => ready,
        submit_draft: submit,
        draft_approval: () => "waiting",
      },
      COURSE,
    );
    await user.click(await screen.findByRole("button", { name: "Go to Submit" }));
    await user.click(screen.getByRole("button", { name: "Submit…" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      await within(dialog).findByText("https://github.com/SOI-AD/python-for-banks-course"),
    ).toBeVisible();
    const send = within(dialog).getByRole("button", { name: "Submit for approval" });
    expect(send).toBeDisabled();
    await user.click(within(dialog).getByRole("checkbox"));
    await user.click(send);
    expect(await screen.findByText(/waiting for approval by a colleague/)).toBeVisible();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lists what must be fixed instead of sending", async () => {
    const user = userEvent.setup();
    open(
      {
        list_drafts: () => [draft({ stage: "course" })],
        plan_submission: () => ({ status: "blocked", check: problems }),
      },
      COURSE,
    );
    await user.click(await screen.findByRole("button", { name: "Go to Submit" }));
    await user.click(screen.getByRole("button", { name: "Submit…" }));
    expect(await screen.findByText("Fix these before you submit")).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not send a course whose own solution is marked wrong", async () => {
    const user = userEvent.setup();
    vi.mocked(trySolutions).mockResolvedValue(failing);
    open(
      {
        list_drafts: () => [draft({ stage: "course" })],
        plan_submission: () => ready,
        check_draft: () => good,
      },
      COURSE,
    );
    await user.click(await screen.findByRole("button", { name: "Go to Submit" }));
    await user.click(screen.getByRole("button", { name: "Submit…" }));
    expect(await screen.findByText("Fix these before you submit")).toBeVisible();
    expect(screen.getByText("It is marked wrong.")).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("warns about another teacher's course, and can continue after a problem", async () => {
    const user = userEvent.setup();
    let tries = 0;
    open(
      {
        list_drafts: () => [draft({ stage: "course" })],
        plan_submission: () => ({ ...ready, updates: "1.2.0", published_by: "ada" }),
        submit_draft: () => {
          tries += 1;

          throw { code: "network", message: "GitHub could not be reached" };
        },
      },
      COURSE,
    );
    await user.click(await screen.findByRole("button", { name: "Go to Submit" }));
    await user.click(screen.getByRole("button", { name: "Submit…" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("ada first published");
    expect(within(dialog).getByText(/new version after 1.2.0/)).toBeVisible();
    await user.click(within(dialog).getByRole("checkbox"));
    await user.click(within(dialog).getByRole("button", { name: "Submit for approval" }));
    await user.click(await within(dialog).findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(tries).toBe(2));
  });

  it("keeps the sent version visible when its approval cannot be read", async () => {
    const sent = { repository: ready.repository, version: "1.0.0", request: 7 };
    open(
      {
        list_drafts: () => [draft({ stage: "course", sent })],
        draft_approval: () => {
          throw { code: "network", message: "offline" };
        },
      },
      COURSE,
    );
    expect(await screen.findByText(/could not be read. Check your internet/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Open the request" })).toBeEnabled();
  });
});

describe("draft steps and report", () => {
  it("says what to do at every stage", () => {
    const say = (over: Partial<DraftSummary>) => nextStep(draft(over));
    const some = { stage: "modules", modules_written: 2, modules_planned: 4 } as const;
    expect(say({ stage: "outline", modules_planned: 4 })).toContain("first module");
    expect(say(some)).toContain("next module");
    expect(stageLabel(draft(some))).toBe("2 of 4 modules written");
    expect(say({ ...some, modules_written: 4 })).toContain("step 3");
  });

  it("puts each course at one of five stages", () => {
    const sent = { repository: "SOI-AD/x-course", version: "1.2.0", request: 3 };
    const some = draft({ stage: "modules", modules_written: 2, modules_planned: 4 });
    expect(currentStage(draft())).toBe("plan");
    expect(currentStage(draft({ stage: "missing" }))).toBeNull();
    expect(currentStage(draft({ stage: "course" }))).toBe("check");
    expect(currentStage(draft({ stage: "course", sent }))).toBe("submit");
    expect(STAGES.map((st) => stageState(st.id, some))).toEqual([
      "done",
      "done",
      "now",
      "later",
      "later",
    ]);
    expect(stageNote("modules", some)).toBe("2 of 4 written");
    expect(stageNote("check", some)).toBe("Not yet");
    expect(stageNote("submit", draft({ stage: "course", sent }))).toBe("Version 1.2.0 sent");
    // Sent is finished, not one more thing to do.
    expect(stageState("submit", draft({ stage: "course", sent }))).toBe("done");
    expect(stageLabel(draft({ stage: "course", sent }))).toBe("Version 1.2.0 sent");
    expect(jobStage({ kind: "change_outline", request: "x" })).toBe("outline");
    expect(jobStage({ kind: "rest" })).toBe("modules");
    expect(jobStage({ kind: "fix", solutions: [] })).toBe("check");
  });

  it("puts what must be fixed first", () => {
    const at = { location: null };
    const report = draftReport({
      diagnostics: {
        diagnostics: [
          { ...at, severity: "warning", code: "long_section", file: "a.md", message: "w" },
          { ...at, severity: "error", code: "schema_violation", file: "b.json", message: "e" },
        ],
      },
      quality: good.quality,
    });
    expect(report.fix).toEqual([{ place: "The whole course", path: "b.json", message: "e" }]);
    expect(report.advice).toHaveLength(2);
    expect(report.text).toMatch(/must fix[^]*advice[^]*advice/);
    expect(draftReport({ diagnostics: { diagnostics: [] }, quality: null }).text).toBeNull();
  });
});

describe("where a problem is", () => {
  const titles = new Map([["m2-loops", "Repeat work"]]);
  it("is named in the teacher's words", () => {
    expect(placeName("modules/m2-loops/lesson.md", "line 41", titles)).toBe(
      "“Repeat work”, lesson, line 41",
    );
    expect(placeName("modules/m2-loops/module.json", "/activities/2", titles)).toBe(
      "“Repeat work”, task 3",
    );
    expect(placeName("modules/m2-loops/activities/fix-loop.json", "/tests", titles)).toBe(
      "“Repeat work”, task “fix-loop”",
    );
    expect(placeName("modules/m9/assessment.json", null, titles)).toBe("“m9”, checkpoint");
    expect(placeName("manifest.json", null, titles)).toBe("The whole course");
  });

  it("keeps the file names for the AI and for those who ask", async () => {
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText");
    open({ list_drafts: () => [draft({ stage: "course" })], check_draft: () => problems }, COURSE);
    expect(await screen.findByText("Ready to check")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Check my course" }));
    // Said aloud, and the tag no longer reads as if all were well.
    expect(await screen.findByText("The check found 1 problem to fix.")).toBeVisible();
    expect(screen.getByText("1 to fix")).toBeVisible();
    expect(screen.queryByText("modules/m1/module.json, /levels/0")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Show file names" }));
    expect(screen.getByText("modules/m1/module.json, /levels/0")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Copy this list for the AI" }));
    expect(write.mock.lastCall?.[0]).toContain("modules/m1/module.json, /levels/0: no such task");
  });

  it("closes the menu with Escape and gives the focus back", async () => {
    const user = userEvent.setup();
    open({ list_drafts: () => [draft({ stage: "course" })] }, COURSE);
    const more = await screen.findByText("More");
    await user.click(more);
    expect(screen.getByRole("button", { name: "Open folder" })).toBeVisible();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.getByText("Open folder")).not.toBeVisible());
    expect(more).toHaveFocus();
    await user.click(more);
    await user.click(screen.getByRole("heading", { level: 1 }));
    await waitFor(() => expect(screen.getByText("Open folder")).not.toBeVisible());
  });
});

describe("the preview window", () => {
  it("shows the student screens, skips setup, and sends nothing", async () => {
    const c = course();
    const calls = mockCommands({
      get_app_info: () => APP_INFO,
      list_courses: () => ({ preview: true, courses: [c], archived: [], active: c.content_id }),
      get_course_outline: () => ({
        content_id: c.content_id,
        title: c.title,
        description: "",
        modules: [],
      }),
      get_course_progress: () => ({ content_id: c.content_id, modules: [] }),
    });
    render(<App client={newClient()} />);
    expect(await screen.findByRole("note")).toHaveTextContent("nothing is saved or sent");
    expect(screen.queryByRole("link", { name: "Teach" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
    const submitWork = vi.fn();
    await requestSend(c.content_id, { submitWork } as never);
    expect(submitWork).not.toHaveBeenCalled();
    for (const cmd of [
      "get_fork",
      "get_app_update_status",
      "submission_status",
      "check_integrity",
      "github_status",
    ])
      expect(calls).not.toContain(cmd);
    resetAutoSubmit();
  });
});
