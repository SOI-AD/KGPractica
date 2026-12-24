import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";
import type { CourseOutcome } from "../../ipc/bindings/CourseOutcome";
import { mockCommands } from "../../test/ipc";
import { SkillsScreen } from "./SkillsScreen";
import { chooseOption } from "../../test/select";

function outcome(extra: Partial<CourseOutcome> = {}): CourseOutcome {
  return {
    content_id: "python-basics",
    title: "Python Basics",
    outcome: "Write, run and explain your own Grade Book program.",
    skills: [
      {
        id: "variables",
        title: "I can store a value in a variable",
        state: "can_do",
        modules: [{ module_id: "basics", title: "Basics", done: true }],
      },
      {
        id: "loops",
        title: "I can repeat steps with a loop",
        state: "practising",
        modules: [
          { module_id: "basics", title: "Basics", done: true },
          { module_id: "loops", title: "Loops", done: false },
        ],
      },
      {
        id: "files",
        title: "I can read a file",
        state: "not_started",
        modules: [{ module_id: "files", title: "Files", done: false }],
      },
    ],
    skills_can_do: 1,
    checkpoints: [
      { module_id: "basics", title: "Basics", best_percent: 90, needed_percent: 70, passed: true },
      { module_id: "loops", title: "Loops", best_percent: null, needed_percent: 70, passed: false },
    ],
    modules_complete: 1,
    modules_total: 3,
    project: null,
    course_complete: false,
    ...extra,
  };
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <main>
          <SkillsScreen contentId="python-basics" />
        </main>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("My skills (ADR-0020)", () => {
  it("shows the goal, each skill's state in words, and the checkpoints", async () => {
    mockCommands({ get_course_outcome: () => outcome() });
    const { container } = show();
    expect(
      await screen.findByText("Write, run and explain your own Grade Book program."),
    ).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Skills you can do" })).toHaveAttribute(
      "aria-valuenow",
      "33",
    );
    expect(screen.getByText("1 of 3 skills you can do")).toBeInTheDocument();
    // Skills are grouped by the module that first teaches them.
    const groups = [...container.querySelectorAll("details.skill-group")] as HTMLElement[];
    expect(groups.map((g) => g.querySelector("summary")?.textContent)).toEqual([
      "Basics1 of 2 can do",
      "Files0 of 1 can do",
    ]);
    const items = screen.getAllByRole("listitem").filter((li) => li.classList.contains("skill"));
    expect(items.map((li) => li.textContent)).toEqual([
      expect.stringMatching(/store a value.*Can doTaught in Basics \(done\)$/),
      expect.stringMatching(/repeat steps.*PractisingTaught in Basics \(done\), Loops$/),
      expect.stringMatching(/read a file.*Not startedTaught in Files$/),
    ]);
    // Three skills need no search or filters (critique F19).
    expect(screen.queryByRole("searchbox", { name: "Search skills" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Show skills" })).toBeNull();
    const table = screen.getByRole("table");
    expect(within(table).getByRole("row", { name: /Basics 90% 70% .*Passed/ })).toBeInTheDocument();
    expect(
      within(table).getByRole("row", { name: /Loops Not taken 70% .*Not yet/ }),
    ).toBeInTheDocument();
    // No completion summary until the course is complete.
    expect(screen.queryByRole("heading", { name: /You finished/ })).toBeNull();
    expect((await axe(container)).violations).toEqual([]);
  });

  it("offers search and filters once there are many skills, and narrows the list", async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      id: `skill-${String(i)}`,
      title: `I can do thing ${String(i)}`,
      state: i === 5 ? ("practising" as const) : ("not_started" as const),
      modules: [{ module_id: "basics", title: "Basics", done: false }],
    }));
    mockCommands({ get_course_outcome: () => outcome({ skills: many }) });
    show();
    await screen.findByRole("searchbox", { name: "Search skills" });
    // A single group needs no header.
    expect(document.querySelector("details.skill-group")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Practising 1" }));
    expect(screen.getByRole("button", { name: "Practising 1" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const shown = screen.getAllByRole("listitem").filter((li) => li.classList.contains("skill"));
    expect(shown).toHaveLength(1);
    expect(shown[0]).toHaveTextContent("I can do thing 5");
  });

  it("offers to submit a completion summary once the course is complete", async () => {
    mockCommands({
      github_status: () => ({
        configured: true,
        persistent: true,
        account: { login: "asha", id: 7 },
      }),
      get_course_outcome: () =>
        outcome({
          course_complete: true,
          modules_complete: 3,
          skills_can_do: 3,
          skills: outcome().skills.map((s) => ({ ...s, state: "can_do" as const })),
        }),
    });
    show();
    const card = (
      await screen.findByRole("heading", { name: "You finished Python Basics" })
    ).closest("section") as HTMLElement;
    expect(card).toHaveTextContent("3 of 3 skills you can do");
    expect(card).toHaveTextContent("1 of 2 checkpoints passed");
    expect(card).toHaveTextContent("3 of 3 modules complete");
    expect(within(card).queryByRole("button", { name: "Submit to GitHub" })).toBeNull();
  });

  it("says so when the course has not listed skills", async () => {
    mockCommands({ get_course_outcome: () => outcome({ outcome: null, skills: [] }) });
    show();
    expect(await screen.findByText("This course hasn't listed its skills yet")).toBeInTheDocument();
  });
});

it("bounds long lists and searches all pages, including secondary modules", async () => {
  const skills: CourseOutcome["skills"] = Array.from({ length: 1000 }, (_, i) => ({
    id: "s" + i,
    title: "Skill " + i,
    state: i % 2 ? "practising" : "can_do",
    modules: [{ module_id: "main", title: "Main", done: false }],
  }));
  skills[999]?.modules.push({ module_id: "extra", title: "Extension", done: false });
  const checkpoints = Array.from({ length: 100 }, (_, i) => ({
    module_id: "module-" + i,
    title: "Unit " + i,
    passed: i % 2 === 0,
    best_percent: i % 2 === 0 ? 85 : null,
    needed_percent: 70,
  }));
  mockCommands({ get_course_outcome: () => outcome({ skills, skills_can_do: 500, checkpoints }) });
  const { container } = show();
  const input = await screen.findByRole("searchbox", { name: "Search skills" });
  expect(container.querySelectorAll("li.skill")).toHaveLength(10);
  expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(7);
  const nav = screen.getByRole("navigation", { name: "Skill pages" });
  await userEvent.click(within(nav).getByRole("button", { name: "Next" }));
  expect(screen.getByRole("link", { name: "Skill 10" })).toBeInTheDocument();
  await userEvent.type(input, "Extension");
  expect(container.querySelectorAll("li.skill")).toHaveLength(1);
  expect(screen.getByRole("link", { name: "Skill 999" })).toHaveAttribute("href", "/learn/main");
  await userEvent.clear(input);
  await chooseOption("Filter by module", "Extension");
  expect(container.querySelectorAll("li.skill")).toHaveLength(1);
  await userEvent.click(screen.getByRole("button", { name: "Can do 0" }));
  expect(screen.getByText("No skills match these filters.")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(container.querySelectorAll("li.skill")).toHaveLength(10);
  await userEvent.click(screen.getByRole("checkbox", { name: "Still to pass" }));
  await userEvent.type(screen.getByRole("searchbox", { name: "Search checkpoints" }), "unit 99");
  expect(screen.getByRole("link", { name: "Unit 99" })).toHaveAttribute(
    "href",
    "/learn/module-99/quiz",
  );
  expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(2);
});
