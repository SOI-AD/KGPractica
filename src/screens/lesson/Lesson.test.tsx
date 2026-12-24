import { QueryClient } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { axe } from "vitest-axe";
import { App } from "../../App";
import { withoutRepeatedTitle } from "./LessonScreen";
import { lessonSections } from "./sections";
import { APP_INFO, course, mockCommands } from "../../test/ipc";

const OUTLINE = {
  content_id: "python-basics",
  title: "Python Basics",
  description: "Start here",
  modules: [
    {
      id: "m1",
      title: "Values",
      description: "Numbers and text",
      order: 1,
      estimated_minutes: 20,
      difficulty: "beginner",
      learning_objectives: ["Name values"],
      prerequisites: [],
      activity_count: 3,
      lesson_file: "modules/m1/lesson.md",
    },
    {
      id: "m2",
      title: "Loops",
      description: "Repeat work",
      order: 2,
      estimated_minutes: 30,
      difficulty: "beginner",
      learning_objectives: [],
      prerequisites: ["m1"],
      activity_count: 1,
      lesson_file: "modules/m2/lesson.md",
    },
  ],
};

function lesson(moduleId: string) {
  return {
    content_id: "python-basics",
    module_id: moduleId,
    title: moduleId === "m1" ? "Values" : "Loops",
    markdown:
      moduleId === "m1"
        ? "## Concept\n\nA value.\n\n## Practice\n\nTry it.\n\n## Concept\n\nAgain."
        : "## Repeat\n\nFor loops. Revisit [values](modules/m1/lesson.md).",
    lesson_file: `modules/${moduleId}/lesson.md`,
    datasets: [],
  };
}

const STAGE = {
  description: "",
  estimated_minutes: 20,
  unlocked: true,
  waiting_for: [],
  placed_out: false,
  complete: false,
  mastered: false,
  checkpoint: null,
};

const PATH = {
  modules: [
    {
      ...STAGE,
      module_id: "m1",
      title: "Values",
      levels: [
        {
          number: 1,
          activity_id: "mc-1",
          title: null,
          kind: "multiple-choice",
          state: "current",
          has_story: false,
          has_learn: true,
        },
      ],
    },
    { ...STAGE, module_id: "m2", title: "Loops", levels: [] },
  ],
  current: { kind: "done" },
  placement: {
    available: false,
    offered: false,
    taken: false,
    question_count: 0,
    placed_module_title: null,
  },
};

