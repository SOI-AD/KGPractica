import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import type { CourseProgress } from "../../ipc/bindings/CourseProgress";
import type { CoursePath } from "../../ipc/bindings/CoursePath";
import type { ModuleProgress } from "../../ipc/bindings/ModuleProgress";
import type { PathModule } from "../../ipc/bindings/PathModule";
import { course, mockCommands } from "../../test/ipc";
import { CourseScreen } from "../course/CourseScreen";
import type { UpdateServices } from "../shell/ContentUpdates";
import { AccommodationSetting } from "../shell/AccommodationSetting";
import { HomeScreen } from "../shell/HomeScreen";
import { AchievementsScreen } from "./AchievementsScreen";

function module(id: string, title: string, extra: Partial<ModuleProgress> = {}): ModuleProgress {
  return {
    module_id: id,
    title,
    unlocked: true,
    waiting_for: [],
    opens_at: null,
    activities_total: 3,
    activities_passed: 0,
    activities_mastered: 0,
    required_total: 1,
    required_passed: 0,
    started: false,
    has_assessment: true,
    minimum_assessment_percent: 70,
    best_assessment_percent: null,
    complete: false,
    mastered: false,
    ...extra,
  };
}

const BADGES = [
  {
    id: "first_steps" as const,
    title: "First steps",
    how_to_earn: "Pass your first activity.",
    earned_at: "2026-12-13T10:00:00Z",
  },
  {
    id: "module_complete" as const,
    title: "Module complete",
    how_to_earn: "Complete a module.",
    earned_at: "2026-12-14T09:00:00Z",
  },
  {
    id: "course_complete" as const,
    title: "Course complete",
    how_to_earn: "Complete every module.",
    earned_at: null,
  },
];

function progress(extra: Partial<CourseProgress> = {}): CourseProgress {
  return {
    content_id: "python-basics",
    xp: 120,
    frozen_xp: 0,
    integrity_flags: [],
    completed_modules: 1,
    modules: [
      module("m1", "Values", {
        complete: true,
        mastered: true,
        started: true,
        required_passed: 1,
        best_assessment_percent: 95,
      }),
      module("m2", "Loops", { started: true, required_passed: 0 }),
      module("m3", "Functions", { unlocked: false, waiting_for: ["Loops"] }),
    ],
    achievements: BADGES,
    next: { kind: "level", module_id: "m2", title: "Loops", activity_id: "loop-2", number: 2 },
    ...extra,
  };
}

function level(
  number: number,
  state: "done" | "current" | "open" | "locked",
  title: string | null = null,
) {
  return {
    number,
    activity_id: `a${String(number)}`,
    title,
    kind: "multiple-choice",
    state,
    has_story: false,
    has_learn: false,
  };
}

function stage(id: string, title: string, extra: Partial<PathModule> = {}): PathModule {
  return {
    module_id: id,
    title,
    description: "",
    estimated_minutes: 20,
    unlocked: true,
    waiting_for: [],
    opens_at: null,
    placed_out: false,
    complete: false,
    mastered: false,
    levels: [],
    checkpoint: { state: "locked", best_percent: null, minimum_percent: 70 },
    ...extra,
  };
}

const PATH: CoursePath = {
  modules: [
    stage("m1", "Values", {
      complete: true,
      mastered: true,
      levels: [level(1, "done", "Names"), level(2, "done"), level(3, "done")],
      checkpoint: { state: "passed", best_percent: 95, minimum_percent: 70 },
    }),
    stage("m2", "Loops", {
      levels: [level(1, "done"), level(2, "current", "Count down"), level(3, "locked")],
    }),
    stage("m3", "Functions", {
      unlocked: false,
      waiting_for: ["Loops"],
      levels: [level(1, "locked"), level(2, "locked")],
    }),
  ],
  current: {
    kind: "level",
    module_id: "m2",
    module_title: "Loops",
    activity_id: "a2",
    number: 2,
  },
  placement: {
    available: false,
    offered: false,
    taken: false,
    question_count: 0,
    placed_module_title: null,
  },
};

