import { QueryClient } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { describe, expect, it } from "vitest";
import { App } from "./App";
import type { CourseList } from "./ipc/bindings/CourseList";
import { APP_INFO, course, mockCommands, TEACHER_PROFILE } from "./test/ipc";
import { chooseOption } from "./test/select";

function renderApp() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<App client={client} />);
}

const READY = { status: "ready", version: "2.47.0", minimum: "2.34", message: null };
const PREVIEW = {
  url: "https://github.com/kgkite/python-basics",
  owner: "kgkite",
  repo: "python-basics",
  visibility: "public",
  default_branch: "main",
  branches: ["main"],
  tags: ["v1.1.0", "v1.0.0"],
};

const SIGNED_IN = () => ({
  configured: true,
  persistent: true,
  account: { login: "asha", id: 7 },
});
const FORK = {
  owner: "asha",
  repo: "python-basics",
  html_url: "https://github.com/asha/python-basics",
  default_branch: "main",
  linked_at: "2026-01-01T00:00:00Z",
};

describe("Welcome", () => {
  it("guides the learner when Git is missing and checks again", async () => {
    let installed = false;
    const calls = mockCommands({
      list_courses: () => ({ archived: [], courses: [], active: null }),
      get_app_info: () => APP_INFO,
      github_status: SIGNED_IN,
      check_git: () =>
        installed ? READY : { status: "missing", version: null, minimum: "2.34", message: null },
    });
    renderApp();
    expect(
      await screen.findByRole("heading", { name: "Git is needed to download courses" }),
    ).toBeInTheDocument();
    expect(await screen.findByText(/Git for Windows/)).toBeInTheDocument();
    installed = true;
    await userEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(await screen.findByLabelText("Course address")).toBeInTheDocument();
    expect(calls.filter((c) => c === "check_git")).toHaveLength(2);
  });

  it("rejects non-GitHub addresses without calling the native side", async () => {
    const calls = mockCommands({
      list_courses: () => ({ archived: [], courses: [], active: null }),
      get_app_info: () => APP_INFO,
      github_status: SIGNED_IN,
      check_git: () => READY,
    });
    renderApp();
    const input = await screen.findByLabelText("Course address");
    await userEvent.type(input, "https://gitlab.com/a/b");
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter the course address your trainer gave you",
    );
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(calls).not.toContain("preview_course_source");
  });

  it("previews, installs, and opens the course", async () => {
    let list: CourseList = { archived: [], courses: [], active: null };
    let forked = false;
    const seen: Record<string, unknown>[] = [];
    mockCommands({
      list_courses: () => list,
      get_app_info: () => APP_INFO,
      github_status: SIGNED_IN,
      check_git: () => READY,
      preview_course_source: (args) => {
        seen.push(args);
        return PREVIEW;
      },
      install_course: (args) => {
        seen.push(args);
        list = { archived: [], courses: [course()], active: "python-basics" };
        return { status: "installed", course: course() };
      },
      get_fork: () => (forked ? FORK : null),
      link_fork: (args) => {
        seen.push(args);
        forked = true;
        return FORK;
      },
    });
    renderApp();
    await userEvent.type(await screen.findByLabelText("Course address"), PREVIEW.url);
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));

    // The course is public, and so will be the fork.
    expect(await screen.findAllByText("Public")).toHaveLength(2);
    const newest = screen.getByRole("radio", { name: /Version v1\.1\.0 \(newest\)/ });
    expect(newest).toBeChecked();
    await userEvent.click(screen.getByRole("radio", { name: /Version v1\.0\.0/ }));
    // Whose account the copy goes to, and that it is public, is shown before anything is created.
    expect(screen.getByRole("note", { name: "Your copy on GitHub" })).toHaveTextContent(
      /your account, @asha\.\W*Public/,
    );
    await userEvent.click(screen.getByRole("button", { name: "Download and set up" }));

    expect(
      await screen.findByRole("heading", { level: 2, name: "Python Basics" }),
    ).toBeInTheDocument();
    expect(seen[0]).toEqual({ url: PREVIEW.url });
    expect(seen[1]).toMatchObject({ url: PREVIEW.url, refName: "v1.0.0" });
    // The fork is made right after the download, before the course opens (ADR-0019).
    expect(seen[2]).toMatchObject({ contentId: "python-basics" });
    expect(screen.queryByText(/Saved on this computer/i)).toBeNull();
  });

  it("explains a repository that cannot be found", async () => {
    mockCommands({
      list_courses: () => ({ archived: [], courses: [], active: null }),
      get_app_info: () => APP_INFO,
      github_status: SIGNED_IN,
      check_git: () => READY,
      preview_course_source: () => {
        throw {
          code: "repository_not_found",
          message: "the repository was not found, or it is private",
        };
      },
    });
    renderApp();
    await userEvent.type(await screen.findByLabelText("Course address"), PREVIEW.url);
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /couldn't find a course at that address/,
    );
  });

  it("lists validation problems and installs nothing", async () => {
    mockCommands({
      list_courses: () => ({ archived: [], courses: [], active: null }),
      get_app_info: () => APP_INFO,
      github_status: SIGNED_IN,
      check_git: () => READY,
      preview_course_source: () => PREVIEW,
      install_course: () => ({
        status: "invalid",
        diagnostics: {
          diagnostics: [
            {
              severity: "error",
              code: "feature_unsupported",
              file: "manifest.json",
              location: "/required_features",
              message: "this app does not support `activity:hologram@1`",
            },
            {
              severity: "warning",
              code: "long_section",
              file: null,
              location: null,
              message: "long",
            },
          ],
        },
      }),
    });
    renderApp();
    await userEvent.type(await screen.findByLabelText("Course address"), PREVIEW.url);
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    await userEvent.click(await screen.findByRole("button", { name: "Download and set up" }));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText(/has 1 problem,/)).toBeInTheDocument();
    expect(within(alert).getByText(/activity:hologram@1/)).toBeInTheDocument();
    expect(within(alert).queryByText("long")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Choose another version" }));
    expect(await screen.findByRole("button", { name: "Download and set up" })).toBeInTheDocument();
  });

  it("has no detectable accessibility violations", async () => {
    mockCommands({
      list_courses: () => ({ archived: [], courses: [course()], active: null }),
      get_app_info: () => APP_INFO,
      github_status: SIGNED_IN,
      check_git: () => READY,
    });
    const { container } = renderApp();
    await screen.findByRole("button", { name: "Open Python Basics" });
    await screen.findByLabelText("Course address");
    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });

  it("shows five setup steps and asks for GitHub before the course address", async () => {
    let connected = false;
    let approved = false;
    const calls = mockCommands({
      list_courses: () => ({ archived: [], courses: [], active: null }),
      get_app_info: () => APP_INFO,
      check_git: () => READY,
      github_status: () => (connected ? SIGNED_IN() : { ...SIGNED_IN(), account: null }),
      github_sign_in_start: () => ({
        user_code: "ABCD-1234",
        verification_uri: "https://github.com/login/device",
        expires_in: 900,
        interval: 0,
      }),
      github_sign_in_poll: () => {
        if (!approved) return { status: "pending", interval: 0.05 };
        connected = true;
        return { status: "connected", account: { login: "asha", id: 7 } };
      },
    });
    const { container } = renderApp();
    expect(
      await screen.findByRole("heading", { name: "Connect your GitHub account" }),
    ).toBeInTheDocument();
    const steps = screen.getByRole("list", { name: "Setup steps" });
    const items = within(steps).getAllByRole("listitem");
    expect(items).toHaveLength(5);
    expect(items[0]).toHaveTextContent("This computer, done");
    expect(items[1]).toHaveTextContent("About you, done");
    expect(items[2]).toHaveAttribute("aria-current", "step");
    expect(items[2]).toHaveTextContent("GitHub, current step");
    expect(screen.queryByLabelText("Course address")).toBeNull();
    expect((await axe(container)).violations).toEqual([]);

    await userEvent.click(screen.getByRole("button", { name: "Connect GitHub" }));
    expect(await screen.findByText("ABCD-1234")).toBeInTheDocument();
    expect(screen.getByText(/Waiting for you to approve/)).toBeInTheDocument();
    approved = true;
    // Approved on GitHub: the next step opens by itself.
    expect(await screen.findByLabelText("Course address")).toBeInTheDocument();
    expect(calls).toContain("github_sign_in_poll");
  });

  it("stops at the GitHub step when this build has no client id", async () => {
    mockCommands({
      list_courses: () => ({ archived: [], courses: [], active: null }),
      get_app_info: () => APP_INFO,
      check_git: () => READY,
      github_status: () => ({ configured: false, persistent: true, account: null }),
    });
    renderApp();
    expect(await screen.findByRole("note")).toHaveTextContent(
      "GitHub sign-in is not set up in this copy of KGPractica.",
    );
    expect(screen.queryByRole("button", { name: "Connect GitHub" })).toBeNull();
    expect(screen.queryByLabelText("Course address")).toBeNull();
  });

  it("keeps the course installed when the fork fails, and finishes on retry", async () => {
    let list: CourseList = { archived: [], courses: [], active: null };
    let attempts = 0;
    let forked = false;
    mockCommands({
      list_courses: () => list,
      get_app_info: () => APP_INFO,
      github_status: SIGNED_IN,
      check_git: () => READY,
      preview_course_source: () => PREVIEW,
      install_course: () => {
        list = { archived: [], courses: [course()], active: "python-basics" };
        return { status: "installed", course: course() };
      },
      get_fork: () => (forked ? FORK : null),
      link_fork: () => {
        attempts += 1;
        if (attempts === 1) throw { code: "network", message: "GitHub could not be reached" };
        forked = true;
        return FORK;
      },
    });
    renderApp();
    await userEvent.type(await screen.findByLabelText("Course address"), PREVIEW.url);
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    await userEvent.click(await screen.findByRole("button", { name: "Download and set up" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The course is installed on this computer.");
    expect(screen.queryByRole("button", { name: "Back to course address" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("heading", { level: 2, name: "Python Basics" }),
    ).toBeInTheDocument();
    expect(attempts).toBe(2);
  });

  it("asks to finish setup for a course that has no fork yet", async () => {
    let forked = false;
    mockCommands({
      list_courses: () => ({ archived: [], courses: [course()], active: "python-basics" }),
      get_app_info: () => APP_INFO,
      github_status: SIGNED_IN,
      get_fork: () => (forked ? FORK : null),
      link_fork: () => {
        forked = true;
        return FORK;
      },
    });
    const { container } = renderApp();
    expect(
      await screen.findByRole("heading", { level: 1, name: "Finish setting up Python Basics" }),
    ).toBeInTheDocument();
    expect(await screen.findByRole("region", { name: "Finish setup" })).toHaveTextContent(
      "Signed in as @asha",
    );
    expect((await axe(container)).violations).toEqual([]);
    // Nothing is created on GitHub until the learner asks.
    await userEvent.click(screen.getByRole("button", { name: "Set up my GitHub copy" }));
    expect(
      await screen.findByRole("heading", { level: 2, name: "Python Basics" }),
    ).toBeInTheDocument();
  });
});

describe("About you (ADR-0021)", () => {
  const NO_PROFILE = () => ({ profile: null, register_example: "711726UCS123" });

  it("asks for name and register number after Git, shows them back, then saves", async () => {
    let saved: Record<string, unknown> | null = null;
    mockCommands({
      list_courses: () => ({ archived: [], courses: [], active: null }),
      get_app_info: () => APP_INFO,
      check_git: () => READY,
      get_student_profile: () =>
        saved
          ? {
              profile: { ...saved, recorded_at: "2026-12-14T10:00:00Z" },
              register_example: "711726UCS123",
            }
          : NO_PROFILE(),
      set_student_profile: (args) => {
        const reg = String(args.registerNumber).toUpperCase();
        if (!/^[0-9]{6}[A-Z]{3}[0-9]{3}$/.test(reg))
          throw {
            code: "invalid_argument",
            message: "Enter your full register number, like 711726UCS123.",
          };
        saved = { name: String(args.name), register_number: reg };
        return { ...saved, recorded_at: "2026-12-14T10:00:00Z" };
      },
    });
    const { container } = renderApp();
    expect(await screen.findByRole("heading", { name: "About you" })).toBeInTheDocument();
    const steps = screen.getByRole("list", { name: "Setup steps" });
    expect(within(steps).getAllByRole("listitem")[1]).toHaveTextContent("About you, current step");
    expect((await axe(container)).violations).toEqual([]);

    // Empty fields are caught before anything is saved.
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText("Enter your name.")).toBeInTheDocument();
    expect(screen.getByLabelText("Your name")).toHaveFocus();

    await userEvent.type(screen.getByLabelText("Your name"), "Asha R");
    await userEvent.type(screen.getByLabelText("Register number"), "26ucs34");
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    const check = screen.getByRole("group", { name: "Check your details" });
    expect(check).toHaveTextContent("26UCS34");
    await userEvent.click(within(check).getByRole("button", { name: "Yes, these are right" }));
    // The app refuses a short register number, and says so next to the field.
    expect(await screen.findByRole("alert")).toHaveTextContent("like 711726UCS123");
    expect(saved).toBeNull();

    const reg = screen.getByLabelText("Register number");
    await userEvent.clear(reg);
    await userEvent.type(reg, "711726ucs123");
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("group", { name: "Check your details" })).toHaveTextContent(
      "711726UCS123",
    );
    await userEvent.click(screen.getByRole("button", { name: "Yes, these are right" }));
    expect(
      await screen.findByRole("heading", { name: "Connect your GitHub account" }),
    ).toBeInTheDocument();
    expect(saved).toEqual({ name: "Asha R", register_number: "711726UCS123" });
  });

  it("lets a teacher give an employee ID and department, then shows Teach", async () => {
    let saved: Record<string, unknown> | null = null;
    mockCommands({
      list_courses: () => ({ archived: [], courses: [], active: null }),
      get_app_info: () => APP_INFO,
      check_git: () => READY,
      github_status: SIGNED_IN,
      get_student_profile: () =>
        saved
          ? { ...TEACHER_PROFILE(), profile: { ...saved, recorded_at: "2026-12-23T10:00:00Z" } }
          : { ...TEACHER_PROFILE(), profile: null },
      set_teacher_profile: (args) => {
        saved = {
          name: String(args.name),
          register_number: String(args.employeeId),
          role: "teacher",
          department: String(args.department),
        };
        return { ...saved, recorded_at: "2026-12-23T10:00:00Z" };
      },
    });
    const { container } = renderApp();
    const group = await screen.findByRole("group", { name: "Who is using this computer?" });
    expect(within(group).getByRole("radio", { name: /A student/ })).toBeChecked();
    // Students never see a way into Teach during setup.
    expect(screen.queryByRole("link", { name: /Teach/ })).toBeNull();
    await userEvent.click(within(group).getByRole("radio", { name: /A teacher/ }));
    expect(screen.queryByLabelText("Register number")).toBeNull();
    expect((await axe(container)).violations).toEqual([]);
    await userEvent.type(screen.getByLabelText("Your name"), "Lakshmi K");
    await userEvent.type(screen.getByLabelText("Employee ID"), "900 001");
    await chooseOption("Department", "Information Technology");
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("group", { name: "Check your details" })).toHaveTextContent("900001");
    await userEvent.click(screen.getByRole("button", { name: "Yes, these are right" }));
    expect(
      await screen.findByRole("link", { name: "Go to Teach to make or share a course" }),
    ).toBeInTheDocument();
    // Teachers can learn too: the course address is still offered.
    expect(screen.getByLabelText("Course address")).toBeInTheDocument();
    expect(saved).toEqual({
      name: "Lakshmi K",
      register_number: "900001",
      role: "teacher",
      department: "Information Technology",
    });
  });

  it("shows students no way into Teach", async () => {
    mockCommands({
      list_courses: () => ({ archived: [], courses: [course()], active: "python-basics" }),
      get_app_info: () => APP_INFO,
      github_status: SIGNED_IN,
      get_fork: () => FORK,
    });
    renderApp();
    expect(
      await screen.findByRole("heading", { level: 2, name: "Python Basics" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Settings" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Teach" })).toBeNull();
  });

  it("shows teachers Teach in the top bar", async () => {
    mockCommands({
      list_courses: () => ({ archived: [], courses: [course()], active: "python-basics" }),
      get_app_info: () => APP_INFO,
      github_status: SIGNED_IN,
      get_fork: () => FORK,
      get_student_profile: TEACHER_PROFILE,
    });
    renderApp();
    expect(await screen.findByRole("link", { name: "Teach" })).toBeInTheDocument();
  });

  it("asks a learner from an earlier version for details, then renames their copy", async () => {
    let saved = false;
    const links: string[] = [];
    mockCommands({
      list_courses: () => ({ archived: [], courses: [course()], active: "python-basics" }),
      get_app_info: () => APP_INFO,
      github_status: SIGNED_IN,
      get_fork: () => FORK,
      get_student_profile: () =>
        saved
          ? {
              profile: {
                name: "Asha R",
                register_number: "711726UCS123",
                recorded_at: "2026-12-14T10:00:00Z",
              },
              register_example: "711726UCS123",
            }
          : NO_PROFILE(),
      set_student_profile: () => {
        saved = true;
        return { name: "Asha R", register_number: "711726UCS123", recorded_at: "x" };
      },
      link_fork: (args) => {
        links.push(String(args.contentId));
        return FORK;
      },
    });
    renderApp();
    expect(
      await screen.findByRole("heading", { level: 1, name: "Finish setting up Python Basics" }),
    ).toBeInTheDocument();
    await userEvent.type(await screen.findByLabelText("Your name"), "Asha R");
    await userEvent.type(screen.getByLabelText("Register number"), "711726UCS123");
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, these are right" }));
    // The existing copy is renamed after the register number, then the course opens.
    expect(
      await screen.findByRole("heading", { level: 2, name: "Python Basics" }),
    ).toBeInTheDocument();
    expect(links).toEqual(["python-basics"]);
  });
});

