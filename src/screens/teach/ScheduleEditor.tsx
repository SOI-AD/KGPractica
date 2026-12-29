import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import type { AppError } from "../../ipc/bindings/AppError";
import type { DayOfWeek } from "../../ipc/bindings/DayOfWeek";
import type { DraftSchedule } from "../../ipc/bindings/DraftSchedule";
import type { Schedule } from "../../ipc/bindings/Schedule";
import type { ScheduleUnit } from "../../ipc/bindings/ScheduleUnit";
import { getDraftSchedule, setDraftSchedule } from "../../ipc/commands";
import { Button } from "../../ui/components/Button";
import { Select } from "../../ui/components/Select";
import { openingTime } from "../course/opening";

const DAYS: [DayOfWeek, string][] = [
  ["monday", "Monday"],
  ["tuesday", "Tuesday"],
  ["wednesday", "Wednesday"],
  ["thursday", "Thursday"],
  ["friday", "Friday"],
  ["saturday", "Saturday"],
  ["sunday", "Sunday"],
];
const UNITS: { value: ScheduleUnit; label: string }[] = [
  { value: "hour", label: "hours" },
  { value: "day", label: "days" },
  { value: "week", label: "weeks" },
  { value: "month", label: "months" },
];
/** Openings shown before "Show all". */
const FIRST = 5;

