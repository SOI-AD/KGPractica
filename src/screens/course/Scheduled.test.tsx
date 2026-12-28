import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";
import { course, mockCommands } from "../../test/ipc";
import { HomeScreen } from "../shell/HomeScreen";
import { CourseScreen } from "./CourseScreen";
import { RealTime } from "./RealTime";

/** One finished module, and one that the schedule opens at `opens` (ADR-0060). */
function mock(opens: Date) {
  const module = (id: string, title: string, complete: boolean) => {
    const closed = !complete && Date.now() < opens.getTime();
    return {
      module_id: id,
      title,
      description: "",
      estimated_minutes: 60,
      unlocked: !closed,
      waiting_for: [],
      opens_at: closed ? opens.toISOString() : null,
      placed_out: false,
      complete,
      mastered: false,
      activities_total: 1,
      activities_passed: complete ? 1 : 0,
      activities_mastered: 0,
      required_total: 1,
      required_passed: complete ? 1 : 0,
      started: complete,
      has_assessment: false,
      minimum_assessment_percent: 0,
      best_assessment_percent: null,
      levels: [
        {
          number: 1,
          activity_id: `${id}-1`,
          title: null,
          kind: "multiple-choice",
          state: complete ? "done" : closed ? "locked" : "current",
          has_story: false,
          has_learn: false,
        },
      ],
      checkpoint: null,
    };
  };
  const modules = () => [module("m1", "Day one", true), module("m2", "Day two", false)];
  const waiting = () => modules()[1]?.opens_at ?? null;
  mockCommands({
    get_course_progress: () => ({
      content_id: "python-basics",
      xp: 10,
      frozen_xp: 0,
      integrity_flags: [],
      completed_modules: 1,
      modules: modules(),
      achievements: [],
      next: waiting()
        ? { kind: "waiting", module_id: "m2", title: "Day two", opens_at: waiting() }
        : { kind: "level", module_id: "m2", title: "Day two", activity_id: "m2-1", number: 1 },
    }),
    get_course_path: () => ({
      modules: modules(),
      current: { kind: "done" },
      placement: {
        available: false,
        offered: false,
        taken: false,
        question_count: 0,
        placed_module_title: null,
      },
    }),
    get_course_outline: () => ({
      content_id: "python-basics",
      title: "Python Basics",
      description: "",
      modules: modules().map((m, i) => ({
        id: m.module_id,
        title: m.title,
        description: "",
        order: i + 1,
        estimated_minutes: 60,
        difficulty: "beginner",
        learning_objectives: [],
        prerequisites: [],
        activity_count: 1,
        lesson_file: `modules/${m.module_id}/lesson.md`,
      })),
    }),
    check_course_time: () => ({
      next_check_seconds: waiting() ? 1 : null,
      cleared: false,
    }),
    get_lesson_reading: () => [],
    get_course_outcome: () => ({ outcome: null, skills: [], skills_can_do: 0 }),
    get_project: () => null,
    get_app_update_status: () => ({ available: null }),
  });
}

function show(screen: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{screen}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("a course with a schedule", () => {
  it("says on Home when the next module opens, not that the course is finished", async () => {
    mock(new Date(Date.now() + 3 * 86_400_000));
    show(<HomeScreen course={course()} />);
    expect(await screen.findByText(/You are up to date/)).toHaveTextContent(/Day two opens .+ at/);
    expect(screen.queryByText(/Well done/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See the course" })).toBeInTheDocument();
  });

  it("hides the lesson of a closed module and shows its time", async () => {
    mock(new Date(Date.now() + 3 * 86_400_000));
    const { container } = show(<CourseScreen course={course()} />);
    expect(await screen.findByRole("heading", { name: "Day two", level: 2 })).toBeInTheDocument();
    expect(screen.getAllByText(/^Opens .+ at/).length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: /lesson: Day two/ })).not.toBeInTheDocument();
    expect((await axe(container)).violations).toEqual([]);
  });

  it("opens the module by itself when its time comes", async () => {
    mock(new Date(Date.now() + 700));
    show(
      <>
        <RealTime contentId={course().content_id} />
        <CourseScreen course={course()} />
      </>,
    );
    await screen.findByRole("heading", { name: "Day two", level: 2 });
    expect(screen.queryByRole("link", { name: /lesson: Day two/ })).not.toBeInTheDocument();
    await waitFor(
      () => expect(screen.getByRole("link", { name: /lesson: Day two/ })).toBeInTheDocument(),
      { timeout: 4_000 },
    );
  });
});
