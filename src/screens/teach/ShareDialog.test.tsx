import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import type { CourseSharing } from "../../ipc/bindings/CourseSharing";
import { mockCommands } from "../../test/ipc";
import { ShareDialog } from "./ShareDialog";

const KEY = (c: string) => `age1${c.repeat(58)}`;

function sharing(extra: Partial<CourseSharing> = {}): CourseSharing {
  return {
    repository: "college/dispatch",
    title: "Dispatch lab",
    version: "1.2.0",
    can_edit: true,
    blocked: null,
    follows_release: true,
    entries: [
      {
        person: { login: "asha", github_id: 1, name: null },
        recipients: [KEY("q")],
        role: "you",
        added_at: null,
      },
      { person: null, recipients: [KEY("p")], role: "organization", added_at: null },
    ],
    ...extra,
  };
}

function show(onClose = () => undefined) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ShareDialog repository="college/dispatch" title="Dispatch lab" onClose={onClose} />
    </QueryClientProvider>,
  );
}

describe("ShareDialog", () => {
  it("finds a co-trainer by username and shares the course", async () => {
    const user = userEvent.setup();
    let view = sharing();
    const share = vi.fn(() => {
      view = sharing({
        version: "1.2.1",
        entries: [
          ...view.entries,
          {
            person: { login: "Bala", github_id: 7, name: null },
            recipients: [KEY("z")],
            role: "trainer",
            added_at: "2026-12-18T10:00:00Z",
          },
        ],
      });
      return { version: "1.2.1", tag: "v1.2.1" };
    });
    mockCommands({
      course_sharing: () => view,
      find_trainer: (args) => ({
        person: { login: "Bala", github_id: 7, name: "Bala K" },
        recipients: args.login === "bala" ? [KEY("z")] : [],
        // Published with the key (ADR-0048): the owner sees who they share with.
        teacher: { name: "Bala Krishnan", department: "Information Technology" },
      }),
      share_course: share,
    });
    const { container } = show();
    const people = await screen.findByRole("list");
    expect(within(people).getByText("(you)")).toBeInTheDocument();
    expect(
      within(people).getByText("Organization key", { selector: "strong" }),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText("Add a co-trainer by GitHub username"), "@bala{Enter}");
    expect(await screen.findByText("Bala Krishnan")).toBeInTheDocument();
    expect(screen.getByText(/Information Technology · @/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Share" }));
    expect(share).toHaveBeenCalledOnce();
    expect(await screen.findByText(/Published version 1\.2\.1 \(v1\.2\.1\)/)).toBeInTheDocument();
    expect(await within(people).findByText("@Bala")).toBeInTheDocument();
    expect((await axe(container)).violations).toEqual([]);
  });

  it("asks people without a published key to turn sharing on", async () => {
    const user = userEvent.setup();
    mockCommands({
      course_sharing: () => sharing(),
      find_trainer: () => ({
        person: { login: "priya", github_id: 9, name: null },
        recipients: [],
        teacher: null,
      }),
    });
    show();
    await user.type(
      await screen.findByLabelText("Add a co-trainer by GitHub username"),
      "priya{Enter}",
    );
    expect(await screen.findByText(/hasn’t turned on sharing yet/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Share" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy message" })).toBeInTheDocument();
  });

  it("confirms before removing a trainer", async () => {
    const user = userEvent.setup();
    const unshare = vi.fn(() => ({ version: "1.2.1", tag: "v1.2.1" }));
    mockCommands({
      course_sharing: () =>
        sharing({
          entries: [
            {
              person: { login: "Bala", github_id: 7, name: null },
              recipients: [KEY("z")],
              role: "trainer",
              added_at: null,
            },
          ],
        }),
      unshare_course: unshare,
    });
    show();
    await user.click(await screen.findByRole("button", { name: "Remove Bala" }));
    expect(unshare).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(unshare).toHaveBeenCalledOnce();
  });

  it("explains when sharing cannot be changed", async () => {
    mockCommands({
      course_sharing: () =>
        sharing({
          can_edit: false,
          blocked: "Only people who can publish this course can change who has access.",
        }),
    });
    show();
    expect(await screen.findByRole("note")).toHaveTextContent(/Only people who can publish/);
    expect(screen.getByLabelText("Add a co-trainer by GitHub username")).toBeDisabled();
  });
});