function setup(overrides: Record<string, (args: Record<string, unknown>) => unknown> = {}) {
  mockCommands({
    list_courses: () => ({ courses: [course()], active: "python-basics" }),
    get_app_info: () => APP_INFO,
    get_course_outline: () => OUTLINE,
    get_lesson: (args) => lesson(String(args.moduleId)),
    get_course_path: () => PATH,
    ...overrides,
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<App client={client} />);
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe("Course overview and lessons", () => {
  it("shows the course contents beside the lesson, with the current step marked", async () => {
    const { container } = setup({
      get_course_progress: () => ({
        content_id: "python-basics",
        xp: 0,
        frozen_xp: 0,
        integrity_flags: [],
        completed_modules: 1,
        achievements: [],
        next: { kind: "level", module_id: "m2", title: "Loops", activity_id: "l-1", number: 1 },
        modules: [
          {
            module_id: "m1",
            title: "Values",
            unlocked: true,
            waiting_for: [],
            activities_total: 3,
            activities_passed: 3,
            activities_mastered: 0,
            required_total: 1,
            required_passed: 1,
            started: true,
            has_assessment: true,
            minimum_assessment_percent: 70,
            best_assessment_percent: 80,
            complete: true,
            mastered: false,
          },
          {
            module_id: "m2",
            title: "Loops",
            unlocked: false,
            waiting_for: ["Values"],
            activities_total: 1,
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
          },
        ],
      }),
    });
    await userEvent.click(await screen.findByRole("link", { name: "Course" }));
    await userEvent.click(await screen.findByRole("link", { name: /^Read the lesson: Values/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Values" })).toBeInTheDocument();
    const side = screen.getByRole("navigation", { name: "Course contents" });
    // The current module is open; its lesson is the current page.
    const values = within(side).getByRole("button", { name: /Values/ });
    expect(values).toHaveAttribute("aria-expanded", "true");
    expect(await within(side).findByRole("link", { name: /^Lesson, done/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(within(side).getByRole("link", { name: /^Levels\s*3\/3, done/ })).toHaveAttribute(
      "href",
      "/learn/m1/level",
    );
    expect(within(side).getByRole("link", { name: /^Checkpoint, done/ })).toHaveAttribute(
      "href",
      "/learn/m1/quiz",
    );
    // Another module opens on request; a locked one shows its lesson but not its levels.
    const loops = within(side).getByRole("button", { name: /Loops/ });
    expect(loops).toHaveAttribute("aria-expanded", "false");
    loops.focus();
    await userEvent.keyboard("{Enter}");
    expect(loops).toHaveAttribute("aria-expanded", "true");
    const loopsList = within(side).getAllByRole("list")[2] as HTMLElement;
    expect(within(loopsList).getAllByRole("link")).toHaveLength(1);
    expect(loopsList).toHaveTextContent("Levels, locked");
    expect((await axe(container)).violations).toEqual([]);
  });

  it("keeps a checkpoint locked in the contents until every level is done", async () => {
    setup({
      get_course_progress: () => ({
        content_id: "python-basics",
        xp: 0,
        frozen_xp: 0,
        integrity_flags: [],
        completed_modules: 0,
        achievements: [],
        next: { kind: "level", module_id: "m1", title: "Values", activity_id: "v-2", number: 2 },
        modules: [
          {
            module_id: "m1",
            title: "Values",
            unlocked: true,
            waiting_for: [],
            activities_total: 3,
            activities_passed: 1,
            activities_mastered: 0,
            required_total: 1,
            required_passed: 0,
            started: true,
            has_assessment: true,
            minimum_assessment_percent: 70,
            best_assessment_percent: null,
            complete: false,
            mastered: false,
          },
        ],
      }),
      get_course_path: () => ({
        modules: [
          {
            module_id: "m1",
            title: "Values",
            description: "",
            estimated_minutes: 10,
            unlocked: true,
            waiting_for: [],
            placed_out: false,
            complete: false,
            mastered: false,
            levels: [],
            checkpoint: { state: "locked", best_percent: null, minimum_percent: 70 },
          },
        ],
        current: { kind: "done" },
        placement: {
          available: false,
          offered: false,
          taken: false,
          question_count: 0,
          placed_module_title: null,
        },
      }),
    });
    await userEvent.click(await screen.findByRole("link", { name: "Course" }));
    await userEvent.click(await screen.findByRole("link", { name: /^Read the lesson: Values/ }));
    const side = await screen.findByRole("navigation", { name: "Course contents" });
    expect(await within(side).findByText("Checkpoint")).not.toHaveAttribute("href");
    expect(within(side).queryByRole("link", { name: /^Checkpoint/ })).toBeNull();
    expect(side).toHaveTextContent("Checkpoint, locked");
  });

  it("lists modules in order and opens a lesson", async () => {
    const { container } = setup();
    await userEvent.click(await screen.findByRole("link", { name: "Course" }));
    const items = await screen.findAllByRole("listitem");
    const modules = items.filter((li) => li.classList.contains("stage"));
    expect(modules.map((li) => within(li).getByRole("heading").textContent)).toEqual([
      "Module 1: Values",
      "Module 2: Loops",
    ]);
    expect(modules[0]).toHaveTextContent("Module 1");
    expect(modules[1]).toHaveTextContent("Builds on: Values");
    expect((await axe(container)).violations).toEqual([]);

    await userEvent.click(screen.getByRole("link", { name: /^Read the lesson: Values/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Values" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show full lesson" }));
    const toc = screen.getByRole("navigation", { name: "On this page" });
    const tocLinks = within(toc).getAllByRole("link");
    expect(tocLinks.map((a) => a.getAttribute("href"))).toEqual([
      "#concept",
      "#practice",
      "#concept-1",
    ]);
    expect(container.querySelector("h2#practice")).not.toBeNull();
    expect((await axe(container)).violations).toEqual([]);

    await userEvent.click(screen.getByRole("link", { name: "Next: Loops" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Loops" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Previous: Values" })).toBeInTheDocument();
    // No separate submit box: work is sent after passed levels (ADR-0027).
    expect(screen.queryByRole("region", { name: "Submit to GitHub" })).toBeNull();
    expect(screen.queryByRole("link", { name: /Next:/ })).toBeNull();

    await userEvent.click(screen.getByRole("link", { name: "values" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Values" })).toBeInTheDocument();
  });

  it("explains content that no longer validates and offers a way back", async () => {
    setup({
      get_lesson: () => {
        throw {
          code: "content_invalid",
          message: "the installed course files no longer pass validation",
        };
      },
    });
    await userEvent.click(await screen.findByRole("link", { name: "Course" }));
    await userEvent.click(await screen.findByRole("link", { name: /^Read the lesson: Loops/ }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("no longer pass validation");
    await userEvent.click(within(alert).getByRole("link", { name: "Back to the course" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Python Basics" }),
    ).toBeInTheDocument();
  });

  it("shows a retry when the outline fails", async () => {
    let fail = true;
    setup({
      get_course_outline: () => {
        if (fail) throw { code: "internal", message: "disk error" };
        return OUTLINE;
      },
    });
    await userEvent.click(await screen.findByRole("link", { name: "Course" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("disk error");
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Python Basics" }),
    ).toBeInTheDocument();
  });
});

describe("lesson title", () => {
  it("leaves out a first heading that repeats the title, and nothing else", () => {
    expect(withoutRepeatedTitle("# Values\n\nText", "Values")).toBe("\nText");
    expect(withoutRepeatedTitle("  # values #\r\nText", "Values")).toBe("Text");
    expect(withoutRepeatedTitle("# Welcome\n\nText", "Values")).toBe("# Welcome\n\nText");
    expect(withoutRepeatedTitle("## Values\nText", "Values")).toBe("## Values\nText");
    expect(withoutRepeatedTitle("Text\n# Values", "Values")).toBe("Text\n# Values");
  });
});

async function openValues() {
  await userEvent.click(await screen.findByRole("link", { name: "Course" }));
  await userEvent.click(await screen.findByRole("link", { name: /^Read the lesson: Values/ }));
  await screen.findByRole("heading", { level: 1, name: "Values" });
}

const READING = {
  module_id: "m1",
  sections: ["concept"],
  section_count: 3,
  last_section: "practice",
  completed: false,
};

it("reads a lesson one section at a time and marks it as complete", async () => {
  const saved: unknown[] = [];
  const { container } = setup({
    save_lesson_reading: (args) => {
      saved.push(args.reading);
      return null;
    },
  });
  await userEvent.click(await screen.findByRole("link", { name: "Course" }));
  // The course page offers each module's lesson; Values is the module in progress.
  await userEvent.click(await screen.findByRole("link", { name: /^Read the lesson: Values/ }));

  // Only the first section is on screen; practice comes after the last one.
  const list = await screen.findByRole("navigation", { name: "Sections" });
  expect(within(list).getAllByRole("button")).toHaveLength(3);
  expect(screen.getByText("A value.")).toBeInTheDocument();
  expect(screen.queryByText("Try it.")).toBeNull();
  expect(screen.queryByRole("link", { name: "Start practice" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  expect((await axe(container)).violations).toEqual([]);

  // Opening a lesson shows the page at rest; only a turned page slides in.
  expect(container.querySelector(".lesson-section")).not.toHaveClass("is-turned");

  const main = screen.getByRole("main");
  main.scrollTop = 480;
  await userEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(main.scrollTop).toBe(0);
  expect(screen.getByText("Try it.")).toBeInTheDocument();
  expect(screen.getByRole("group", { name: "Section 2 of 3: Practice" })).toHaveFocus();
  expect(screen.getByRole("group", { name: "Section 2 of 3: Practice" })).toHaveClass("is-turned");
  expect(within(list).getByRole("button", { name: /Concept.*read/ })).toBeInTheDocument();
  expect(saved.at(-1)).toEqual(READING);

  // Arrow keys turn the page; a repeated heading keeps the id it has in the whole lesson.
  await userEvent.keyboard("{ArrowRight}");
  expect(screen.getByText("Again.")).toBeInTheDocument();
  expect(container.querySelector("h2#concept-1")).not.toBeNull();
  await userEvent.keyboard("{ArrowLeft}");
  expect(screen.getByText("Try it.")).toBeInTheDocument();
  await userEvent.keyboard("{ArrowRight}");
  expect(screen.getByRole("link", { name: "Start practice" })).toHaveAttribute(
    "href",
    "/learn/m1/level",
  );

  await userEvent.click(screen.getByRole("button", { name: "Mark lesson as complete" }));
  expect(await screen.findByText("Lesson complete")).toBeInTheDocument();
  expect(saved.at(-1)).toEqual({
    ...READING,
    sections: ["concept", "practice", "concept-1"],
    last_section: "concept-1",
    completed: true,
  });
  expect(screen.getByRole("link", { name: /^Lesson, done/ })).toBeInTheDocument();
  expect((await axe(container)).violations).toEqual([]);
  await userEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(await screen.findByRole("button", { name: "Mark lesson as complete" })).toBeEnabled();
  expect(saved.at(-1)).toMatchObject({ completed: false });

  await userEvent.click(screen.getByRole("button", { name: "Show full lesson" }));
  expect(screen.getByText("Try it.")).toBeInTheDocument();
  expect(screen.getByText("Again.")).toBeInTheDocument();
});

it("reopens where the learner stopped and shows it on the course page", async () => {
  setup({ get_lesson_reading: () => [READING] });
  await userEvent.click(await screen.findByRole("link", { name: "Course" }));
  expect(await screen.findByText("1 of 3 sections read")).toBeInTheDocument();
  await userEvent.click(await screen.findByRole("link", { name: /^Read the lesson: Values/ }));
  expect(await screen.findByText("Try it.")).toBeInTheDocument();
  expect(screen.queryByText("A value.")).toBeNull();
});

it("says so when a mark is not saved, and takes the tick back", async () => {
  setup({
    save_lesson_reading: () => {
      throw { code: "internal", message: "disk is full" };
    },
  });
  await openValues();
  await userEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("disk is full");
  // The page still turned, but nothing claims to be saved.
  expect(screen.getByText("Try it.")).toBeInTheDocument();
  const list = screen.getByRole("navigation", { name: "Sections" });
  expect(within(list).queryByRole("button", { name: /, read/ })).toBeNull();
});

it("still opens the lesson when the marks cannot be read", async () => {
  setup({
    get_lesson_reading: () => {
      throw { code: "internal", message: "disk error" };
    },
  });
  await openValues();
  expect(screen.getByText("A value.")).toBeInTheDocument();
});

describe("lesson sections", () => {
  it("keeps the introduction, sub-headings, ids and link definitions with each section", () => {
    const parts = lessonSections(
      "Intro [a][x]\n\n## One\n\n### Same\n\n## Two\n\n### Same\n\nSee [b][x]\n\n[x]: https://e.org",
      "T",
    );
    expect(parts.map((p) => p.title)).toEqual(["One", "Two"]);
    expect(parts[0]?.markdown).toContain("Intro");
    expect(parts[0]?.markdown).toContain("[x]: https://e.org");
    expect(parts[1]?.headings.map((h) => h.id)).toEqual(["two", "same-1"]);
    expect(parts[1]?.before).toEqual(["One", "Same"]);
  });

  it("treats a lesson without sections, or with ## inside code, as one", () => {
    expect(lessonSections("Text", "T")).toHaveLength(1);
    expect(lessonSections("## A\n\n```\n## not a heading\n```", "T")).toHaveLength(1);
  });
});
