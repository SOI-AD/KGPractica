import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import type { AiProgress } from "../../ipc/bindings/AiProgress";
import type { DraftSummary } from "../../ipc/bindings/DraftSummary";
import type { OutlineView } from "../../ipc/bindings/OutlineView";
import { mockCommands, type Handler } from "../../test/ipc";
import { TeachScreen } from "../shell/TeachScreen";
import { CourseWriting } from "./CourseWriting";
import {
  duration,
  jobSize,
  limitResetsAt,
  limitText,
  liveText,
  partLabel,
  progressText,
} from "./drafts";

const draft = (over: Partial<DraftSummary> = {}): DraftSummary => ({
  id: "d1",
  title: "Python for Banks",
  folder: "C:\\Courses\\python",
  stage: "brief",
  modules_written: 0,
  modules_planned: null,
  sent: null,
  ...over,
});

const progress = (over: Partial<AiProgress> = {}): AiProgress => ({
  draft: "d1",
  state: "running",
  step: "tasks",
  module: "Read the meter",
  received: 0,
  heard: 0,
  thought: null,
  files: 0,
  file: null,
  parts: [
    { step: "tasks", module: "Read the meter" },
    { step: "lesson", module: "Read the meter" },
    { step: "cards", module: "Read the meter" },
  ],
  part: 0,
  job_started: Date.now() - 200_000,
  part_started: Date.now() - 70_000,
  last_heard: Date.now(),
  problems: 0,
  stop_after_part: false,
  usage: { input: 0, cached: 0, output: 0, thinking: 0 },
  requests: 0,
  attempt: 1,
  waiting: null,
  saved: 0,
  message: null,
  notes: [],
  work: { kind: "next_module" },
  failure: null,
  details: [],
  ...over,
});

const outline = (written: boolean[]): OutlineView => ({
  outcome: "Write a report.",
  project: null,
  left_out: ["Recursion: no time"],
  assumptions: ["I planned 6 hours."],
  packages: [],
  practice_planned: 0,
  practice_written: 0,
  modules: written.map((w, i) => ({
    id: `m${String(i + 1)}-x`,
    title: `Module ${String(i + 1)}`,
    minutes: 60,
    situation: "The bill doubled.",
    sections: ["Text or number"],
    levels: ["Predict a sum"],
    written: w,
  })),
});

const CONNECTED = { connected: true, model: "gemini-3.8-flash" };

