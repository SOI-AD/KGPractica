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
    // Without a key, the other way still works.
    await user.click(await screen.findByText("Use another AI tool instead"));
    expect(screen.getByText("Read AGENTS.md and do step 1.")).toBeVisible();
    await user.click(await screen.findByText("Let Gemini write the course here"));
    const field = screen.getByLabelText("Paste the key here");
    expect(field).toHaveAttribute("type", "password");
    await user.type(field, "wrong{Enter}");
    expect(await screen.findByText("Google did not accept it.")).toBeVisible();
    await user.clear(field);
    await user.type(field, "right{Enter}");
    expect(await screen.findByText("Gemini is connected.")).toBeVisible();
    expect(keys).toEqual(["wrong", "right"]);
    expect(container.innerHTML).not.toContain("right");
  });

  it("can use another model and be removed", async () => {
    const user = userEvent.setup();
    const chosen: unknown[] = [];
    open({
      list_ai_models: () => ["gemini-3.8-flash", "gemini-3.5-flash-lite"],
      set_ai_model: ({ model }) => {
        chosen.push(model);
        return null;
      },
      disconnect_ai: () => ({ connected: false, model: null }),
    });
    await user.click(await button("Change model"));
    await user.selectOptions(await screen.findByLabelText("Model"), "gemini-3.5-flash-lite");
    expect(await screen.findByText(/Model: gemini-3.5-flash-lite/)).toBeVisible();
    expect(chosen).toEqual(["gemini-3.5-flash-lite"]);
    await user.click(await button("Remove the key"));
    expect(await screen.findByText("Let Gemini write the course here")).toBeVisible();
  });
});

