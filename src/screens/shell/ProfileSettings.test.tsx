import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";
import { APP_INFO, course, mockCommands } from "../../test/ipc";
import { SettingsScreen } from "./SettingsScreen";

async function show(connected: boolean, active = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const fork = {
    owner: "asha",
    repo: "basics",
    html_url: "https://github.com/asha/basics",
    default_branch: "main",
    linked_at: "2026-12-14T10:00:00Z",
  };
  const calls = mockCommands({
    get_app_info: () => APP_INFO,
    check_git: () => ({ status: "ready", version: "2.47.0", minimum: "2.34", message: null }),
    github_status: () => ({
      configured: true,
      persistent: true,
      account: connected ? { login: "asha", id: 7 } : null,
    }),
    get_fork: () => fork,
    submission_status: () => ({
      fork,
      last: {
        confirmed_at: "2026-12-14T10:00:01Z",
        remote_url: fork.html_url,
        commit_sha: "abcdef12345",
      },
      pending: { op: "submit" },
      flags: [],
    }),
    submission_preview: ({ contentId }) => {
      expect(contentId).toBe("python-basics");
      return { files: [], branch: "main", new_events: 1, log_events: 2 };
    },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <main>
          <SettingsScreen
            courses={{
              active: active ? "python-basics" : null,
              courses: active ? [course()] : [],
              archived: [],
            }}
            onAddCourse={() => undefined}
            onSelectCourse={() => undefined}
          />
        </main>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Profile & GitHub" }));
  return { ...view, calls };
}

describe("Profile & GitHub", () => {
  it("shows the active course preview, prior submission and pending work directly in Settings", async () => {
    const { container, calls } = await show(true);
    const submit = await screen.findByRole("region", { name: "Send your work" });
    expect(await within(submit).findByRole("button", { name: "Send now" })).toBeEnabled();
    expect(within(submit).queryByText(/^Sent/)).toBeNull();
    const last = within(submit).getByText("Last successful submission");
    expect(last).not.toBeVisible();
    await userEvent.click(within(submit).getByText("Details"));
    expect(last).toBeVisible();
    expect(last.nextElementSibling?.textContent).toBeTruthy();
    expect(submit).toHaveTextContent("Not sent");
    expect(screen.getAllByRole("heading", { name: "GitHub account" })).toHaveLength(1);
    expect(screen.getByText("@asha", { selector: "strong" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Sending to your trainer" })).toBeNull();
    expect(screen.queryByRole("link", { name: /send now|submissions/i })).toBeNull();
    expect(calls).not.toContain("submit_work");
    expect((await axe(container)).violations).toEqual([]);
  });
  it("offers connection in place when signed out", async () => {
    const { calls } = await show(false);
    expect(await screen.findByRole("button", { name: "Connect GitHub" })).toBeEnabled();
    expect(calls).not.toContain("submission_status");
  });
  it("keeps account controls available without an active course", async () => {
    const { calls } = await show(true, false);
    expect(await screen.findByRole("button", { name: "Disconnect" })).toBeVisible();
    expect(calls).not.toContain("get_fork");
    expect(calls).not.toContain("submission_preview");
  });
});
