import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";
import type { AiProgress } from "../../ipc/bindings/AiProgress";
import type { DraftSummary } from "../../ipc/bindings/DraftSummary";
import type { OutlineView } from "../../ipc/bindings/OutlineView";
import { mockCommands, type Handler } from "../../test/ipc";
import { DraftsPage } from "./DraftsPage";
import { progressText } from "./drafts";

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
  attempt: 1,
  waiting: null,
  saved: 0,
  message: null,
  notes: [],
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

function open(handlers: Record<string, Handler>, list: DraftSummary[] = [draft()]) {
  mockCommands({
    list_drafts: () => list,
    get_ai_setup: () => CONNECTED,
    get_ai_progress: () => null,
    get_brief: () => "- **Subject:**",
    get_outline: () => null,
    ...handlers,
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <DraftsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const button = (name: string | RegExp) => screen.findByRole("button", { name });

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
    expect(await screen.findByText("Read AGENTS.md and do step 1.")).toBeVisible();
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
    await user.click(await screen.findByText("Ask for a change"));
    await user.selectOptions(screen.getByLabelText("Module"), "Module 2");
    await user.type(screen.getByLabelText("What should change in this module?"), "Shorter");
    await user.click(await button("Change it"));
    await user.click(await button("Check my course"));
    await user.click(await button("Let the AI correct this"));
    await waitFor(() =>
      expect(work).toEqual([
        { kind: "change_module", module: "m2-x", request: "Shorter" },
        { kind: "fix" },
      ]),
    );
    // The files are changing, so the old result is gone.
    await waitFor(() => expect(screen.queryByText("No hints.")).toBeNull());
  });

  it("can be stopped, and hides Submit while it writes", async () => {
    const user = userEvent.setup();
    let job = progress({ received: 1200 });
    open(
      {
        get_outline: () => outline([true, false]),
        get_ai_progress: () => job,
        stop_ai: () => {
          job = progress({ state: "stopped", saved: 1, notes: ["Check the sums."] });
          return null;
        },
      },
      [draft({ stage: "course" }), draft({ id: "d2", title: "Other", stage: "outline" })],
    );
    const box = await screen.findByRole("region", { name: "AI progress" });
    expect(within(box).getByText("1,200 letters received")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Submit…" })).toBeNull();
    expect(screen.getByText("The AI is writing another course now.")).toBeVisible();
    await user.click(within(box).getByRole("button", { name: "Stop" }));
    expect(await screen.findByText("Stopped. Finished parts are saved.")).toBeVisible();
    expect(screen.getByText("What the AI asks you to check")).toBeVisible();
    expect(await button("Submit…")).toBeVisible();
  });

  it("says in plain words what is happening", () => {
    expect(progressText(progress())).toBe("Writing the tasks in “Read the meter”…");
    expect(progressText(progress({ waiting: 9 }))).toContain("Waiting for Google’s limit");
    expect(progressText(progress({ attempt: 2 }))).toContain("correcting its mistakes");
    expect(progressText(progress({ state: "failed", message: "Limit.", saved: 2 }))).toBe(
      "Limit. Finished parts are saved.",
    );
    expect(progressText(progress({ state: "done" }))).toContain("nothing for the AI");
  });
});