describe("Shell", () => {
  it("opens the active course and navigates by keyboard", async () => {
    mockCommands({
      list_courses: () => ({
        archived: [],
        courses: [course(), course("sql-intro", "SQL Intro")],
        active: "sql-intro",
      }),
      get_app_info: () => APP_INFO,
    });
    const { container } = renderApp();
    // Home: the active course is the one to continue.
    expect(await screen.findByRole("heading", { level: 2, name: "SQL Intro" })).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");

    screen.getByRole("link", { name: "Settings" }).focus();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Switch to Python Basics" })).toBeInTheDocument();
    expect(await screen.findByText(/KGPractica 0\.1\.0/)).toBeInTheDocument();
    expect((await axe(container)).violations).toEqual([]);
  });

  it("switches course", async () => {
    let active = "sql-intro";
    mockCommands({
      list_courses: () => ({
        archived: [],
        courses: [course(), course("sql-intro", "SQL Intro")],
        active,
      }),
      get_app_info: () => APP_INFO,
      select_course: (args) => {
        active = String(args.contentId);
        return { archived: [], courses: [course(), course("sql-intro", "SQL Intro")], active };
      },
    });
    renderApp();
    await userEvent.click(await screen.findByRole("link", { name: "Settings" }));
    await userEvent.click(await screen.findByRole("button", { name: "Switch to Python Basics" }));
    expect(await screen.findByText("Current")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: "Home" }));
    expect(
      await screen.findByRole("heading", { level: 2, name: "Python Basics" }),
    ).toBeInTheDocument();
  });

  it("shows a recoverable error when progress storage is unavailable", async () => {
    let broken = true;
    mockCommands({
      list_courses: () => {
        if (broken)
          throw {
            code: "storage_unavailable",
            message: "the progress database was created by a newer KGPractica",
          };
        return { archived: [], courses: [course()], active: "python-basics" };
      },
      get_app_info: () => APP_INFO,
    });
    renderApp();
    expect(await screen.findByRole("alert")).toHaveTextContent("newer KGPractica");
    broken = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("heading", { level: 2, name: "Python Basics" }),
    ).toBeInTheDocument();
  });
});