const OUTLINE = {
  content_id: "python-basics",
  title: "Python Basics",
  description: "Learn Python from zero.",
  modules: ["m1", "m2", "m3"].map((id, i) => ({
    id,
    title: ["Values", "Loops", "Functions"][i] ?? id,
    description: "",
    order: i + 1,
    estimated_minutes: 20,
    difficulty: "beginner",
    learning_objectives: [],
    prerequisites: i === 2 ? ["m2"] : [],
    activity_count: 3,
    lesson_file: `modules/${id}/lesson.md`,
  })),
};

function wrap(children: ReactNode) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Home", () => {
  it("suggests the next step and summarizes progress", async () => {
    mockCommands({
      get_course_progress: () => progress(),
      get_course_outline: () => OUTLINE,
    });
    const { container } = wrap(<HomeScreen course={course()} />);
    expect(await screen.findByText(/^Next: level/)).toHaveTextContent("Next: level 2 of Loops.");
    expect(screen.getByRole("link", { name: "Continue" })).toHaveAttribute(
      "href",
      "/learn/m2/level?activity=loop-2",
    );
    // m1: 3 activities + checkpoint, complete; m2: 0 of 4; m3: 0 of 4 → 4 of 12.
    expect(screen.getAllByRole("progressbar", { name: "Course progress" })[0]).toHaveAttribute(
      "aria-valuenow",
      "33",
    );
    expect(screen.getByText("1 of 3")).toBeInTheDocument();
    expect(screen.getByText("120")).toBeInTheDocument();
    expect(screen.getByText("XP, points for practice")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Module complete" })).toHaveAttribute(
      "href",
      "/achievements",
    );
    expect((await axe(container)).violations).toEqual([]);
  });

  it.each([
    [
      { kind: "level", module_id: "m1", title: "Values", activity_id: "mc-1", number: 1 },
      "Continue",
      "/learn/m1/level?activity=mc-1",
    ],
    [
      { kind: "assessment", module_id: "m2", title: "Loops" },
      "Go to the checkpoint",
      "/learn/m2/quiz",
    ],
  ] as const)("links the %o step", async (next, label, href) => {
    mockCommands({
      get_course_progress: () => progress({ next }),
      get_course_outline: () => OUTLINE,
    });
    wrap(<HomeScreen course={course()} />);
    expect(await screen.findByRole("link", { name: label })).toHaveAttribute("href", href);
  });

  it("celebrates a finished course and explains failures", async () => {
    mockCommands({
      get_course_progress: () => progress({ next: { kind: "done" } }),
      get_course_outline: () => OUTLINE,
    });
    const { unmount } = wrap(<HomeScreen course={course()} />);
    expect(await screen.findByText(/completed every module/)).toBeInTheDocument();
    unmount();
    mockCommands({
      get_course_progress: () => {
        throw { code: "storage_unavailable", message: "The progress database could not be opened" };
      },
      get_course_outline: () => OUTLINE,
    });
    wrap(<HomeScreen course={course()} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be opened");
  });
});

describe("Home integrity record", () => {
  it("shows a permanent banner and frozen XP struck through", async () => {
    mockCommands({
      get_course_outline: () => OUTLINE,
      get_course_progress: () =>
        progress({
          xp: 80,
          frozen_xp: 40,
          integrity_flags: [
            {
              flag_uid: "hist-1",
              kind: "history_rewritten",
              detected_at: "2026-12-10T10:00:00Z",
              window_start: "2026-12-03T10:00:00Z",
              window_end: "2026-12-10T10:00:00Z",
              details: {},
              imported_from_fork: false,
              voided_assessments: 1,
              frozen_xp: 40,
            },
          ],
        }),
    });
    const { container } = wrap(<HomeScreen course={course()} />);
    const banner = await screen.findByRole("region", { name: "A note about your work" });
    expect(banner).toHaveTextContent("were changed or removed");
    expect(container.querySelector("s")).toHaveTextContent("40 XP");
    expect(within(banner).queryByRole("link")).toBeNull();
  });

  it("shows no banner for a clean course", async () => {
    mockCommands({ get_course_progress: () => progress(), get_course_outline: () => OUTLINE });
    wrap(<HomeScreen course={course()} />);
    await screen.findByText(/points for practice/);
    expect(screen.queryByRole("region", { name: "A note about your work" })).toBeNull();
  });
});

