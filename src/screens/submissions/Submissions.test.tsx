import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import type { GitHubStatus } from "../../ipc/bindings/GitHubStatus";
import type { IntegrityNotice } from "../../ipc/bindings/IntegrityNotice";
import type { SignInPoll } from "../../ipc/bindings/SignInPoll";
import type { SubmitOutcome } from "../../ipc/bindings/SubmitOutcome";
import type { SubmitProgress } from "../../ipc/bindings/SubmitProgress";
import { ProfileGitHub } from "./ProfileGitHub";
import type { GitHubServices } from "../github/services";

const ACCOUNT = { login: "ada", id: 42 };
const FORK = {
  owner: "ada",
  repo: "python-basics",
  html_url: "https://github.com/ada/python-basics",
  default_branch: "main",
  linked_at: "2026-12-14T10:00:00Z",
};

const PREVIEW = {
  files: [
    { path: "submissions/snapshot.json", bytes: 900 },
    { path: "submissions/attempts.jsonl", bytes: 4096 },
    { path: "submissions/work/basics/sum.py", bytes: 40 },
    { path: "submissions/integrity/000001.age", bytes: 300 },
  ],
  destination: "ada/python-basics",
  html_url: "https://github.com/ada/python-basics",
  branch: "main",
  log_events: 12,
  new_events: 3,
};
const RECORD = {
  snapshot_id: "s1",
  commit_sha: "abcdef1234567890abcdef1234567890abcdef12",
  tree_sha: "t".repeat(40),
  remote_url: "https://github.com/ada/python-basics",
  branch: "main",
  log_head_seq: 12,
  log_head_hash: "h".repeat(64),
  submitted_at: "2026-12-14T10:00:00Z",
  confirmed_at: "2026-12-14T10:00:05Z",
};
const LINKED = { configured: true, persistent: true, account: ACCOUNT };

function services(extra: Partial<GitHubServices> = {}): GitHubServices {
  return {
    status: () => Promise.resolve({ configured: true, persistent: true, account: null }),
    start: () =>
      Promise.resolve({
        user_code: "ABCD-1234",
        verification_uri: "https://github.com/login/device",
        expires_in: 900,
        interval: 5,
      }),
    poll: () => Promise.resolve({ status: "pending", interval: 5 }),
    disconnect: () => Promise.resolve(),
    getFork: () => Promise.resolve(null),
    linkFork: () => Promise.resolve(FORK),
    openUrl: vi.fn(() => Promise.resolve()),
    copy: vi.fn(() => Promise.resolve()),
    submissionStatus: () => Promise.resolve({ fork: null, last: null, pending: null, flags: [] }),
    submissionPreview: () => Promise.resolve(PREVIEW),
    submitWork: () => Promise.reject(new Error("not scripted")),
    ...extra,
  };
}

function setup(s: GitHubServices) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ProfileGitHub contentId="python-basics" services={s} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.useRealTimers();
});