it("restores the last removed course without a second GitHub sign-in", async () => {
  const visible = { archived: [], courses: [course()], active: "python-basics" };
  const removed = { courses: [], active: null, archived: [course()] };
  const calls = mockCommands({
    list_courses: () => visible,
    get_app_info: () => APP_INFO,
    check_git: () => READY,
    github_status: SIGNED_IN,
    archive_course: () => removed,
    select_course: () => visible,
  });
  renderApp();
  await userEvent.click(await screen.findByRole("link", { name: "Settings" }));
  await userEvent.click(
    await screen.findByRole("button", { name: "Remove Python Basics from library" }),
  );
  // It asks first, and says nothing is lost.
  const confirm = screen.getByRole("dialog", { name: "Remove Python Basics from your library?" });
  expect(confirm).toHaveTextContent("Your progress and submitted work are kept");
  await userEvent.click(within(confirm).getByRole("button", { name: "Remove from library" }));
  await userEvent.click(await screen.findByText(/Removed courses/));
  await userEvent.click(await screen.findByRole("button", { name: "Restore Python Basics" }));
  expect(
    await screen.findByRole("heading", { level: 2, name: "Python Basics" }),
  ).toBeInTheDocument();
  expect(calls).not.toContain("github_sign_in_start");
});

it("keeps a large library out of course setup and returns to Settings on cancel", async () => {
  const courses = Array.from({ length: 100 }, (_, n) => course("class-" + n, "Workshop " + n));
  mockCommands({
    list_courses: () => ({ active: "class-0", courses, archived: [course()] }),
    get_app_info: () => APP_INFO,
    github_status: SIGNED_IN,
    check_git: () => READY,
  });
  renderApp();
  await userEvent.click(await screen.findByRole("link", { name: "Settings" }));
  const search = await screen.findByRole("searchbox", { name: "Search courses" });
  expect(screen.getAllByRole("button", { name: /^Remove .+ from library$/ })).toHaveLength(5);
  await userEvent.type(search, "Workshop 99");
  expect(screen.getByText("Workshop 99")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Add a course" }));
  expect(await screen.findByLabelText("Course address")).toBeInTheDocument();
  expect(screen.queryByText(/Workshop/)).toBeNull();
  expect(screen.queryByText(/Removed courses/)).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(await screen.findByRole("heading", { name: "Settings" })).toBeInTheDocument();
});
it("opens GitHub registration before requesting a sign-in code", async () => {
  let url = "";
  const calls = mockCommands({
    list_courses: () => ({ active: null, courses: [], archived: [] }),
    get_app_info: () => APP_INFO,
    github_status: () => ({ ...SIGNED_IN(), account: null }),
    check_git: () => READY,
    open_external_url: (args) => {
      url = String(args.url);
    },
  });
  renderApp();
  await userEvent.click(await screen.findByRole("button", { name: /Create a GitHub account/ }));
  expect(url).toBe("https://github.com/signup");
  expect(calls).not.toContain("github_sign_in_start");
  expect(screen.getByText(/Finish creating/)).toBeInTheDocument();
});

it("opens one settings section at a time", async () => {
  mockCommands({
    list_courses: () => ({ active: "python-basics", courses: [course()], archived: [] }),
    get_app_info: () => APP_INFO,
    check_git: () => READY,
    github_status: SIGNED_IN,
  });
  renderApp();
  await userEvent.click(await screen.findByRole("link", { name: "Settings" }));
  const nav = await screen.findByRole("navigation", { name: "Settings sections" });
  for (const [tab, title] of [
    ["Profile & GitHub", "Your details"],
    ["Appearance", "Display"],
    ["Learning tools", "Accessibility"],
    ["Data & updates", "Your data"],
    ["Library", "Courses"],
  ] as const) {
    const button = within(nav).getByRole("button", { name: tab });
    await userEvent.click(button);
    expect(button).toHaveAttribute("aria-current", "page");
    expect(await screen.findByRole("heading", { name: title })).toBeInTheDocument();
    if (tab !== "Library")
      expect(screen.queryByRole("button", { name: "Add a course" })).toBeNull();
  }
});

it("opens Teach with no courses and returns to learning", async () => {
  let requests = 0;
  mockCommands({
    get_student_profile: TEACHER_PROFILE,
    list_courses: () => ({ archived: [], courses: [], active: null }),
    get_app_info: () => APP_INFO,
    github_status: SIGNED_IN,
    check_git: () => READY,
    sync_teaching: (args) => {
      requests++;
      expect(args).toEqual({ organization: null });
      return { courses: [], organizations: [], incomplete: false, check_membership: false };
    },
  });
  renderApp();
  await userEvent.click(
    await screen.findByRole("link", { name: "Go to Teach to make or share a course" }),
  );
  expect(await screen.findByText("No courses found")).toBeInTheDocument();
  expect(requests).toBe(1);
  await userEvent.click(screen.getByRole("link", { name: "Back to learning" }));
  expect(await screen.findByLabelText("Course address")).toBeInTheDocument();
});

it("asks for one sign-in, with organization access, when the GitHub sign-in ended", async () => {
  const user = userEvent.setup();
  const starts: unknown[] = [];
  mockCommands({
    get_student_profile: TEACHER_PROFILE,
    list_courses: () => ({ archived: [], courses: [], active: null }),
    get_app_info: () => APP_INFO,
    github_status: SIGNED_IN,
    check_git: () => READY,
    sync_teaching: () => {
      throw { code: "not_connected", message: "Your GitHub sign-in is no longer valid." };
    },
    github_sign_in_start: (args) => {
      starts.push(args);
      return {
        user_code: "ABCD-1234",
        verification_uri: "https://github.com/login/device",
        expires_in: 900,
        interval: 5,
      };
    },
  });
  renderApp();
  await user.click(
    await screen.findByRole("link", { name: "Go to Teach to make or share a course" }),
  );
  expect(await screen.findByText("Sign in to GitHub again")).toBeInTheDocument();
  expect(screen.queryByText("Missing an organization?")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /Connect GitHub/ }));
  expect(await screen.findByText("ABCD-1234")).toBeInTheDocument();
  expect(starts).toEqual([{ organizations: true }]);
});

