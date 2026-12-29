import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { AiProgress } from "../../ipc/bindings/AiProgress";
import type { AiWork } from "../../ipc/bindings/AiWork";
import type { OutlineView } from "../../ipc/bindings/OutlineView";
import { mockCommands } from "../../test/ipc";
import { ExtraPractice, useProvePractice } from "./ExtraPractice";
import { trySolutions } from "./solutions";
import type { Sender } from "./writer";

vi.mock("./solutions", () => ({ trySolutions: vi.fn() }));
const wrong = { module: "m1", task: "m1-extra-a", message: "It printed 7." };
const found = (failed: (typeof wrong)[]) => ({ tried: 3, failed, easy: [], untried: [] });
beforeEach(() => vi.mocked(trySolutions).mockReset());

const sender: Sender = {
  mode: "here",
  label: (t) => t.label,
  run: () => undefined,
  disabled: false,
  error: null,
};
const outline = (written: number) =>
  ({ practice_planned: 2, practice_written: written }) as OutlineView;
let started = 1;
const job = (round: number, over: Partial<AiProgress> = {}) =>
  ({
    draft: "d1",
    state: "done",
    saved: 1,
    job_started: ++started,
    work: { kind: "practice", solutions: [], round },
    ...over,
  }) as AiProgress;

function Page({ mine, start }: { mine: AiProgress | null; start: (w: AiWork) => void }) {
  const proof = useProvePractice("d1", mine, start);
  return <ExtraPractice outline={outline(1)} sender={sender} proof={proof} />;
}
function show(mine: AiProgress | null) {
  const start = vi.fn();
  const dropped: unknown[] = [];
  mockCommands({
    drop_practice: ({ tasks }) => {
      dropped.push(tasks);
      return null;
    },
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Page mine={mine} start={start} />
    </QueryClientProvider>,
  );
  return { start, dropped };
}

it("runs new exercises by itself and gives the AI what fails", async () => {
  vi.mocked(trySolutions).mockResolvedValue(found([wrong]));
  const { start, dropped } = show(job(0));
  await waitFor(() =>
    expect(start).toHaveBeenCalledWith({
      kind: "practice",
      round: 1,
      solutions: [{ module: "m1", task: "m1-extra-a", message: "`m1-extra-a`: It printed 7." }],
    }),
  );
  expect(start).toHaveBeenCalledTimes(1);
  expect(dropped).toEqual([]);
});

it.each([
  ["after the last correction", job(2)],
  ["when the correction failed", job(1, { state: "failed", saved: 0 })],
])("leaves out what still fails %s", async (_, mine) => {
  // Its starter can be wrong as well; that is still one exercise.
  vi.mocked(trySolutions).mockResolvedValue(found([wrong, wrong]));
  const { start, dropped } = show(mine);
  expect(await screen.findByText(/1 exercise did not work and was left out/)).toBeVisible();
  expect(dropped).toEqual([[["m1", "m1-extra-a"]]]);
  expect(start).not.toHaveBeenCalled();
});

it("says that all work, or that they could not be tried", async () => {
  vi.mocked(trySolutions).mockResolvedValueOnce(found([]));
  show(job(0));
  expect(
    await screen.findByText(/every exercise in the course’s extra practice works/),
  ).toBeVisible();
  vi.mocked(trySolutions).mockRejectedValueOnce(new Error("no worker"));
  show(job(0));
  expect(await screen.findByText(/could not be tried/)).toBeVisible();
});

it("tries nothing for other work, and offers what is missing", () => {
  show(job(0, { work: { kind: "rest" } }));
  expect(trySolutions).not.toHaveBeenCalled();
  expect(screen.getByText("1 of 2 modules have it.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Write the rest" })).toBeEnabled();
});
