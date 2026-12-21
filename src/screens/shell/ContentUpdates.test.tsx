import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import type { InstalledCourse } from "../../ipc/bindings/InstalledCourse";
import type { UpdateCheck } from "../../ipc/bindings/UpdateCheck";
import type { UpdateDiff } from "../../ipc/bindings/UpdateDiff";
import { mockCommands } from "../../test/ipc";
import { ContentUpdates, type UpdateServices } from "./ContentUpdates";

const COURSE: InstalledCourse = {
  content_id: "py",
  title: "Python",
  source_url: "https://github.com/o/r",
  ref_name: "v1.0.0",
  commit_sha: "a".repeat(40),
  content_version: "1.0.0",
  installed_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
};
const V1 = { commit_sha: COURSE.commit_sha, ref_name: "v1.0.0", content_version: "1.0.0" };
const V2 = { commit_sha: "b".repeat(40), ref_name: "v1.1.0", content_version: "1.1.0" };
const EMPTY: UpdateDiff = {
  modules_added: [],
  modules_removed: [],
  lessons_changed: [],
  activities_added: [],
  activities_retired: [],
  activities_changed: [],
  features_added: [],
  trainer_keys_added: [],
  trainer_keys_removed: [],
};

function check(over: Partial<UpdateCheck> = {}): UpdateCheck {
  return {
    current: V1,
    follows_release: true,
    newer_releases: ["v1.1.0"],
    branch_moved: false,
    previous: null,
    ...over,
  };
}

function services(over: Partial<UpdateServices> = {}): UpdateServices {
  return {
    check: vi.fn(() => Promise.resolve(check())),
    prepare: vi.fn(
      (
        _id: string,
        _ref: string,
        onProgress: (s: "downloading" | "validating" | "comparing") => void,
      ) => {
        onProgress("validating");
        return Promise.resolve({
          status: "ready" as const,
          from: V1,
          to: V2,
          diff: {
            ...EMPTY,
            lessons_changed: ["Basics"],
            activities_retired: [{ module_title: "Basics", activity_id: "ord-1" }],
          },
        });
      },
    ),
    apply: vi.fn(() =>
      Promise.resolve({ ...COURSE, ref_name: "v1.1.0", content_version: "1.1.0" }),
    ),
    cancel: vi.fn(() => Promise.resolve()),
    rollback: vi.fn(() => Promise.resolve(COURSE)),
    ...over,
  };
}

function show(s: UpdateServices) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ContentUpdates course={COURSE} services={s} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mockCommands({ check_course_source: () => ({ status: "verified", checked_at: null }) });
});

describe("ContentUpdates", () => {
  it.each([
    ["not_verified", /SOI-AD has not reviewed this version/],
    ["withdrawn", /then withdrew it/],
    ["unknown", /could not check whether SOI-AD reviewed/],
  ])("warns before an update that is %s, but allows it", async (status, warning) => {
    const refs: unknown[] = [];
    mockCommands({
      check_course_source: ({ refName }) => {
        refs.push(refName);
        return { status, checked_at: null };
      },
    });
    const s = services();
    show(s);
    await userEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    await userEvent.click(await screen.findByRole("button", { name: "Review v1.1.0" }));
    expect(await screen.findByText(warning)).toBeTruthy();
    // The new version is checked, not the installed one.
    expect(refs).toEqual(["v1.1.0"]);
    await userEvent.click(screen.getByRole("button", { name: "Update to 1.1.0 anyway" }));
    expect(s.apply).toHaveBeenCalledWith("py");
  });

  it("checks, reviews the changes and updates only when asked", async () => {
    const s = services();
    const { container } = show(s);
    expect(s.check).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    expect(await screen.findByText(/newer release is available/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Review v1.1.0" }));
    expect(await screen.findByText("Version 1.0.0 → 1.1.0")).toBeTruthy();
    expect(screen.getByText("Basics")).toBeTruthy();
    expect(screen.getByText("ord-1 (Basics)")).toBeTruthy();
    expect(
      screen.getByText(/attempts and XP for activities no longer in the course are kept/),
    ).toBeTruthy();
    expect(s.apply).not.toHaveBeenCalled();
    expect((await axe(container)).violations).toEqual([]);
    await userEvent.click(await screen.findByRole("button", { name: "Update to 1.1.0" }));
    expect(await screen.findByText(/You now have\s+version 1.1.0/)).toBeTruthy();
    expect(s.apply).toHaveBeenCalledWith("py");
  });

  it("shows who gains and loses access to encrypted work before updating", async () => {
    const s = services({
      prepare: vi.fn(() =>
        Promise.resolve({
          status: "ready" as const,
          from: V1,
          to: V2,
          diff: { ...EMPTY, trainer_keys_added: ["age1new"], trainer_keys_removed: ["age1old"] },
        }),
      ),
    });
    const { container } = show(s);
    await userEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    await userEvent.click(await screen.findByRole("button", { name: "Review v1.1.0" }));
    expect(await screen.findByText("age1new")).toBeTruthy();
    expect(screen.getByText(/whoever holds an added key can read/)).toBeTruthy();
    expect(screen.getByText("age1old")).toBeTruthy();
    expect(screen.queryByText(/No lessons or activities change/)).toBeNull();
    expect(s.apply).not.toHaveBeenCalled();
    expect((await axe(container)).violations).toEqual([]);
  });

  it("cancelling discards the download", async () => {
    const s = services();
    show(s);
    await userEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    await userEvent.click(await screen.findByRole("button", { name: "Review v1.1.0" }));
    await userEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(s.cancel).toHaveBeenCalledWith("py");
    expect(s.apply).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Check for updates" })).toBeTruthy();
  });

  it("says when the course is up to date and offers going back", async () => {
    const s = services({
      check: vi.fn(() => Promise.resolve(check({ newer_releases: [], previous: V2 }))),
    });
    show(s);
    await userEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    expect(await screen.findByText(/You have the newest release/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Go back to version 1.1.0" }));
    expect(await screen.findByText("Switched back")).toBeTruthy();
    expect(s.rollback).toHaveBeenCalledWith("py");
  });

  it("offers a moved branch", async () => {
    const s = services({
      check: vi.fn(() =>
        Promise.resolve(
          check({
            follows_release: false,
            newer_releases: [],
            branch_moved: true,
            current: { ...V1, ref_name: "main" },
          }),
        ),
      ),
    });
    show(s);
    await userEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    await userEvent.click(await screen.findByRole("button", { name: "Review the changes" }));
    expect(s.prepare).toHaveBeenCalledWith("py", "main", expect.any(Function));
  });

  it("explains content this app cannot use, changing nothing", async () => {
    const s = services({
      prepare: vi.fn(() =>
        Promise.resolve({
          status: "invalid" as const,
          diagnostics: {
            diagnostics: [
              {
                severity: "error" as const,
                code: "feature",
                file: null,
                location: null,
                message: "needs activity:fill-blanks@2",
              },
            ],
          },
        }),
      ),
    });
    show(s);
    await userEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    await userEvent.click(await screen.findByRole("button", { name: "Review v1.1.0" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "needs activity:fill-blanks@2",
    );
    expect(s.apply).not.toHaveBeenCalled();
  });

  it("shows errors (offline) and lets the learner try again", async () => {
    const s = services({
      check: vi.fn(() => Promise.reject({ code: "network", message: "offline" })),
    });
    show(s);
    await userEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Check for updates" })).toBeTruthy();
  });
});