it("shows SOI-AD owners the courses waiting for their approval", async () => {
  const user = userEvent.setup();
  const waiting = (request: number, mine: boolean) => ({
    request,
    title: `Course ${String(request)}`,
    repository: "SOI-AD/x-course",
    version: "1.0.0",
    author: mine ? "me" : "ada",
    mine,
    sent_at: "2026-12-22T10:00:00Z",
    update: false,
    check: "passed",
    changes_requested: false,
    ai: null,
  });
  mockCommands({
    get_student_profile: TEACHER_PROFILE,
    list_courses: () => ({ archived: [], courses: [], active: null }),
    get_app_info: () => APP_INFO,
    github_status: SIGNED_IN,
    check_git: () => READY,
    sync_teaching: () => ({
      organizations: [],
      check_membership: false,
      incomplete: false,
      encrypted: {},
      courses: [],
    }),
    // The owner's own course does not count as waiting for them.
    list_reviews: () => ({ owner: true, courses: [waiting(1, false), waiting(2, true)] }),
  });
  renderApp();
  await user.click(
    await screen.findByRole("link", { name: "Go to Teach to make or share a course" }),
  );
  await user.click(await screen.findByRole("link", { name: "Approvals 1 waiting" }));
  expect(await screen.findByRole("heading", { name: "Approvals", level: 1 })).toBeVisible();
  expect(screen.getByRole("article", { name: /Course 1/ })).toBeVisible();
});

