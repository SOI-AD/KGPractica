import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";
import type { WaitingCourse } from "../../ipc/bindings/WaitingCourse";
import { mockCommands, type Handler } from "../../test/ipc";
import { TeachScreen } from "../shell/TeachScreen";

const course = (over: Partial<WaitingCourse> = {}): WaitingCourse => ({
  request: 14,
  title: "Shop totals",
  repository: "SOI-AD/shop-course",
  version: "1.2.0",
  author: "ada",
  mine: false,
  sent_at: "2026-12-22T10:00:00Z",
  update: false,
  check: "passed",
  changes_requested: false,
  ai: {
    requests: 9,
    usage: { input: 300_000, cached: 0, output: 50_000, thinking: 50_000 },
    wasted: 100_000,
    by_part: [{ step: "lesson", requests: 5, tokens: 210_000 }],
  },
  sender: null,
  ...over,
});

function open(handlers: Record<string, Handler>) {
  mockCommands({
    github_status: () => ({ configured: true, persistent: true, account: { login: "bob", id: 7 } }),
    ...handlers,
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/teach/approvals"]}>
        <TeachScreen />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const card = async (title: string) => screen.findByRole("article", { name: new RegExp(title) });

describe("Approvals", () => {
  it("is only for SOI-AD owners", async () => {
    open({});
    expect(await screen.findByText("Only SOI-AD owners approve courses")).toBeVisible();
  });

  it("shows each waiting course with its check and AI use, and approves after a confirmation", async () => {
    const user = userEvent.setup();
    let courses = [course()];
    const decisions: unknown[] = [];
    const { container } = open({
      list_reviews: () => ({ owner: true, courses }),
      review_course: (args) => {
        decisions.push(args);
        courses = [];
        return null;
      },
    });
    const box = await card("Shop totals");
    expect(within(box).getByText(/New course · sent by @ada/)).toBeVisible();
    expect(within(box).getByText("Check passed")).toBeVisible();
    expect(
      within(box).getByText("AI use: 400,000 tokens in 9 requests, 25% on answers with mistakes"),
    ).toBeVisible();
    expect((await axe(container)).violations).toEqual([]);
    await user.click(within(box).getByRole("button", { name: "Approve…" }));
    // Nothing is sent before the owner confirms.
    expect(decisions).toEqual([]);
    const confirm = within(box).getByRole("group", { name: "Confirm the approval" });
    expect(confirm).toHaveTextContent("Approve “Shop totals” 1.2.0");
    await user.click(within(confirm).getByRole("button", { name: "Yes, approve" }));
    expect(
      await screen.findByText(/Approved. “Shop totals” 1.2.0 is now in the list of verified/),
    ).toBeVisible();
    expect(decisions).toEqual([{ request: 14, decision: { kind: "approve" } }]);
    expect(await screen.findByText("Nothing waits for approval")).toBeVisible();
  });

  it("names the teacher who sent a course, but never their employee ID", async () => {
    open({
      list_reviews: () => ({
        owner: true,
        courses: [course({ sender: { name: "Lakshmi K", department: "Information Technology" } })],
      }),
    });
    const box = await card("Shop totals");
    expect(
      within(box).getByText(/sent by Lakshmi K \(Information Technology\), @ada/),
    ).toBeVisible();
  });

  it("never offers approval to the author or before the check has passed", async () => {
    open({
      list_reviews: () => ({
        owner: true,
        courses: [
          course({ request: 1, title: "Mine", mine: true }),
          course({ request: 2, title: "Failing", check: "failed", changes_requested: true }),
          course({ request: 3, title: "Held", check: "not_run", ai: null }),
        ],
      }),
    });
    const mine = await card("Mine");
    expect(within(mine).getByRole("button", { name: "Approve…" })).toBeDisabled();
    expect(within(mine).getByRole("button", { name: "Approve…" })).toHaveAccessibleDescription(
      "You sent this course, so another SOI-AD owner must approve it.",
    );
    expect(within(mine).getByRole("button", { name: "Ask for changes" })).toBeDisabled();
    const failing = await card("Failing");
    expect(within(failing).getByText("Changes asked for")).toBeVisible();
    expect(within(failing).getByRole("button", { name: "Approve…" })).toBeDisabled();
    const held = await card("Held");
    expect(within(held).getByText(/holds back the check/)).toBeVisible();
    expect(within(held).getByText("AI use: not recorded.")).toBeVisible();
  });

  it("asks the author for changes with a note, and previews the submitted version", async () => {
    const user = userEvent.setup();
    const calls: unknown[] = [];
    open({
      list_reviews: () => ({ owner: true, courses: [course({ check: "running" })] }),
      review_course: (args) => {
        calls.push(args);
        return null;
      },
      preview_submitted: (args) => {
        calls.push(args);
        return { status: "opened" };
      },
    });
    const box = await card("Shop totals");
    await user.click(within(box).getByRole("button", { name: "Preview as a student" }));
    expect(await within(box).findByText(/preview opened in its own window/)).toBeVisible();
    await user.click(within(box).getByRole("button", { name: "Ask for changes" }));
    const send = within(box).getByRole("button", { name: "Send to the author" });
    expect(send).toBeDisabled();
    await user.type(within(box).getByLabelText("What should the author change?"), "Add hints");
    await user.click(send);
    await waitFor(() =>
      expect(calls).toEqual([
        { request: 14 },
        { request: 14, decision: { kind: "ask_for_changes", note: "Add hints" } },
      ]),
    );
    expect(await screen.findByText(/Sent. The author of “Shop totals” 1.2.0/)).toBeVisible();
  });

  it("keeps the last list, with its time, when GitHub cannot be reached", async () => {
    const user = userEvent.setup();
    let online = true;
    open({
      list_reviews: () => {
        if (!online) throw { code: "network", message: "Check your connection." };
        return { owner: true, courses: [course()] };
      },
    });
    await card("Shop totals");
    online = false;
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /GitHub could not be reached, so this is the list as it was at .+\. Check your connection\./,
    );
    expect(screen.getByRole("article", { name: /Shop totals/ })).toBeVisible();
  });

  it("offers Try again when it has no list yet", async () => {
    open({
      list_reviews: () => {
        throw { code: "network", message: "Check your connection." };
      },
    });
    expect(await screen.findByText("The waiting courses could not be read")).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  it("says why GitHub refused, and keeps the course", async () => {
    const user = userEvent.setup();
    open({
      list_reviews: () => ({ owner: true, courses: [course()] }),
      review_course: () => {
        throw { code: "verification_failed", message: "The automatic check has not passed yet." };
      },
    });
    const box = await card("Shop totals");
    await user.click(within(box).getByRole("button", { name: "Approve…" }));
    await user.click(within(box).getByRole("button", { name: "Yes, approve" }));
    expect(await within(box).findByRole("alert")).toHaveTextContent("has not passed yet");
  });
});
