import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import type { DraftSchedule } from "../../ipc/bindings/DraftSchedule";
import type { Schedule } from "../../ipc/bindings/Schedule";
import { mockCommands } from "../../test/ipc";
import { ScheduleEditor, newSchedule, utcOffset } from "./ScheduleEditor";

function open(start: Schedule | null, fail = false) {
  let saved = start;
  const view = (): DraftSchedule => ({
    schedule: saved,
    openings: saved
      ? Array.from({ length: 7 }, (_, i) => ({
          title: `Module ${String(i + 1)}`,
          at: new Date(2027, 0, 4 + i, 9).toISOString(),
        }))
      : [],
  });
  const set = vi.fn((args: Record<string, unknown>) => {
    if (fail) throw { code: "invalid_argument", message: "The schedule was not saved: no." };
    saved = args.schedule as Schedule | null;
    return view();
  });
  mockCommands({ get_draft_schedule: view, set_draft_schedule: set });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { container } = render(
    <QueryClientProvider client={client}>
      <ScheduleEditor id="d1" />
    </QueryClientProvider>,
  );
  return { set, container };
}

describe("ScheduleEditor", () => {
  it("saves a daily schedule and shows the opening dates", async () => {
    const user = userEvent.setup();
    const { set, container } = open(null);
    const save = await screen.findByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    await user.click(screen.getByRole("radio", { name: "On a schedule" }));
    fireEvent.change(screen.getByLabelText("First day"), { target: { value: "2027-01-04" } });
    fireEvent.change(screen.getByLabelText("Holidays"), { target: { value: "2027-01-14" } });
    await user.click(screen.getByRole("button", { name: "Add holiday" }));
    await user.click(screen.getByRole("checkbox", { name: "Saturday" }));
    expect(screen.getByText("Not saved yet.")).toBeInTheDocument();
    expect((await axe(container)).violations).toEqual([]);
    await user.click(save);

    expect(await screen.findByText(/^Saved\./)).toBeInTheDocument();
    expect(set.mock.calls[0]?.[0]).toMatchObject({
      id: "d1",
      schedule: {
        every: 1,
        unit: "day",
        start_date: "2027-01-04",
        time: "09:00",
        days_off: ["saturday", "sunday"],
        holidays: ["2027-01-14"],
        require_previous: true,
      },
    });
    expect(save).toBeDisabled();
    expect(screen.getByText(/^Module 5:/)).toBeInTheDocument();
    expect(screen.queryByText(/^Module 6:/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show all 7" }));
    expect(screen.getByText(/^Module 7:/)).toBeInTheDocument();
  });

  it("can start when each student joins, and be removed", async () => {
    const user = userEvent.setup();
    const { set } = open(newSchedule());
    await user.click(
      await screen.findByRole("radio", { name: "When each student adds the course" }),
    );
    expect(screen.queryByLabelText("First day")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("For a student who joins now")).toBeInTheDocument();
    expect(set.mock.calls[0]?.[0]).toMatchObject({ schedule: { start_date: null } });

    await user.click(screen.getByRole("radio", { name: /As soon as/ }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(/^Saved\./);
    expect(set.mock.calls[1]?.[0]).toMatchObject({ schedule: null });
  });

  it("refuses a week without a working day and shows what could not be saved", async () => {
    const user = userEvent.setup();
    open(newSchedule(), true);
    for (const day of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"])
      await user.click(await screen.findByRole("checkbox", { name: day }));
    expect(screen.getByRole("alert")).toHaveTextContent("at least one day");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: "Monday" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The schedule was not saved");
  });

  it("writes the offset from UTC as the course format needs it", () => {
    const offset = (minutes: number) =>
      utcOffset({ getTimezoneOffset: () => minutes } as unknown as Date);
    expect([offset(-330), offset(0), offset(210)]).toEqual(["+05:30", "+00:00", "-03:30"]);
  });
});