describe("writing with AI", () => {
  it("sends the brief only after the teacher confirms what is in it", async () => {
    const user = userEvent.setup();
    const calls: unknown[] = [];
    let job: AiProgress | null = null;
    const { container } = open({
      save_brief: ({ text }) => {
        calls.push(text);
        return null;
      },
      start_ai: ({ work }) => {
        calls.push(work);
        job = progress({ step: "outline", module: null });
        return null;
      },
      get_ai_progress: () => job,
    });
    const brief = await screen.findByLabelText("Describe the course");
    expect(screen.getByText(/Google may use what you send/)).toBeVisible();
    expect(await button("Write the outline")).toBeDisabled();
    await user.type(brief, " Python");
    await user.click(screen.getByRole("checkbox", { name: /no student names/ }));
    expect((await axe(container)).violations).toEqual([]);
    await user.click(await button("Write the outline"));
    expect(await screen.findByText("Writing the outline…")).toBeVisible();
    expect(calls).toEqual(["- **Subject:** Python", { kind: "outline" }]);
    // One job at a time, so nothing else can be started.
    expect(screen.queryByRole("button", { name: "Write the outline" })).toBeNull();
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
    await user.click(screen.getByText("Ask for a change"));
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
    expect(await button("Change it")).toBeDisabled();
    expect((await axe(container)).violations).toEqual([]);
    await user.selectOptions(screen.getByLabelText("Module"), "m2-x");
    await user.type(field, "Use rupees");
    await user.click(await button("Change it"));
    await waitFor(() =>
      expect(work).toEqual([{ kind: "change_module", module: "m2-x", request: "Use rupees" }]),
    );
  });

  it("saves the lesson plan before the teacher's own program reads it", async () => {
    const user = userEvent.setup();
    const calls: unknown[] = [];
    let fail = true;
    const { container } = open({
      get_ai_setup: () => ({ connected: false, model: null }),
      list_ai_programs: () => ["claude_code"],
      save_brief: ({ text }) => {
        if (fail) throw { code: "invalid_argument", message: "The brief is empty." };
        calls.push(text);
        return null;
      },
      open_ai_program: ({ program }) => {
        calls.push(program);
        return null;
      },
    });
    const write = vi.spyOn(navigator.clipboard, "writeText");
    await user.type(await screen.findByLabelText("Describe the course"), " Python");
    // Nothing here goes to Google, so nothing says so.
    expect(screen.queryByText(/KGPractica sends this text/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Write the outline" })).toBeNull();
    const go = await button("Continue in Claude Code");
    expect(go).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: /no student names/ }));
    await user.click(go);
    expect(await screen.findByText("The brief is empty.")).toBeVisible();
    expect(calls).toEqual([]);
    fail = false;
    await user.click(go);
    expect(await screen.findByText(/Claude Code opened in its own window/)).toBeVisible();
    expect(calls).toEqual(["- **Subject:** Python", "claude_code"]);
    expect(write.mock.lastCall?.[0]).toBe("Read AGENTS.md and do step 1.");
    expect((await axe(container)).violations).toEqual([]);
  });

  it("offers the teacher's own program for the next step while Gemini is connected", async () => {
    open({ get_outline: () => outline([true, false]), list_ai_programs: () => ["codex"] }, [
      draft({ stage: "modules", modules_written: 1, modules_planned: 2 }),
    ]);
    expect(await button("Write “Module 2”")).toBeVisible();
    const all = await screen.findAllByRole("button", { name: "Continue in Codex" });
    expect(all.some((b) => !b.hasAttribute("disabled"))).toBe(true);
  });

  it("offers the teacher's own program beside Gemini, for the chosen module", async () => {
    const user = userEvent.setup();
    const opened: unknown[] = [];
    const work: unknown[] = [];
    open(
      {
        get_outline: () => outline([true, true]),
        list_ai_programs: () => ["claude_code", "codex"],
        open_ai_program: (args) => {
          opened.push(args);
          return null;
        },
        start_ai: (args) => {
          work.push(args);
          return null;
        },
      },
      [draft({ stage: "course" })],
    );
    const write = vi.spyOn(navigator.clipboard, "writeText");
    const go = await button("Continue in Codex");
    expect(go).toBeDisabled();
    await user.selectOptions(screen.getByLabelText("Module"), "m2-x");
    await user.type(screen.getByLabelText("What should change in this module?"), "Shorter");
    await user.click(go);
    expect(await screen.findByText(/Codex opened in its own window/)).toBeVisible();
    expect(write.mock.lastCall?.[0]).toBe(
      "Read AGENTS.md and do step 5 for the module `m2-x`. The teacher asks:\n\nShorter\n",
    );
    expect(opened).toEqual([{ id: "d1", program: "codex" }]);
    // Only the teacher's own program was asked, not Gemini as well.
    expect(work).toEqual([]);
  });

  it("says how to change the course when no AI is connected", async () => {
    open(
      {
        get_ai_setup: () => ({ connected: false, model: null }),
        get_outline: () => outline([true]),
      },
      [draft({ stage: "course" })],
    );
    expect(await screen.findByLabelText("What should change in the course?")).toBeVisible();
    expect(await screen.findByText(/With a Claude or ChatGPT plan/)).toBeVisible();
    expect(screen.queryByLabelText("What should change in this module?")).toBeNull();
  });

  it("goes on in the teacher's own program with the text copied", async () => {
    const user = userEvent.setup();
    const opened: unknown[] = [];
    let fail = false;
    const { container } = open(
      {
        get_ai_setup: () => ({ connected: false, model: null }),
        get_outline: () => outline([true]),
        list_ai_programs: () => ["claude_code"],
        open_ai_program: (args) => {
          if (fail) throw { code: "not_found", message: "That program was not found." };
          opened.push(args);
          return null;
        },
      },
      [draft({ stage: "course" })],
    );
    const write = vi.spyOn(navigator.clipboard, "writeText");
    const go = await button("Continue in Claude Code");
    expect(go).toBeDisabled();
    expect(await button("How to get Codex")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Continue in Codex" })).toBeNull();
    await user.type(screen.getByLabelText("What should change in the course?"), "Use rupees");
    await user.click(go);
    expect(await screen.findByText(/Paste it there and press Enter/)).toBeVisible();
    expect(write.mock.lastCall?.[0]).toContain("do step 5. The teacher asks:\n\nUse rupees");
    expect(opened).toEqual([{ id: "d1", program: "claude_code" }]);
    expect((await axe(container)).violations).toEqual([]);
    fail = true;
    await user.click(go);
    expect(await screen.findByText("That program was not found.")).toBeVisible();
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
    expect(await button("Submit…")).toBeVisible();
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
    expect(screen.queryByRole("button", { name: "Submit…" })).toBeNull();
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
    expect(rows).toEqual(["Module 1Written", "Module 2Writing now", "Module 3Later in this job"]);
    expect(jobSize(3)).toBe(
      "Everything that is left is 3 modules: at least 9 requests to Google, often 9 to 45 minutes. A free key may need more than one day for it.",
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
    expect(await screen.findByText(/Model: gemini-3.5-flash-lite/)).toBeVisible();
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
    open({
      get_outline: () => outline([true, false]),
      get_ai_progress: () => progress({ requests: 2, usage: u(20_000, 3_000, 9_000) }),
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
    expect(within(box).getByText("32,000 tokens so far")).toBeVisible();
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