describe("Achievements", () => {
  it("lists earned and upcoming badges with how to earn them", async () => {
    mockCommands({ get_course_progress: () => progress() });
    const { container } = wrap(<AchievementsScreen contentId="python-basics" />);
    const earned = await screen.findByRole("region", { name: "Earned" });
    expect(within(earned).getAllByRole("listitem")).toHaveLength(2);
    // How it was earned and when are separate lines.
    expect(within(earned).getByText("Pass your first activity.")).toBeInTheDocument();
    expect(within(earned).getAllByText(/^Earned .*2026/)).toHaveLength(2);
    const upcoming = screen.getByRole("region", { name: "Still to earn" });
    expect(upcoming).toHaveTextContent("Course completeComplete every module.");
    expect(screen.getByText(/never taken away/)).toBeInTheDocument();
    expect((await axe(container)).violations).toEqual([]);
  });
});

describe("Home course grid", () => {
  it("shows every course as a card and switches or adds courses", async () => {
    mockCommands({
      get_course_progress: () => progress(),
      get_course_outline: () => OUTLINE,
      github_status: () => ({
        configured: true,
        persistent: true,
        account: { login: "asha", id: 7 },
      }),
    });
    const onSelect = vi.fn();
    const onAdd = vi.fn();
    const { container } = wrap(
      <HomeScreen
        course={course()}
        courses={{
          archived: [],
          courses: [course(), course("sql-basics", "SQL Basics")],
          active: "python-basics",
        }}
        onSelectCourse={onSelect}
        onAddCourse={onAdd}
      />,
    );
    expect(
      await screen.findByRole("heading", { level: 1, name: "Welcome back, Asha" }),
    ).toBeInTheDocument();
    const grid = screen.getByRole("region", { name: "My courses" });
    expect(within(grid).getByRole("button", { name: "Python Basics" })).toBeInTheDocument();
    expect(await within(grid).findAllByText(/3 modules/)).toHaveLength(2);
    expect(within(grid).getByText("Current course")).toBeInTheDocument();
    await userEvent.click(within(grid).getByRole("button", { name: "SQL Basics" }));
    expect(onSelect).toHaveBeenCalledWith("sql-basics");
    await userEvent.click(within(grid).getByRole("button", { name: /Add a course/ }));
    expect(onAdd).toHaveBeenCalled();
    expect((await axe(container)).violations).toEqual([]);
  });
});

