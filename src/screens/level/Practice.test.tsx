import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { expect, it } from "vitest";
import { axe } from "vitest-axe";
import { mockCommands } from "../../test/ipc";
import { NO_MILESTONES } from "../../test/results";
import { PracticeCoach, PracticeInsights } from "../progress/PracticeInsights";
import { PracticeScreen } from "./PracticeScreen";

const item = (activity: string) => ({
  module: "m1",
  title: "Loops",
  activity,
  label: "Count the seats",
  reason: "personalized",
  attempts: 0,
});
const progress = (passed: boolean) => ({
  activity_id: "m1-extra-a",
  attempts: Number(passed),
  passed,
  mastered: false,
  best_score: null,
  awaiting_review: null,
});

function show(plan: object[], at: string, more = {}) {
  mockCommands({
    learning_view: () => ({ enabled: true, insights: [], plan }),
    get_course_outline: () => ({ content_id: "c", title: "C", description: "", modules: [] }),
    ...more,
  });
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={[at]}>
        <Routes>
          <Route
            path="/home"
            element={
              <>
                <PracticeInsights contentId="c" compact />
                <PracticeCoach contentId="c" moduleId="m1" attempts={2} />
              </>
            }
          />
          <Route path="/learn/:moduleId/practice" element={<PracticeScreen contentId="c" />} />
          <Route path="/course" element={<p>The course page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it("offers a personalized exercise at home and beside a level that keeps failing", async () => {
  show([item("m1-extra-a")], "/home");
  const to = "/learn/m1/practice?activity=m1-extra-a";
  expect(await screen.findByRole("link", { name: "Try Count the seats" })).toHaveAttribute(
    "href",
    to,
  );
  expect(screen.getByText(/Personalized to you/)).toBeVisible();
  expect(screen.getByRole("link", { name: "Practise this skill first" })).toHaveAttribute(
    "href",
    to,
  );
});

it("opens the exercise, and goes on when it is passed", async () => {
  const user = userEvent.setup();
  let plan = [item("m1-extra-a")];
  const { container } = show([], "/learn/m1/practice?activity=m1-extra-a", {
    learning_view: () => ({ enabled: true, insights: [], plan }),
    get_practice_activity: () => ({
      content_id: "c",
      module_id: "m1",
      module_title: "Loops",
      activities: [
        {
          id: "m1-extra-a",
          type: "multiple-choice",
          version: 1,
          data: {
            id: "m1-extra-a",
            title: "Count the seats",
            prompt: "Pick one.",
            options: [
              { id: "a", text: "Six" },
              { id: "b", text: "Seven" },
            ],
          },
          progress: progress(false),
          draft: null,
          earlier_version: false,
        },
      ],
    }),
    submit_attempt: () => {
      plan = [];
      return {
        outcome: {
          attempt_id: 1,
          status: "scored",
          score: { score: 1, max: 1 },
          passed: true,
          feedback: [],
          xp_awarded: [{ reason: "first_pass", amount: 0 }],
          activity_mastered: false,
        },
        explanations: [],
        progress: progress(true),
        milestones: NO_MILESTONES,
      };
    },
  });
  expect(await screen.findByRole("heading", { level: 1, name: "Count the seats" })).toBeVisible();
  expect(screen.getByText("Personalized to you.")).toBeVisible();
  expect((await axe(container)).violations).toEqual([]);
  await user.click(screen.getByRole("radio", { name: "Six" }));
  await user.click(screen.getByRole("button", { name: "Check answer" }));
  await user.click(await screen.findByRole("button", { name: "Back to the course" }));
  expect(screen.queryByText(/XP/)).toBeNull();
  expect(screen.getByText("The course page")).toBeVisible();
});

it("says when the exercise is no longer there", async () => {
  show([], "/learn/m1/practice?activity=gone", {
    get_practice_activity: () => {
      throw { code: "not_found", message: "this exercise is no longer in the course" };
    },
  });
  expect(await screen.findByRole("alert")).toHaveTextContent("no longer in the course");
  expect(screen.getByRole("link", { name: "Back to the course" })).toBeVisible();
});