describe("Profile & GitHub submissions", () => {
  it("explains when this build can't sign in to GitHub", async () => {
    setup(
      services({
        status: () => Promise.resolve({ configured: false, persistent: true, account: null }),
      }),
    );
    expect(await screen.findByRole("note")).toHaveTextContent("not set up in this build");
    expect(screen.queryByRole("button", { name: "Connect GitHub" })).toBeNull();
  });

  it("signs in with a device code and checks at GitHub's interval", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let connected = false;
    const polls: SignInPoll[] = [
      { status: "pending", interval: 5 },
      { status: "connected", account: ACCOUNT },
    ];
    const s = services({
      status: (): Promise<GitHubStatus> =>
        Promise.resolve({
          configured: true,
          persistent: true,
          account: connected ? ACCOUNT : null,
        }),
      poll: () => {
        const next = polls.shift() ?? { status: "expired" };
        if (next.status === "connected") connected = true;
        return Promise.resolve(next);
      },
    });
    const { container } = setup(s);
    expect(
      await screen.findByText(/secure password store, never in your files/),
    ).toBeInTheDocument();
    expect((await axe(container)).violations).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Connect GitHub" }));
    expect(await screen.findByText("ABCD-1234")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Copy the code" }));
    expect(s.copy).toHaveBeenCalledWith("ABCD-1234");
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Open GitHub" }));
    expect(s.openUrl).toHaveBeenCalledWith("https://github.com/login/device");
    expect(polls).toHaveLength(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(polls).toHaveLength(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(await screen.findByText("@ada")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Your submission space" })).toBeInTheDocument();
  });

  it.each([
    ["expired", /code expired/],
    ["denied", /cancelled on GitHub/],
  ] as const)("explains a %s sign-in", async (status, message) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    setup(services({ poll: () => Promise.resolve({ status }) }));
    await userEvent.click(await screen.findByRole("button", { name: "Connect GitHub" }));
    await screen.findByText("ABCD-1234");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByRole("button", { name: "Connect GitHub" })).toBeInTheDocument();
  });

  it("disconnects after explaining what stays on GitHub", async () => {
    let account: GitHubStatus["account"] = ACCOUNT;
    const disconnect = vi.fn(() => {
      account = null;
      return Promise.resolve();
    });
    setup(
      services({
        status: () => Promise.resolve({ configured: true, persistent: false, account }),
        disconnect,
        getFork: () => Promise.resolve(FORK),
      }),
    );
    expect(await screen.findByText(/connect again next time/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    const dialog = screen.getByRole("dialog", { name: "Disconnect GitHub?" });
    expect(dialog).toHaveTextContent("stays on GitHub");
    await userEvent.click(within(dialog).getByRole("button", { name: "Disconnect" }));
    expect(disconnect).toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "Connect GitHub" })).toBeInTheDocument();
  });

  it("explains the public copy before creating it, then shows it under Details", async () => {
    const stages: string[] = [];
    const linkFork = vi.fn((_id: string, onProgress: (p: { stage: "cloning" }) => void) => {
      onProgress({ stage: "cloning" });
      stages.push("cloning");
      return Promise.resolve(FORK);
    });
    const s = services({
      status: () => Promise.resolve({ configured: true, persistent: true, account: ACCOUNT }),
      linkFork,
    });
    const { container } = setup(s);
    const card = (await screen.findByRole("heading", { name: "Your submission space" })).closest(
      "section",
    ) as HTMLElement;
    expect(card).toHaveTextContent("public");
    expect(card).toHaveTextContent("@ada");
    expect(card).toHaveTextContent("only adds your submissions");
    expect((await axe(container)).violations).toEqual([]);
    await userEvent.click(within(card).getByRole("button", { name: "Set up my submission space" }));
    await waitFor(() => expect(within(card).getByText("Ready")).toBeInTheDocument());
    expect(linkFork).toHaveBeenCalledWith("python-basics", expect.any(Function));
    // The address is only inside the closed Details section.
    const details = within(card).getByText("Details").closest("details") as HTMLDetailsElement;
    expect(details.open).toBe(false);
    await userEvent.click(within(card).getByText("Details"));
    const link = within(details).getByRole("link", { name: "ada/python-basics" });
    await userEvent.click(link);
    expect(s.openUrl).toHaveBeenCalledWith("https://github.com/ada/python-basics");
    expect(details).toHaveTextContent("Public fork of the course");
  });

  it("reports why the fork could not be set up", async () => {
    setup(
      services({
        status: () => Promise.resolve({ configured: true, persistent: true, account: ACCOUNT }),
        linkFork: () =>
          Promise.reject({
            code: "invalid_argument",
            message:
              "Your GitHub account already has a repository called python-basics that is not a fork of this course.",
          }),
      }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Set up my submission space" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("not a fork of this course");
  });

  describe("submitting", () => {
    it("says what will be sent in plain words, with exact files under Details", async () => {
      let submitted = false;
      const submitWork = vi.fn((_id: string, onProgress: (p: SubmitProgress) => void) => {
        onProgress({ stage: "pushing" });
        submitted = true;
        return Promise.resolve<SubmitOutcome>({
          status: "submitted",
          record: RECORD,
          commit_url: `${RECORD.remote_url}/commit/${RECORD.commit_sha}`,
          notice: null,
          new_flags: [],
        });
      });
      const s = services({
        status: () => Promise.resolve(LINKED),
        getFork: () => Promise.resolve(FORK),
        submissionStatus: () =>
          Promise.resolve({
            fork: FORK,
            last: submitted ? RECORD : null,
            pending: null,
            flags: [],
          }),
        submitWork,
      });
      const { container } = setup(s);
      const card = (await screen.findByRole("heading", { name: "Send your work" })).closest(
        "section",
      ) as HTMLElement;
      const files = await within(card).findByRole("list", { name: "Files to submit" });
      expect(
        within(files)
          .getAllByRole("listitem")
          .map((li) => li.textContent),
      ).toEqual([
        "submissions/snapshot.json (900 bytes)",
        "submissions/attempts.jsonl (4.0 KB)",
        "submissions/work/basics/sum.py (40 bytes)",
        "submissions/integrity/000001.age (300 bytes) Encrypted, readable only by your trainer.",
      ]);
      expect(files.closest("details")?.open).toBe(false);
      expect(card).toHaveTextContent("Your answers, your code, and your progress");
      expect(card).toHaveTextContent("a private note that only your trainer can read");
      expect(card).toHaveTextContent("public on GitHub");
      expect(card).toHaveTextContent("ada/python-basics");
      expect(card).toHaveTextContent("tamper-evident, not tamper-proof");
      expect(submitWork).not.toHaveBeenCalled();
      expect((await axe(container)).violations).toEqual([]);

      await userEvent.click(within(card).getByRole("button", { name: "Send now" }));
      expect(submitWork).toHaveBeenCalledWith("python-basics", expect.any(Function));
      expect(await within(card).findByText("Sent just now")).toBeInTheDocument();
      const link = await within(card).findByRole("link", { name: "abcdef1" });
      expect(link.closest("details")).not.toBeNull();
      await userEvent.click(link);
      expect(s.openUrl).toHaveBeenCalledWith(`${RECORD.remote_url}/commit/${RECORD.commit_sha}`);
      expect(within(card).queryByRole("note")).toBeNull();
    });

    it.each([
      [
        { kind: "restored", foreign_commits: ["1234567890abcdef"] },
        /changed outside KGPractica.*put your saved work back.*progress here is unchanged/,
      ],
      [{ kind: "history_rewritten" }, /changed or removed outside KGPractica/],
      [{ kind: "installation_changed" }, /also submitted from another computer/],
    ] as const)("explains what the check found (%o) without blame", async (notice, text) => {
      setup(
        services({
          status: () => Promise.resolve(LINKED),
          getFork: () => Promise.resolve(FORK),
          submissionStatus: () =>
            Promise.resolve({ fork: FORK, last: RECORD, pending: null, flags: [] }),
          submitWork: () =>
            Promise.resolve<SubmitOutcome>({
              status: "submitted",
              record: RECORD,
              commit_url: `${RECORD.remote_url}/commit/${RECORD.commit_sha}`,
              notice: notice as IntegrityNotice,
              new_flags: [],
            }),
        }),
      );
      // Before sending again, the card says when work was last sent (F29).
      expect(await screen.findByText(/^Sent at /)).toBeInTheDocument();
      await userEvent.click(await screen.findByRole("button", { name: "Send now" }));
      expect(await screen.findByRole("note")).toHaveTextContent(text);
    });

    it("keeps work safe when GitHub can't be reached, and says how to retry", async () => {
      let pending = false;
      setup(
        services({
          status: () => Promise.resolve(LINKED),
          getFork: () => Promise.resolve(FORK),
          submissionStatus: () =>
            Promise.resolve({
              fork: FORK,
              last: null,
              pending: pending
                ? {
                    id: 1,
                    kind: "submit",
                    state: "failed" as const,
                    tries: 1,
                    last_error: "GitHub could not be reached",
                    payload: {},
                    created_at: "2026-12-14T10:00:00Z",
                    updated_at: "2026-12-14T10:00:00Z",
                  }
                : null,
              flags: [],
            }),
          submitWork: () => {
            pending = true;
            return Promise.resolve<SubmitOutcome>({
              status: "pending",
              reason: "GitHub could not be reached",
            });
          },
        }),
      );
      expect(await screen.findByText("You haven't sent any work yet.")).toBeInTheDocument();
      await userEvent.click(await screen.findByRole("button", { name: "Send now" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Nothing is lost");
      expect(screen.getByRole("button", { name: "Send now" })).toBeEnabled();
    });

    it("shows a submission that did not reach GitHub last time", async () => {
      setup(
        services({
          status: () => Promise.resolve(LINKED),
          getFork: () => Promise.resolve(FORK),
          submissionStatus: () =>
            Promise.resolve({
              fork: FORK,
              last: RECORD,
              pending: {
                id: 2,
                kind: "submit",
                state: "failed" as const,
                tries: 2,
                last_error: "GitHub could not be reached",
                payload: {},
                created_at: "2026-12-14T10:00:00Z",
                updated_at: "2026-12-14T10:00:00Z",
              },
              flags: [],
            }),
        }),
      );
      expect(await screen.findByRole("note")).toHaveTextContent("didn't reach GitHub.");
      expect(screen.getByText("Last error").closest("details")).toHaveTextContent(
        "GitHub could not be reached",
      );
      expect(await screen.findByText(/3 new records since you last sent/)).toBeInTheDocument();
    });

    it("is not offered before the submission space exists", async () => {
      setup(services({ status: () => Promise.resolve(LINKED) }));
      await screen.findByRole("heading", { name: "Your submission space" });
      expect(screen.queryByRole("heading", { name: "Send your work" })).toBeNull();
    });
  });
});

it("stops polling after cancelling device sign-in and offers browser recovery", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const poll = vi
    .fn<GitHubServices["poll"]>()
    .mockResolvedValue({ status: "pending", interval: 5 });
  setup(services({ poll, openUrl: () => Promise.reject(new Error("unavailable")) }));
  await userEvent.click(await screen.findByRole("button", { name: "Connect GitHub" }));
  await userEvent.click(await screen.findByRole("button", { name: "Open GitHub" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("https://github.com/login/device");
  await userEvent.click(screen.getByRole("button", { name: "Cancel sign-in" }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(6000);
  });
  expect(poll).not.toHaveBeenCalled();
  expect(screen.queryByText("ABCD-1234")).toBeNull();
  expect(screen.getByRole("button", { name: "Connect GitHub" })).toBeInTheDocument();
});