const two = (n: number) => String(n).padStart(2, "0");
const isoDate = (d: Date) =>
  `${String(d.getFullYear())}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

/** This computer's UTC offset, written `+05:30`. */
export function utcOffset(at = new Date()): string {
  const minutes = -at.getTimezoneOffset();
  const size = Math.abs(minutes);
  return `${minutes < 0 ? "-" : "+"}${two(Math.floor(size / 60))}:${two(size % 60)}`;
}

/** Saved and edited schedules may list their fields in another order, or leave out the date. */
const key = (s: Schedule | null) =>
  s &&
  JSON.stringify([
    s.every,
    s.unit,
    s.modules_per_opening,
    s.start_date ?? null,
    s.time,
    s.utc_offset,
    s.days_off,
    s.holidays,
    s.require_previous,
  ]);

/** One module a day at 9:00 from tomorrow, Sundays off. */
export function newSchedule(now = new Date()): Schedule {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return {
    every: 1,
    unit: "day",
    modules_per_opening: 1,
    start_date: isoDate(start),
    time: "09:00",
    utc_offset: utcOffset(start),
    days_off: ["sunday"],
    holidays: [],
    require_previous: true,
  };
}

/** Teach → Submit: when the course's modules open (ADR-0060). */
export function ScheduleEditor({ id }: { id: string }) {
  const saved = useQuery<DraftSchedule, AppError>({
    queryKey: ["draft-schedule", id],
    queryFn: () => getDraftSchedule(id),
    networkMode: "always",
    retry: false,
  });
  return (
    <section className="schedule-editor" aria-labelledby="schedule-title">
      <h3 id="schedule-title">When modules open</h3>
      {saved.isPending && <p role="status">Reading the schedule…</p>}
      {saved.isError && <p role="alert">{saved.error.message}</p>}
      {saved.data && <ScheduleForm key={id} id={id} saved={saved.data} />}
    </section>
  );
}

function ScheduleForm({ id, saved }: { id: string; saved: DraftSchedule }) {
  const uid = useId();
  const client = useQueryClient();
  const [on, setOn] = useState(saved.schedule !== null);
  const [form, setForm] = useState<Schedule>(() => saved.schedule ?? newSchedule());
  const [holiday, setHoliday] = useState("");
  const [all, setAll] = useState(false);
  const change = (part: Partial<Schedule>) => {
    save.reset();
    setForm((f) => ({ ...f, ...part }));
  };
  const save = useMutation<DraftSchedule, AppError>({
    networkMode: "always",
    mutationFn: () => setDraftSchedule(id, on ? form : null),
    onSuccess: (now) => client.setQueryData(["draft-schedule", id], now),
  });
  const joining = !form.start_date;
  const changed = key(on ? form : null) !== key(saved.schedule);
  // From joining, an hourly schedule counts from that moment, so it has no opening time.
  const needsTime = !(joining && form.unit === "hour");
  const valid =
    !on ||
    (form.every >= 1 &&
      form.every <= 30 &&
      form.modules_per_opening >= 1 &&
      form.modules_per_opening <= 20 &&
      form.time !== "" &&
      form.days_off.length < 7);
  const shown = all ? saved.openings : saved.openings.slice(0, FIRST);

  return (
    <form
      className="schedule-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) save.mutate();
      }}
    >
      <fieldset className="field schedule-choices">
        <legend className="visually-hidden">When modules open</legend>
        <div className="choice">
          <input
            type="radio"
            id={`${uid}-off`}
            name={`${uid}-on`}
            checked={!on}
            onChange={() => {
              save.reset();
              setOn(false);
            }}
          />
          <label htmlFor={`${uid}-off`}>As soon as a student finishes the one before</label>
        </div>
        <div className="choice">
          <input
            type="radio"
            id={`${uid}-on`}
            name={`${uid}-on`}
            checked={on}
            onChange={() => {
              save.reset();
              setOn(true);
            }}
          />
          <label htmlFor={`${uid}-on`}>On a schedule</label>
        </div>
      </fieldset>

      {on && (
        <div className="schedule-settings">
          <div className="schedule-row">
            <div className="field">
              <label htmlFor={`${uid}-per`}>Modules to open</label>
              <input
                id={`${uid}-per`}
                type="number"
                required
                min={1}
                max={20}
                value={form.modules_per_opening || ""}
                onChange={(e) => change({ modules_per_opening: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label htmlFor={`${uid}-every`}>Every</label>
              <input
                id={`${uid}-every`}
                type="number"
                required
                min={1}
                max={30}
                value={form.every || ""}
                onChange={(e) => change({ every: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label htmlFor={`${uid}-unit`}>Unit</label>
              <Select
                id={`${uid}-unit`}
                value={form.unit}
                options={UNITS}
                onChange={(unit) => change({ unit })}
              />
            </div>
          </div>

          <fieldset className="field schedule-choices">
            <legend>Starting</legend>
            <div className="choice">
              <input
                type="radio"
                id={`${uid}-date`}
                name={`${uid}-start`}
                checked={!joining}
                onChange={() => change({ start_date: newSchedule().start_date ?? null })}
              />
              <label htmlFor={`${uid}-date`}>On one date for everyone</label>
            </div>
            <div className="choice">
              <input
                type="radio"
                id={`${uid}-join`}
                name={`${uid}-start`}
                checked={joining}
                onChange={() => change({ start_date: null })}
              />
              <label htmlFor={`${uid}-join`}>When each student adds the course</label>
            </div>
          </fieldset>
          <div className="schedule-row">
            {!joining && (
              <div className="field">
                <label htmlFor={`${uid}-first`}>First day</label>
                <input
                  id={`${uid}-first`}
                  type="date"
                  required
                  value={form.start_date ?? ""}
                  // An emptied date is not "when each student joins": keep the last one.
                  onChange={(e) => e.target.value && change({ start_date: e.target.value })}
                />
              </div>
            )}
            {needsTime && (
              <div className="field">
                <label htmlFor={`${uid}-time`}>Opening time</label>
                <input
                  id={`${uid}-time`}
                  type="time"
                  required
                  value={form.time}
                  aria-describedby={`${uid}-zone`}
                  onChange={(e) => change({ time: e.target.value.slice(0, 5) })}
                />
                <span id={`${uid}-zone`} className="muted">
                  UTC{form.utc_offset}
                </span>
              </div>
            )}
          </div>

          <fieldset className="field">
            <legend>Days off</legend>
            <div className="schedule-days">
              {DAYS.map(([day, name]) => (
                <div className="choice" key={day}>
                  <input
                    type="checkbox"
                    id={`${uid}-${day}`}
                    checked={form.days_off.includes(day)}
                    onChange={(e) =>
                      change({
                        days_off: DAYS.map(([d]) => d).filter((d) =>
                          d === day ? e.target.checked : form.days_off.includes(d),
                        ),
                      })
                    }
                  />
                  <label htmlFor={`${uid}-${day}`}>{name}</label>
                </div>
              ))}
            </div>
            {form.days_off.length === 7 && (
              <p role="alert">Leave at least one day on which modules can open.</p>
            )}
          </fieldset>

          <div className="field">
            <label htmlFor={`${uid}-holiday`}>Holidays</label>
            <div className="schedule-row">
              <input
                id={`${uid}-holiday`}
                type="date"
                value={holiday}
                onChange={(e) => setHoliday(e.target.value)}
              />
              <Button
                variant="secondary"
                disabled={!holiday || form.holidays.length >= 100}
                onClick={() => {
                  change({ holidays: [...new Set([...form.holidays, holiday])].sort() });
                  setHoliday("");
                }}
              >
                Add holiday
              </Button>
            </div>
            {form.holidays.length > 0 && (
              <ul className="schedule-holidays">
                {form.holidays.map((day) => (
                  <li key={day}>
                    {new Date(`${day}T00:00`).toLocaleDateString(undefined, {
                      dateStyle: "medium",
                    })}{" "}
                    <button
                      type="button"
                      className="link-button"
                      aria-label={`Remove the holiday ${day}`}
                      onClick={() => change({ holidays: form.holidays.filter((d) => d !== day) })}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="choice">
            <input
              type="checkbox"
              id={`${uid}-previous`}
              checked={form.require_previous}
              onChange={(e) => change({ require_previous: e.target.checked })}
            />
            <label htmlFor={`${uid}-previous`}>
              Students must also finish the module before it
            </label>
          </div>
          <p className="muted">
            Each module opens by GitHub’s clock, so changing the computer’s date does not open it.
            Students need the internet once for each opening. Work in open modules needs none.
          </p>
        </div>
      )}

      <div className="btn-row">
        <Button type="submit" variant="secondary" disabled={!changed || !valid || save.isPending}>
          Save
        </Button>
        {changed ? (
          <span className="muted">Not saved yet.</span>
        ) : (
          save.isSuccess && (
            <span role="status">Saved. Students get it with the next version you submit.</span>
          )
        )}
      </div>
      {save.isError && <p role="alert">{save.error.message}</p>}

      {on && !changed && saved.openings.length > 0 && (
        <div className="schedule-dates">
          <h4>{joining ? "For a student who joins now" : "Opening dates"}</h4>
          <ol className="schedule-openings">
            {shown.map((o, i) => (
              <li key={i}>
                <span>{o.title}:</span> <span className="muted">{openingTime(o.at)}</span>
              </li>
            ))}
          </ol>
          {saved.openings.length > FIRST && (
            <button
              type="button"
              className="link-button"
              aria-expanded={all}
              onClick={() => setAll((v) => !v)}
            >
              {all ? "Show fewer" : `Show all ${String(saved.openings.length)}`}
            </button>
          )}
        </div>
      )}
    </form>
  );
}