describe("Course overview", () => {
  it("recommends a fresh module's lesson on Home and Course, before the practice links", async () => {
    const first = module("m2", "Loops", { started: false });
    mockCommands({
      get_course_progress: () =>
        progress({
          modules: [first],
          next: { kind: "level", module_id: "m2", title: "Loops", number: 1, activity_id: "a1" },
        }),
      get_course_outline: () => OUTLINE,
      get_course_path: () => ({
        ...PATH,
        modules: [PATH.modules[0], stage("m2", "Loops", { levels: [level(1, "current")] })],
      }),
    });
    const home = wrap(<HomeScreen course={course()} />);
    expect(await screen.findByRole("link", { name: "Start lesson" })).toHaveAttribute(
      "href",
      "/learn/m2",
    );
    home.unmount();
    wrap(<CourseScreen course={course()} />);
    const map = await screen.findByRole("region", { name: "Loops" });
    expect(await within(map).findByRole("link", { name: "Start lesson" })).toHaveAttribute(
      "href",
      "/learn/m2",
    );
    const lesson = screen.getByRole("link", { name: "Read the lesson: Loops" });
    const track = screen.getByRole("list", { name: "Levels of Loops" });
    expect(lesson.compareDocumentPosition(track) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("leads a project course with the project, and calls modules milestones (ADR-0022)", async () => {
    mockCommands({
      get_course_outline: () => OUTLINE,
      get_course_path: () => PATH,
      get_course_progress: () => progress(),
      get_project: () => ({
        id: "blog",
        title: "My blog in Flask",
        summary: "A small blog you build from an empty folder.",
        result: null,
        is_course: true,
        language: "python",
        entry: "app.py",
        files: [],
        steps_passed: 1,
        steps: [
          {
            step: 1,
            module_id: "m1",
            module_title: "Values",
            activity_id: "s1",
            title: "Hello page",
            prompt: "",
            unlocked: true,
            passed: true,
          },
          {
            step: 2,
            module_id: "m2",
            module_title: "Loops",
            activity_id: "s2",
            title: "List posts",
            prompt: "",
            unlocked: true,
            passed: false,
          },
        ],
      }),
    });
    wrap(<CourseScreen course={course()} />);
    const card = (await screen.findByRole("heading", { name: "My blog in Flask" })).closest(
      "section",
    ) as HTMLElement;
    expect(card).toHaveTextContent("You are building this, one step at a time.");
    expect(card).toHaveTextContent("1 of 2 steps done");
    expect(within(card).getByRole("link", { name: "Continue with step 2" })).toHaveAttribute(
      "href",
      "/learn/m2/level?activity=s2",
    );
    expect(screen.getByRole("heading", { name: "Milestones" })).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", { name: /^Milestone 2:\s*Loops$/ }),
    ).toBeInTheDocument();
  });

  it("states the course goal and links to My skills (ADR-0020)", async () => {
    mockCommands({
      get_course_outline: () => OUTLINE,
      get_course_progress: () => progress(),
      get_course_outcome: () => ({
        content_id: "python-basics",
        title: "Python Basics",
        outcome: "Write and explain your own Grade Book program.",
        skills: [
          { id: "a", title: "I can a", state: "can_do", modules: [] },
          { id: "b", title: "I can b", state: "not_started", modules: [] },
        ],
        skills_can_do: 1,
        checkpoints: [],
        modules_complete: 1,
        modules_total: 3,
        project: null,
        course_complete: false,
      }),
    });
    wrap(<CourseScreen course={course()} />);
    const goal = (await screen.findByText("By the end, you will be able to")).closest(
      "section",
    ) as HTMLElement;
    expect(goal).toHaveTextContent("Write and explain your own Grade Book program.");
    expect(goal).toHaveTextContent("1 of 2 skills you can do so far.");
    expect(within(goal).getByRole("link", { name: "See my skills" })).toHaveAttribute(
      "href",
      "/skills",
    );
  });

  it("shows the path: each module's levels, states in words, and what a locked one waits for", async () => {
    mockCommands({
      get_course_outline: () => OUTLINE,
      get_course_progress: () => progress(),
      get_course_path: () => PATH,
    });
    const { container } = wrap(<CourseScreen course={course()} />);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Python Basics" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Learn Python from zero.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Your path" })).toBeInTheDocument();
    await screen.findByRole("list", { name: "Levels of Loops" });
    const path = container.querySelector("ol.path-list") as HTMLElement;
    const stage = (title: string) =>
      within(path)
        .getByRole("heading", { name: new RegExp(`${title}$`) })
        .closest("li") as HTMLElement;
    expect(within(stage("Values")).getByText("Mastered")).toBeInTheDocument();
    expect(stage("Values")).toHaveTextContent("3 of 3 levels done");
    expect(
      within(stage("Values")).getByRole("link", { name: "Checkpoint, passed" }),
    ).toHaveAttribute("href", "/learn/m1/quiz");
    // Done levels can be replayed.
    expect(
      within(stage("Values")).getByRole("link", { name: "Level 1: Names, done" }),
    ).toHaveAttribute("href", "/learn/m1/level?activity=a1");

    // The module in progress is listed once in the path, and its levels are shown at the top.
    expect(within(stage("Loops")).getByText("In progress")).toBeInTheDocument();
    expect(stage("Loops")).toHaveTextContent("1 of 3 levels done");
    expect(within(stage("Loops")).queryByRole("list", { name: "Levels of Loops" })).toBeNull();
    const loops = screen.getByRole("region", { name: "Loops" });
    expect(
      within(loops).getByRole("link", { name: "Level 2: Count down, your next level" }),
    ).toHaveAttribute("href", "/learn/m2/level?activity=a2");
    // Later levels and the checkpoint are locked, and not links.
    expect(
      within(loops).getByRole("img", { name: "Level 3: Multiple choice, locked" }),
    ).toBeInTheDocument();
    expect(
      within(loops).getByRole("img", { name: "Checkpoint, locked: finish every level first" }),
    ).toBeInTheDocument();
    expect(within(loops).queryByRole("link", { name: /^Level 3/ })).toBeNull();

    const locked = stage("Functions");
    // The module's own state badge (its locked levels also say "Locked" on their labels).
    expect(within(locked).getByText("Locked", { selector: ".badge" })).toBeInTheDocument();
    expect(locked).toHaveTextContent("Opens when you complete: Loops.");
    expect(
      within(locked).getByRole("link", { name: /^Read the lesson: Functions/ }),
    ).toHaveAttribute("href", "/learn/m3");
    expect(within(locked).queryAllByRole("link", { name: /^Level/ })).toHaveLength(0);
    expect(screen.getByRole("link", { name: "Continue" })).toHaveAttribute(
      "href",
      "/learn/m2/level?activity=loop-2",
    );
    expect((await axe(container)).violations).toEqual([]);
  });

  it("checks for a newer course release only when asked, then offers the update", async () => {
    mockCommands({
      get_course_outline: () => OUTLINE,
      get_course_progress: () => progress(),
      get_course_path: () => PATH,
    });
    const check = vi.fn(() =>
      Promise.resolve({
        current: {
          ref_name: "v1.0.0",
          commit_sha: "a".repeat(40),
          content_version: "1.0.0",
        },
        follows_release: true,
        newer_releases: ["v2.0.0"],
        branch_moved: false,
        previous: null,
      }),
    );
    const services = {
      check,
      prepare: vi.fn(),
      apply: vi.fn(),
      cancel: vi.fn(),
      rollback: vi.fn(),
    } as unknown as UpdateServices;
    const { container } = wrap(<CourseScreen course={course()} updates={services} />);
    const button = await screen.findByRole("button", { name: "Check for updates" });
    expect(screen.getByText(/Version 1\.0\.0/)).toBeInTheDocument();
    // Nothing is checked until the learner asks.
    expect(check).not.toHaveBeenCalled();
    await userEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(await screen.findByRole("button", { name: "Review v2.0.0" })).toBeInTheDocument();
    expect(check).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledWith("python-basics");
    expect((await axe(container)).violations).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("button", { name: "Review v2.0.0" })).toBeNull();
  });

  it("offers the placement test before the course starts, and notes where it placed you", async () => {
    mockCommands({
      get_course_outline: () => OUTLINE,
      get_course_progress: () => progress(),
      get_course_path: () => ({
        ...PATH,
        placement: { ...PATH.placement, available: true, offered: true, question_count: 6 },
      }),
    });
    const { unmount } = wrap(<CourseScreen course={course()} />);
    const offer = (
      await screen.findByRole("heading", { name: "Already know some of this?" })
    ).closest("section") as HTMLElement;
    expect(offer).toHaveTextContent("6 questions");
    expect(within(offer).getByRole("link", { name: "Take the placement test" })).toHaveAttribute(
      "href",
      "/placement",
    );
    unmount();
    mockCommands({
      get_course_outline: () => OUTLINE,
      get_course_progress: () => progress(),
      get_course_path: () => ({
        ...PATH,
        modules: PATH.modules.map((m) =>
          m.module_id === "m1" ? { ...m, complete: false, placed_out: true } : m,
        ),
        placement: {
          ...PATH.placement,
          available: true,
          taken: true,
          placed_module_title: "Loops",
        },
      }),
    });
    wrap(<CourseScreen course={course()} />);
    expect(
      await screen.findByText("Your placement test started you at Loops."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Take the placement test" })).toBeNull();
    expect(screen.getByText(/Opened by your placement test/)).toBeInTheDocument();
  });
});

describe("Accommodation setting", () => {
  it("shows the current choice and saves a new one", async () => {
    const save = vi.fn(() => Promise.resolve());
    const { container } = wrap(
      <AccommodationSetting load={() => Promise.resolve("150")} save={save} />,
    );
    // The choices appear (disabled) before the saved value has loaded.
    await waitFor(() => expect(screen.getByRole("radio", { name: "1.5 × time" })).toBeChecked());
    await userEvent.click(screen.getByRole("radio", { name: "No time limit" }));
    expect(save).toHaveBeenCalledWith("none");
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "No time limit" })).toBeChecked();
    expect((await axe(container)).violations).toEqual([]);
  });

  it("reports a failed save", async () => {
    wrap(
      <AccommodationSetting
        load={() => Promise.resolve("100")}
        save={() => Promise.reject(new Error("x"))}
      />,
    );
    await waitFor(() => expect(screen.getByRole("radio", { name: "Standard time" })).toBeChecked());
    await userEvent.click(screen.getByRole("radio", { name: "2 × time" }));
    expect(await screen.findByText(/could not be saved/)).toBeInTheDocument();
  });
});