it("switches to an organization and opens a course gradebook", async () => {
  const user = userEvent.setup();
  mockCommands({
    get_student_profile: TEACHER_PROFILE,
    list_courses: () => ({ archived: [], courses: [], active: null }),
    get_app_info: () => APP_INFO,
    github_status: SIGNED_IN,
    check_git: () => READY,
    sync_teaching: ({ organization }) => ({
      organizations: ["College"],
      check_membership: false,
      incomplete: false,
      encrypted: {},
      courses: [
        {
          repository: organization === "College" ? "College/intro" : "me/intro",
          title: organization === "College" ? "College course" : "Personal course",
          version: "1",
          updated: "2026-12-18",
          completed: null,
          reporting: null,
          concepts: [],
        },
      ],
    }),
    course_gradebook: ({ repository }) => {
      expect(repository).toBe("College/intro");
      return {
        repository: "College/intro",
        title: "College course",
        version: "1",
        protected: false,
        readable: false,
        incomplete: false,
        modules: [],
        students: [],
      };
    },
  });
  renderApp();
  await user.click(
    await screen.findByRole("link", { name: "Go to Teach to make or share a course" }),
  );
  expect(await screen.findByText("Personal course")).toBeInTheDocument();
  await chooseOption("Courses from", "Organization · College", user);
  expect(await screen.findByText("College course")).toBeInTheDocument();
  expect(screen.queryByText("Personal course")).not.toBeInTheDocument();
  await user.click(screen.getByRole("link", { name: /College course/ }));
  expect(await screen.findByRole("heading", { name: "College course" })).toBeInTheDocument();
  expect(screen.getByText("No students yet")).toBeInTheDocument();
  await user.click(screen.getByRole("link", { name: "Your courses" }));
  // Back returns to the organization that was chosen, not to personal courses.
  expect(await screen.findByText("College course")).toBeInTheDocument();
  expect(screen.queryByText("Personal course")).not.toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "Courses from" })).toHaveTextContent(
    "Organization · College",
  );
});