/** Opens the first course's page, or `at`. */
function open(
  handlers: Record<string, Handler>,
  list: DraftSummary[] = [draft()],
  at = `/teach/create/course?id=${list[0]?.id ?? ""}`,
) {
  mockCommands({
    list_drafts: () => list,
    get_ai_setup: () => CONNECTED,
    get_ai_progress: () => null,
    get_brief: () => "- **Subject:**",
    save_brief: () => null,
    get_outline: () => null,
    get_ai_usage: () => ({
      requests: 0,
      usage: { input: 0, cached: 0, output: 0, thinking: 0 },
      wasted: { input: 0, cached: 0, output: 0, thinking: 0 },
      by_part: [],
      today_requests: 0,
      today: { input: 0, cached: 0, output: 0, thinking: 0 },
    }),
    ...handlers,
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[at]}>
        <TeachScreen />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const PLAN = "Paste your lesson plan or syllabus";
/** The progress is read again once a second. */
const WAIT = { timeout: 4000 };
/** The teacher's own program writes this course. */
const OWN = (program: string): Record<string, Handler> => ({
  get_ai_setup: () => ({ connected: false, model: null }),
  get_ai_writer: () => ({ course: program, usual: null }),
  list_ai_programs: () => [program],
});

const button = (name: string | RegExp) => screen.findByRole("button", { name });
/** A stage of the course page; its button's name is the stage and how far it is. */
const stage = (name: string) => button(new RegExp(`^${name}`));

describe("the Gemini key", () => {
  it("is typed into a password field, tried, and never shown again", async () => {
    const user = userEvent.setup();
    const keys: unknown[] = [];
    const { container } = open({
      get_ai_setup: () => ({ connected: false, model: null }),
      connect_ai: ({ key }) => {
        keys.push(key);
        if (key === "wrong") throw { code: "not_connected", message: "Google did not accept it." };
        return CONNECTED;
      },
    });
    expect(await screen.findByRole("heading", { name: "Connect Gemini first" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Write the outline" })).toBeNull();
    const field = screen.getByLabelText("Paste the key here");
    expect(field).toHaveAttribute("type", "password");
    await user.type(field, "wrong{Enter}");
    expect(await screen.findByText("Google did not accept it.")).toBeVisible();
    await user.clear(field);
    await user.type(field, "right{Enter}");
    expect(await button("Write the outline")).toBeVisible();
    expect(keys).toEqual(["wrong", "right"]);
    expect(container.innerHTML).not.toContain("right{");
    expect(screen.queryByDisplayValue("right")).toBeNull();
  });

  it("can use another model, and is removed only after a question", async () => {
    const user = userEvent.setup();
    const chosen: unknown[] = [];
    const removed = vi.fn(() => ({ connected: false, model: null }));
    open({
      list_ai_models: () => ["gemini-3.8-flash", "gemini-3.5-flash-lite"],
      set_ai_model: ({ model }) => {
        chosen.push(model);
        return null;
      },
      disconnect_ai: removed,
    });
    await user.click(await button("Change the AI"));
    await user.click(await button("Change model"));
    await user.selectOptions(await screen.findByLabelText("Model"), "gemini-3.5-flash-lite");
    expect(await screen.findByText(/Model: gemini-3.5-flash-lite/)).toBeVisible();
    expect(chosen).toEqual(["gemini-3.5-flash-lite"]);
    await user.click(await button("Remove the key…"));
    expect(await button("Keep it")).toHaveFocus();
    expect(removed).not.toHaveBeenCalled();
    await user.click(await button("Remove it"));
    await waitFor(() => expect(removed).toHaveBeenCalledTimes(1));
  });
});

describe("which AI writes the course", () => {
  it("is asked once, remembered, and can be changed", async () => {
    const user = userEvent.setup();
    const saved: unknown[] = [];
    const { container } = open({
      get_ai_writer: () => ({ course: null, usual: null }),
      list_ai_programs: () => ["codex"],
      set_ai_writer: (args) => {
        saved.push(args);
        return { course: args.writer, usual: null };
      },
    });
    expect(
      await screen.findByRole("group", { name: "Which AI writes this course?" }),
    ).toBeVisible();
    // Nothing else to decide yet.
    expect(screen.queryByLabelText(PLAN)).toBeNull();
    expect(await button("How to get Claude Code")).toBeVisible();
    expect((await axe(container)).violations).toEqual([]);
    await user.click(screen.getByRole("radio", { name: "Codex" }));
    await user.click(await button("Use Codex"));
    expect(await button("Write the outline in Codex")).toBeVisible();
    expect(screen.getByText(/Codex writes this course/)).toBeVisible();
    await user.click(await button("Change the AI"));
    await user.click(screen.getByRole("radio", { name: "Gemini" }));
    await user.click(await button("Use Gemini"));
    expect(await button("Write the outline")).toBeVisible();
    expect(saved).toEqual([
      { id: "d1", writer: "codex" },
      { id: "d1", writer: "gemini" },
    ]);
  });

  it("follows Settings for a course without its own choice", async () => {
    open({
      get_ai_writer: () => ({ course: null, usual: "claude_code" }),
      list_ai_programs: () => ["claude_code"],
    });
    expect(await button("Write the outline in Claude Code")).toBeVisible();
  });

  it("is set in Settings for new courses and for each course", async () => {
    const user = userEvent.setup();
    const saved: unknown[] = [];
    mockCommands({
      get_ai_writer: () => ({ course: null, usual: null }),
      set_ai_writer: (args) => {
        saved.push(args);
        return { course: args.id ? args.writer : null, usual: args.id ? null : args.writer };
      },
      get_ai_setup: () => CONNECTED,
      list_drafts: () => [draft()],
    });
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <CourseWriting />
      </QueryClientProvider>,
    );
    await waitFor(() =>
      expect(screen.getByRole("radio", { name: "Ask me for each course" })).toBeChecked(),
    );
    await user.selectOptions(await screen.findByLabelText("Python for Banks"), "codex");
    await user.click(screen.getByRole("radio", { name: "Gemini" }));
    expect(await screen.findByText("Saved.")).toBeVisible();
    expect(saved).toEqual([
      { id: "d1", writer: "codex" },
      { id: null, writer: "gemini" },
    ]);
    expect((await axe(container)).violations).toEqual([]);
  });
});

describe("writing with AI", () => {
  it("sends the lesson plan only after the teacher confirms what is in it", async () => {
    const user = userEvent.setup();
    const calls: unknown[] = [];
    let job: AiProgress | null = null;
    const { container } = open({
      save_brief: ({ text }) => {
        calls.push(String(text).includes("Week 1: loops"));
        return null;
      },
      start_ai: ({ work }) => {
        calls.push(work);
        job = progress({ step: "outline", module: null });
        return null;
      },
      get_ai_progress: () => job,
    });
    const plan = await screen.findByLabelText(PLAN);
    expect(screen.getByText(/Google may use what you send/)).toBeVisible();
    await user.type(plan, "Week 1: loops");
    // The button says what is missing instead of being grey.
    await user.click(await button("Write the outline"));
    expect(await screen.findByText("Read this and tick the box first.")).toBeVisible();
    const box = screen.getByRole("checkbox", { name: /no student names/ });
    expect(box).toHaveFocus();
    expect(calls.filter((c) => typeof c === "object")).toEqual([]);
    await user.click(box);
    expect((await axe(container)).violations).toEqual([]);
    await user.click(await button("Write the outline"));
    expect(await screen.findByText("Writing the outline…")).toBeVisible();
    expect(calls).toEqual([true, { kind: "outline" }]);
    // One job at a time, so nothing else can be started.
    expect(screen.queryByRole("button", { name: "Write the outline" })).toBeNull();
  });

  it("asks before it sends an empty lesson plan", async () => {
    const user = userEvent.setup();
    const start = vi.fn(() => null);
    open({ start_ai: start });
    await user.click(await screen.findByRole("checkbox", { name: /no student names/ }));
    await user.click(await button("Write the outline"));
    expect(await screen.findByText(/You have not described the course yet/)).toBeVisible();
    expect(start).not.toHaveBeenCalled();
    await user.click(await button("Let the AI choose"));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
  });

  it("never loses a lesson plan that is being typed", async () => {
    const user = userEvent.setup();
    let file = "# Course brief\n\n- Subject: Accounting\n- Room: B12\n";
    let fail = false;
    open({
      get_brief: () => file,
      save_brief: ({ text }) => {
        if (fail) throw { code: "internal", message: "The disk is full." };
        file = String(text);
        return null;
      },
    });
    await user.type(await screen.findByLabelText(PLAN), "Week 1: loops");
    // To another stage at once, before the pause that saves, and back.
    await user.click(await stage("Outline"));
    await waitFor(() => expect(file).toContain("Week 1: loops"));
    await user.click(await stage("Lesson plan"));
    expect(await screen.findByLabelText(PLAN)).toHaveValue("Week 1: loops");
    expect(file).toContain("- Subject: Accounting");
    expect(file).toContain("- Room: B12");
    await user.type(screen.getByLabelText("Total hours"), "8");
    expect(await screen.findByText("Saved", {}, { timeout: 3000 })).toBeVisible();
    expect(file).toContain("- Total hours: 8");
    fail = true;
    await user.type(screen.getByLabelText("Number of modules"), "4");
    expect(
      await screen.findByText("Not saved. The disk is full.", {}, { timeout: 3000 }),
    ).toBeVisible();
  });

  it("shows the outline to approve, then writes one module or all", async () => {
    const user = userEvent.setup();
    const work: unknown[] = [];
    open(
      {
        get_outline: () => outline([false, false]),
        start_ai: (args) => {
          work.push(args.work);
          return null;
        },
      },
      [draft({ stage: "outline", modules_planned: 2 })],
    );
    expect(await screen.findByText("Recursion: no time")).toBeVisible();
    expect(screen.getByText("I planned 6 hours.")).toBeVisible();
    await user.click(await button("Change something first"));
    // One thing at a time: the next step comes back afterwards.
    expect(screen.queryByRole("button", { name: "Write “Module 1”" })).toBeNull();
    await user.type(screen.getByLabelText("What should change in the outline?"), "Add loops");
    await user.click(await button("Change it"));
    await user.click(await button("Write “Module 1”"));
    await user.click(await button("Write everything that is left"));
    await waitFor(() =>
      expect(work).toEqual([
        { kind: "change_outline", request: "Add loops" },
        { kind: "next_module" },
        { kind: "rest" },
      ]),
    );
  });

  it("changes a module and corrects what the check found", async () => {
    const user = userEvent.setup();
    const work: unknown[] = [];
    open(
      {
        get_outline: () => outline([true, true]),
        start_ai: (args) => {
          work.push(args.work);
          return null;
        },
        check_draft: () => ({
          diagnostics: { diagnostics: [] },
          quality: {
            modules: [],
            findings: [{ level: "advice", code: "x", module_id: "m1-x", message: "No hints." }],
          },
        }),
      },
      [draft({ stage: "course" })],
    );
    // A finished course opens at the check; its modules are one stage back.
    expect(await button("Check my course")).toBeVisible();
    await user.click(await stage("Modules"));
    await user.click(await button("Change “Module 2”"));
    expect(screen.getByLabelText("Module")).toHaveValue("m2-x");
    const field = screen.getByLabelText("What should change in this module?");
    expect(field).toHaveFocus();
    await user.type(field, "Shorter");
    await user.click(await button("Change it"));
    await user.click(await stage("Check and preview"));
    await user.click(await button("Check my course"));
    await user.click(await button("Let the AI correct this"));
    await waitFor(() =>
      expect(work).toEqual([
        { kind: "change_module", module: "m2-x", request: "Shorter" },
        { kind: "fix", solutions: [] },
      ]),
    );
    // The files are changing, so the old result is gone.
    await waitFor(() => expect(screen.queryByText("No hints.")).toBeNull());
  });

  it("takes a change in the teacher's own words beside the preview", async () => {
    const user = userEvent.setup();
    const work: unknown[] = [];
    const { container } = open(
      {
        get_outline: () => outline([true, true]),
        start_ai: (args) => {
          work.push(args.work);
          return null;
        },
      },
      [draft({ stage: "course" })],
    );
    const field = await screen.findByLabelText("What should change in this module?");
    expect(field).toBeVisible();
    await user.click(await button("Change it"));
    expect(await screen.findByText("Write what should change first.")).toBeVisible();
    expect(work).toEqual([]);
    expect((await axe(container)).violations).toEqual([]);
    await user.selectOptions(screen.getByLabelText("Module"), "m2-x");
    await user.type(field, "Use rupees");
    await user.click(await button("Change it"));
    await waitFor(() =>
      expect(work).toEqual([{ kind: "change_module", module: "m2-x", request: "Use rupees" }]),
    );
  });

  it("asks for the same change in all modules", async () => {
    const user = userEvent.setup();
    const work: unknown[] = [];
    const gemini = open(
      {
        get_outline: () => outline([true, true]),
        start_ai: (args) => {
          work.push(args.work);
          return null;
        },
      },
      [draft({ stage: "course" })],
    );
    // One module stays the usual choice, because all of them cost more.
    const choice = await screen.findByLabelText("Module");
    expect(choice).toHaveValue("m1-x");
    await user.selectOptions(choice, "All modules");
    expect(screen.getByText(/goes through every finished module/)).toBeVisible();
    await user.type(screen.getByLabelText("What should change in all modules?"), "Say it once");
    expect((await axe(gemini.container)).violations).toEqual([]);
    await user.click(await button("Change it"));
    await waitFor(() =>
      expect(work).toEqual([{ kind: "change_all", request: "Say it once", after: null }]),
    );
    gemini.unmount();

    const said: unknown[] = [];
    const codex = open(
      {
        ...OWN("codex"),
        get_outline: () => outline([true, true]),
        open_ai_program: (args) => {
          said.push(args);
          return true;
        },
      },
      [draft({ stage: "course" })],
    );
    await user.selectOptions(await screen.findByLabelText("Module"), "All modules");
    await user.type(screen.getByLabelText("What should change in all modules?"), "Say it once");
    await user.click(await button("Send this change to Codex"));
    await waitFor(() => expect(JSON.stringify(said)).toContain("every module that is written"));
    codex.unmount();

    // With one module there is nothing to choose between.
    open({ get_outline: () => outline([true, false]) }, [
      draft({ stage: "modules", modules_written: 1, modules_planned: 2 }),
    ]);
    await user.click(await button("Change “Module 1”"));
    expect(screen.queryByRole("option", { name: "All modules" })).toBeNull();
  });

  it("saves the lesson plan before the teacher's own program reads it", async () => {
    const user = userEvent.setup();
    const calls: unknown[] = [];
    let fail = true;
    const { container } = open({
      ...OWN("claude_code"),
      save_brief: ({ text }) => {
        if (fail) throw { code: "invalid_argument", message: "The folder is locked." };
        calls.push(String(text).includes("Week 1"));
        return null;
      },
      open_ai_program: ({ program }) => {
        calls.push(program);
        return false;
      },
    });
    const write = vi.spyOn(navigator.clipboard, "writeText");
    await user.type(await screen.findByLabelText(PLAN), "Week 1");
    // Nothing here goes to Google, so nothing says so.
    expect(screen.queryByText(/to Google/)).toBeNull();
    expect(screen.getByText(/sends what it reads to Anthropic/)).toBeVisible();
    await user.click(screen.getByRole("checkbox", { name: /no student names/ }));
    const go = await button("Write the outline in Claude Code");
    await user.click(go);
    expect(await screen.findByText("Not saved. The folder is locked.")).toBeVisible();
    expect(calls).toEqual([]);
    fail = false;
    await user.click(go);
    expect(await screen.findByText("Claude Code is open in its own window.")).toBeVisible();
    expect(calls).toEqual([true, "claude_code"]);
    expect(write.mock.lastCall?.[0]).toBe("Read AGENTS.md and do step 1.");
    expect((await axe(container)).violations).toEqual([]);
  });

  it("keeps the work in a program in sight until something new is there", async () => {
    const user = userEvent.setup();
    let list = [draft({ stage: "modules", modules_written: 1, modules_planned: 3 })];
    const got: unknown[] = [];
    open({
      ...OWN("codex"),
      get_outline: () => outline([1, 2, 3].map((n) => n <= (list[0]?.modules_written ?? 0))),
      list_drafts: () => list,
      open_ai_program: ({ text }) => {
        got.push(text);
        return true;
      },
    });
    await user.click(await button("Write “Module 2” in Codex"));
    const opened = "Codex is open in its own window, with the instructions.";
    expect(await screen.findByText(opened)).toBeVisible();
    // It starts with what the page shows, so nothing has to be pasted.
    expect(got).toEqual([
      (screen.getByLabelText("Instructions for the AI") as HTMLTextAreaElement).value,
    ]);
    expect(screen.queryByText(/press Ctrl and/)).toBeNull();
    // Not a second window for the same work.
    expect(screen.queryByRole("button", { name: /^Write “Module 2”/ })).toBeNull();
    await user.click(await stage("Outline"));
    expect(screen.getByText(opened)).toBeVisible();
    expect(screen.getByText("Nothing finished yet.")).toBeVisible();
    // The page looks by itself; nobody has to ask for it.
    list = [draft({ stage: "modules", modules_written: 2, modules_planned: 3 })];
    expect(
      await screen.findByText("New from Codex: 2 of 3 modules written.", {}, { timeout: 5000 }),
    ).toBeVisible();
    await user.click(await button("Done"));
    await user.click(await stage("Modules"));
    expect(await button("Write everything that is left in Codex")).toBeVisible();
    // Back from another window with every module written: only the finish is left.
    list = [draft({ stage: "modules", modules_written: 3, modules_planned: 3 })];
    window.dispatchEvent(new Event("visibilitychange"));
    expect(await button("Put the course together in Codex")).toBeVisible();
  });

  it("lets a program write everything that is left in one go", async () => {
    const user = userEvent.setup();
    let list = [draft({ stage: "outline", modules_written: 0, modules_planned: 2 })];
    const got: string[] = [];
    open({
      ...OWN("codex"),
      get_outline: () =>
        outline([(list[0]?.modules_written ?? 0) > 0, (list[0]?.modules_written ?? 0) > 1]),
      list_drafts: () => list,
      open_ai_program: ({ text }) => {
        got.push(String(text));
        return true;
      },
    });
    expect(await button("Write “Module 1” in Codex")).toBeVisible();
    await user.click(await button("Write the whole course in Codex"));
    expect(await screen.findByText(/^0 of 2 modules finished/)).toBeVisible();
    expect(got[0]).toMatch(/each module that is not written yet.*then step 3/);
    // One finished module can be read, but it is not the end of the work.
    list = [draft({ stage: "modules", modules_written: 1, modules_planned: 2 })];
    expect(
      await screen.findByText(/^1 of 2 modules finished/, {}, { timeout: 5000 }),
    ).toBeVisible();
    expect(await button("Read “Module 1”")).toBeVisible();
    expect(screen.queryByRole("button", { name: /in Codex$/ })).toBeNull();
    // It stopped early: closing the box offers the rest.
    await user.click(await button("Close"));
    await user.click(await button("Write everything that is left in Codex"));
    list = [draft({ stage: "course", modules_written: 2, modules_planned: 2 })];
    expect(await screen.findByText(/^New from Codex/, {}, { timeout: 5000 })).toBeVisible();
    expect(await button("Check my course")).toBeVisible();
  }, 20_000);

  it("shows the text when it cannot be copied", async () => {
    const user = userEvent.setup();
    open(
      { ...OWN("codex"), open_ai_program: () => false, get_outline: () => outline([true, true]) },
      [draft({ stage: "course" })],
    );
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error("no"));
    await user.selectOptions(await screen.findByLabelText("Module"), "m2-x");
    await user.type(screen.getByLabelText("What should change in this module?"), "Shorter");
    await user.click(await button("Send this change to Codex"));
    expect(await screen.findByText(/could not be copied/)).toBeVisible();
    expect(screen.getByLabelText("Instructions for the AI")).toHaveValue(
      "Read AGENTS.md and do step 5 for the module `m2-x`. The teacher asks:\n\nShorter\n",
    );
  });

  it("says when a program is not on this computer, or did not open", async () => {
    const user = userEvent.setup();
    const { unmount } = open(
      { ...OWN("codex"), list_ai_programs: () => [], get_outline: () => outline([true]) },
      [draft({ stage: "course" })],
    );
    expect(await screen.findByText(/Codex was not found on this computer/)).toBeVisible();
    expect(await button("How to get Codex")).toBeVisible();
    // Still not a dead end.
    await user.type(screen.getByLabelText("What should change in this module?"), "Shorter");
    await user.click(await button("Copy this request"));
    expect(await screen.findByText("The instructions for Codex are ready.")).toBeVisible();
    unmount();
    open(
      {
        ...OWN("codex"),
        get_outline: () => outline([true]),
        open_ai_program: () => {
          throw { code: "not_found", message: "That program was not found." };
        },
      },
      [draft({ stage: "course" })],
    );
    await user.type(await screen.findByLabelText("What should change in this module?"), "Shorter");
    await user.click(await button("Send this change to Codex"));
    expect(await screen.findByText("That program was not found.")).toBeVisible();
    expect(screen.queryByText("Codex is open in its own window.")).toBeNull();
  });

  it("lets the teacher read a module before the course is finished", async () => {
    const user = userEvent.setup();
    const { container } = open(
      {
        get_outline: () => outline([true, false]),
        get_draft_lesson: ({ module }) =>
          `## Loops in ${String(module)}\n\n![A bill](a.svg)\n\n<script>x</script>\n`,
      },
      [draft({ stage: "modules", modules_written: 1, modules_planned: 2 })],
    );
    await user.click(await button("Read “Module 1”"));
    const dialog = await screen.findByRole("dialog", { name: "Module 1" });
    expect(await within(dialog).findByText("Loops in m1-x")).toBeVisible();
    expect(within(dialog).getByText("Picture: A bill")).toBeVisible();
    expect(within(dialog).getByText("Predict a sum")).toBeVisible();
    expect(container.querySelector("script")).toBeNull();
    expect((await axe(container)).violations).toEqual([]);
    await user.click(within(dialog).getByRole("button", { name: "Change this module" }));
    expect(await screen.findByLabelText("What should change in this module?")).toHaveFocus();
  });

  it("can be stopped, and hides Submit while it writes", async () => {
    const user = userEvent.setup();
    let job = progress({ received: 1200, files: 2, file: "lesson.md", part: 1 });
    const stops: unknown[] = [];
    open(
      {
        get_outline: () => outline([true, false]),
        get_ai_progress: () => job,
        stop_ai: (args) => {
          stops.push(args);
          job = progress({ state: "stopped", saved: 1, notes: ["Check the sums."] });
          return null;
        },
      },
      [draft({ stage: "course" })],
    );
    // The page follows the job to its stage.
    const box = await screen.findByRole("region", { name: "AI progress" });
    expect(await stage("Modules")).toHaveAttribute("aria-current", "step");
    expect(screen.getByRole("button", { name: /^Modules Writing now/ })).toBeVisible();
    expect(within(box).getByText("Writing file 2: lesson.md")).toBeVisible();
    expect(within(box).getByText("Part 2 of 3")).toBeVisible();
    expect(within(box).getByText(/^1 min 1[0-2] s on this part$/)).toBeVisible();
    expect(within(box).getByText(/^3 min 2[0-2] s in all$/)).toBeVisible();
    await user.click(within(box).getByRole("button", { name: "Stop now" }));
    expect(stops).toEqual([{ afterPart: false }]);
    expect(await screen.findByText("Stopped. Finished parts are saved.")).toBeVisible();
    expect(screen.getByText("Check the sums.")).toBeVisible();
    await user.click(await stage("Check and preview"));
    expect(await button("Go to Submit")).toBeVisible();
  });

  it("hides the check and Submit while it writes", async () => {
    const user = userEvent.setup();
    open({ get_outline: () => outline([true, false]), get_ai_progress: () => progress() }, [
      draft({ stage: "course" }),
    ]);
    await user.click(await stage("Check and preview"));
    expect(
      await screen.findByText(/Check the course again when the AI has finished/),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Go to Submit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Preview as a student" })).toBeNull();
    await user.click(await stage("Submit"));
    expect(screen.getByText("You can submit when the AI has finished.")).toBeVisible();
  });

  it("says when the AI is writing another course, and lists where each course is", async () => {
    const list = [
      draft({ stage: "modules", modules_written: 1, modules_planned: 3 }),
      draft({ id: "d2", title: "Other", stage: "outline" }),
    ];
    const user = userEvent.setup();
    open(
      { get_ai_progress: () => progress(), get_outline: () => outline([false, false]) },
      list,
      "/teach/create",
    );
    const rows = await screen.findAllByRole("link", { name: /Python for Banks|Other/ });
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining("Stage 3 of 5: Modules"),
      expect.stringContaining("Stage 2 of 5: Outline"),
    ]);
    const [writing, other] = rows;
    if (!writing || !other) throw new Error("two rows");
    expect(within(writing).getByText("The AI is writing")).toBeVisible();
    await user.click(other);
    expect(await screen.findByRole("heading", { name: "Other", level: 1 })).toBeVisible();
    expect(screen.getByText("The AI is writing another course now.")).toBeVisible();
    expect(await button("Write “Module 1”")).toBeDisabled();
  });

  it("shows that Gemini is still working, and when nothing has come for a while", async () => {
    const user = userEvent.setup();
    let job = progress({ thought: "Planning the lesson", heard: 4, attempt: 2, problems: 3 });
    const stops: unknown[] = [];
    open({
      get_outline: () => outline([false, false]),
      get_ai_progress: () => job,
      stop_ai: (args) => {
        stops.push(args);
        job = { ...job, stop_after_part: true };
        return null;
      },
    });
    const box = await screen.findByRole("region", { name: "AI progress" });
    expect(within(box).getByText("Thinking: Planning the lesson")).toBeVisible();
    expect(within(box).getByText(/Try 2 of 3: the check found 3 mistakes/)).toBeVisible();
    expect(within(box).queryByText(/Nothing has come from Google/)).toBeNull();
    await user.click(within(box).getByRole("button", { name: "Stop after this part" }));
    expect(stops).toEqual([{ afterPart: true }]);
    expect(
      await within(box).findByText("Stops when this part is saved.", {}, { timeout: 4000 }),
    ).toBeVisible();
    expect(within(box).getByRole("button", { name: "Stop after this part" })).toBeDisabled();
    // The progress is read again once a second.
    job = { ...job, stop_after_part: false, last_heard: Date.now() - 180_000 };
    expect(
      await within(box).findByText(/Nothing has come from Google for 3 min/, {}, { timeout: 4000 }),
    ).toBeVisible();
  });

  it("shows each module while it writes, and how big a long job is", async () => {
    open(
      {
        get_outline: () => outline([true, false, false]),
        get_ai_progress: () =>
          progress({
            module: "Module 2",
            parts: [
              { step: "tasks", module: "Module 2" },
              { step: "cards", module: "Module 3" },
            ],
          }),
      },
      [draft({ stage: "modules", modules_written: 1, modules_planned: 3 })],
    );
    const list = await screen.findByRole("list", { name: "Modules" });
    const rows = within(list)
      .getAllByRole("listitem")
      .map((li) => li.textContent);
    expect(rows).toEqual([
      "Module 1WrittenRead",
      "Module 2Writing now",
      "Module 3Later in this job",
    ]);
    expect(jobSize(3)).toBe(
      "Everything that is left is 3 modules, often 9 to 45 minutes. A free key may need a second day for it.",
    );
  });

  it("says why it failed, and can try again or use another model", async () => {
    const user = userEvent.setup();
    const work: unknown[] = [];
    let job = progress({
      state: "failed",
      failure: "mistakes",
      message:
        "The AI made mistakes in this part that it could not correct, so this part was not saved.",
      details: ["lesson.md: a diagram has no description."],
      work: { kind: "rest" },
    });
    open({
      get_outline: () => outline([true, false]),
      get_ai_progress: () => job,
      list_ai_models: () => ["gemini-3.8-flash", "gemini-3.5-flash-lite"],
      set_ai_model: () => null,
      start_ai: (args) => {
        work.push(args.work);
        job = progress();
        return null;
      },
    });
    const box = await screen.findByRole("region", { name: "AI progress" });
    expect(within(box).getByRole("alert")).toHaveTextContent("could not correct");
    expect(within(box).getByText("lesson.md: a diagram has no description.")).not.toBeVisible();
    await user.click(within(box).getByText("What was wrong"));
    expect(within(box).getByText("lesson.md: a diagram has no description.")).toBeVisible();
    await user.click(within(box).getByRole("button", { name: "Choose another model" }));
    await user.selectOptions(await within(box).findByLabelText("Model"), "gemini-3.5-flash-lite");
    // One way to go on: the failed work itself.
    expect(screen.queryByRole("button", { name: /^Write “/ })).toBeNull();
    await user.click(within(box).getByRole("button", { name: "Try again" }));
    expect(work).toEqual([{ kind: "rest" }]);
  });

  it("counts the tokens of the job and of the whole course", async () => {
    const user = userEvent.setup();
    const u = (input: number, output: number, thinking: number, cached = 0) => ({
      input,
      cached,
      output,
      thinking,
    });
    let job = progress({ requests: 2, usage: u(20_000, 3_000, 9_000) });
    open({
      get_outline: () => outline([true, false]),
      get_ai_progress: () => job,
      get_ai_usage: () => ({
        requests: 5,
        usage: u(60_000, 10_000, 30_000, 24_000),
        wasted: u(15_000, 2_000, 8_000),
        by_part: [
          { step: "outline", requests: 1, usage: u(10_000, 4_000, 6_000) },
          { step: "tasks", requests: 4, usage: u(50_000, 6_000, 24_000, 24_000) },
        ],
        today_requests: 2,
        today: u(20_000, 3_000, 9_000),
      }),
    });
    const box = await screen.findByRole("region", { name: "AI progress" });
    await user.click(within(box).getByText("Details"));
    expect(within(box).getByText(/32,000 tokens in 2 requests to Google/)).toBeVisible();
    job = progress({ state: "done", saved: 1 });
    await user.click(await screen.findByRole("button", { name: "Change the AI" }, WAIT));
    await user.click(await screen.findByText("Tokens used for this course: 100,000 in 5 requests"));
    const rows = screen.getAllByRole("row").map((r) => r.textContent);
    expect(rows).toContain("Tasks450,00024,0006,000");
    expect(screen.getByText(/25,000 tokens \(25%\) went into answers with mistakes/)).toBeVisible();
    expect(screen.getByText("Today: 2 requests, 32,000 tokens.")).toBeVisible();
    expect(screen.getByText(/read 24,000 of the sent tokens from its cache/)).toBeVisible();
  });

  it("says when today's limit starts again", () => {
    // 7 pm in California on 21 December: midnight there is 08:00 UTC.
    expect(limitResetsAt(Date.UTC(2026, 11, 22, 3)).toISOString()).toBe("2026-12-22T08:00:00.000Z");
    // In summer it is 07:00 UTC.
    expect(limitResetsAt(Date.UTC(2026, 6, 1, 12)).toISOString()).toBe("2026-07-02T07:00:00.000Z");
    expect(limitText(Date.UTC(2026, 11, 22, 3))).toContain("in about 5 hours");
  });

  it("says in plain words what is happening", () => {
    expect(progressText(progress())).toBe("Writing the tasks in “Read the meter”…");
    expect(progressText(progress({ waiting: 9 }))).toContain("Waiting for Google’s limit");
    const at = Date.now();
    expect(liveText(progress({ part_started: at }), at)).toBe("Sending the request to Google");
    expect(liveText(progress(), at)).toBe("Waiting for Gemini to start");
    expect(liveText(progress({ heard: 3 }), at)).toBe("Thinking");
    expect(liveText(progress({ received: 40 }), at)).toBe("Writing");
    expect(liveText(progress({ waiting: 9 }), at)).toContain("Goes on in 9 seconds");
    expect(duration(45_000)).toBe("45 seconds");
    expect(duration(3_725_000)).toBe("1 h 2 min");
    expect(partLabel({ step: "cards", module: "Loops" })).toBe("Learn cards, “Loops”");
    expect(progressText(progress({ state: "failed", message: "Limit.", saved: 2 }))).toBe(
      "Limit. Finished parts are saved.",
    );
    expect(progressText(progress({ state: "done" }))).toContain("nothing for the AI");
  });
});
