import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { App } from "../../App";
import type { DraftCheck } from "../../ipc/bindings/DraftCheck";
import type { DraftSummary } from "../../ipc/bindings/DraftSummary";
import { APP_INFO, course, mockCommands, type Handler } from "../../test/ipc";
import { TeachScreen } from "../shell/TeachScreen";
import { requestSend, resetAutoSubmit } from "../submissions/autoSubmit";
import { draftReport, nextStep, stageLabel } from "./drafts";

const draft = (over: Partial<DraftSummary> = {}): DraftSummary => ({
  id: "d1",
  title: "Python for Banks",
  folder: "C:\\Courses\\python-for-banks-course",
  stage: "brief",
  modules_written: 0,
  modules_planned: null,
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

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

function open(handlers: Record<string, Handler>) {
  mockCommands(handlers);
  render(
    <QueryClientProvider client={newClient()}>
      <MemoryRouter initialEntries={["/teach/create"]}>
        <TeachScreen />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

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
    expect(await screen.findByText("No courses in progress")).toBeVisible();
    expect(screen.getByRole("button", { name: "Save as…" })).toBeDisabled();
    await user.type(screen.getByLabelText("New course"), "Python for Banks{Enter}");
    expect(await screen.findByRole("heading", { name: "Python for Banks" })).toBeVisible();
    expect(titles).toEqual(["Python for Banks"]);
    expect(screen.getByText(/^Saved in C:/)).toBeVisible();
    expect(screen.getByText("Read AGENTS.md and do step 1.")).toBeVisible();
    // Nothing to preview yet.
    expect(screen.queryByRole("button", { name: /Preview/ })).toBeNull();
  });

  it("changes nothing when the teacher cancels, and shows why saving failed", async () => {
    const user = userEvent.setup();
    let answer: Handler = () => null;
    open({ list_drafts: () => [], create_draft: (a) => answer(a) });
    const field = await screen.findByLabelText("New course");
    await user.type(field, "Maths");
    await user.click(screen.getByRole("button", { name: "Save as…" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save as…" })).toBeEnabled());
    expect(field).toHaveValue("Maths");
    expect(screen.queryByText(/^Saved in/)).toBeNull();

    answer = () => {
      throw { code: "already_installed", message: "There is already a folder there." };
    };
    await user.click(screen.getByRole("button", { name: "Save as…" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("There is already a folder there.");
  });

  it("opens the preview of a finished course", async () => {
    const user = userEvent.setup();
    const ids: unknown[] = [];
    open({
      list_drafts: () => [draft({ stage: "course" })],
      preview_draft: ({ id }) => {
        ids.push(id);
        return { status: "opened" };
      },
    });
    await user.click(await screen.findByRole("button", { name: "Preview as a student" }));
    expect(await screen.findByText(/opened in its own window/)).toBeVisible();
    expect(ids).toEqual(["d1"]);
  });

  it("lists what must be fixed when the preview cannot open", async () => {
    const user = userEvent.setup();
    open({
      list_drafts: () => [draft({ stage: "course" })],
      preview_draft: () => ({ status: "invalid", diagnostics: problems.diagnostics }),
      check_draft: () => problems,
    });
    await user.click(await screen.findByRole("button", { name: "Preview as a student" }));
    const result = await screen.findByRole("region", { name: "Check result" });
    expect(within(result).getByText("The preview needs these fixed first")).toBeVisible();
    expect(within(result).getByText("no such task")).toBeVisible();
  });

  it("copies the check for the AI", async () => {
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText");
    open({ list_drafts: () => [draft({ stage: "course" })], check_draft: () => good });
    await user.click(await screen.findByRole("button", { name: "Check my course" }));
    expect(await screen.findByText("Nothing has to be fixed")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Copy this list for the AI" }));
    expect(write.mock.calls[0]?.[0]).toContain("do step 4");
    expect(await screen.findByText("Copied")).toBeVisible();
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
    expect(await screen.findByText("Folder not found")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Open folder" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Remove from list" }));
    expect(await screen.findByText("No courses in progress")).toBeVisible();
  });
});

describe("draft steps and report", () => {
  it("says what to do at every stage", () => {
    const say = (over: Partial<DraftSummary>) => nextStep(draft(over)).say;
    const some = { stage: "modules", modules_written: 2, modules_planned: 4 } as const;
    expect(say({ stage: "outline", modules_planned: 4 })).toContain("first module");
    expect(say(some)).toContain("next module");
    expect(stageLabel(draft(some))).toBe("2 of 4 modules written");
    expect(say({ ...some, modules_written: 4 })).toContain("step 3");
    expect(say({ stage: "course" })).toBeUndefined();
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
    expect(report.fix).toEqual([{ place: "b.json", message: "e" }]);
    expect(report.advice).toHaveLength(2);
    expect(report.text).toMatch(/must fix[^]*advice[^]*advice/);
    expect(draftReport({ diagnostics: { diagnostics: [] }, quality: null }).text).toBeNull();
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