it("puts courses in progress first on Teach, and keeps the tools out of a short list", async () => {
  const user = userEvent.setup();
  mockCommands({
    get_student_profile: TEACHER_PROFILE,
    list_courses: () => ({ archived: [], courses: [], active: null }),
    get_app_info: () => APP_INFO,
    github_status: SIGNED_IN,
    check_git: () => READY,
    get_ai_progress: () => null,
    list_drafts: () => [
      {
        id: "d1",
        title: "Python for Banks",
        folder: "C:\\Courses\\python-for-banks-course",
        stage: "brief",
        modules_written: 0,
        modules_planned: null,
        sent: null,
      },
    ],
    sync_teaching: () => ({
      organizations: [],
      check_membership: false,
      incomplete: false,
      encrypted: {},
      courses: [
        {
          repository: "me/intro",
          title: "Personal course",
          version: "1",
          updated: "2026-12-18",
          completed: null,
          reporting: null,
          concepts: [],
        },
      ],
    }),
  });
  renderApp();
  await user.click(
    await screen.findByRole("link", { name: "Go to Teach to make or share a course" }),
  );
  const inProgress = await screen.findByRole("list", { name: "Courses in progress" });
  expect(within(inProgress).getByRole("link", { name: /Python for Banks/ })).toBeVisible();
  expect(await screen.findByText("Personal course")).toBeInTheDocument();
  // The In progress section comes before the courses on GitHub.
  const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
  expect(headings.indexOf("In progress")).toBeLessThan(headings.indexOf("On GitHub"));
  // One course from one owner: no owner choice and no search.
  expect(screen.queryByRole("combobox", { name: "Courses from" })).toBeNull();
  expect(screen.queryByRole("searchbox", { name: "Find a course" })).toBeNull();
  expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument();
  // "Not protected" is explained once, under the list (F23).
  expect(screen.getByText(/can be read by anyone on GitHub/)).toBeInTheDocument();
});
