# 0060 · Modules that open on a schedule

Accepted. **Amended by [ADR-0061](0061-real-time-for-schedules.md):** GitHub's clock opens modules, not the computer's. Amends ADR-0025 (what opens next) and ADR-0026 (placement).

Trainers run courses as day-by-day training: one module a day, week or month, or one an hour in a workshop. Until now a module opened as soon as the earlier ones were complete.

## Decision

- **A setting, not a course type.** `course.json` may have `schedule`. It works for `modules` and `project` courses alike.
- **What it says:** every N hours, days, weeks or months; how many modules at a time; a start date for the batch, or none to start when each learner adds the course; the opening time with its UTC offset; days off and holidays; whether the module before must be complete (`require_previous`, on by default).
- **How time is counted**
  - Days are working days. "Every day" with Sundays off goes from Saturday to Monday.
  - Weeks and months are counted from the start date. An opening on a day off moves to the next working day, and the later ones stay where they were. A month without that day uses its last day.
  - Hours run through the night, and openings on a day off are left out.
  - From joining, the first modules open at once.
- **One moment for everyone.** The UTC offset is written in the course, so a batch opens together whatever each computer's time zone is. It does not follow daylight saving.
- **Nothing begun is closed again.** A module with an attempt stays open, whatever a later schedule or clock says.
- **Placement skips modules, not days.** A module placed out still waits for its time.
- **With `require_previous: false` only the time counts,** and prerequisites are ignored.
- **The app service decides** (`services/progression.rs`). It also refuses the lesson, Learn cards, tasks and checkpoint of a module whose time has not come. Screens ask again at the next opening, at least once a minute, and need no network.
- **A teacher's preview ignores the schedule.**
- Teach → Submit has the form. Saving raises `minimum_app_version` to 0.8.0, because older apps do not know the field.

## Limits

- **It is not enforcement.** The app uses the computer's clock and the course files are already on it. A learner can open modules early by changing the date, or read the files. An app clock behind the last recorded attempt is already sealed for the trainer (`clock_rollback`, ADR-0014).
- A new start date is a course update that learners must download. Batches with different dates need their own copy of the course, or a start from joining.
- From joining, the count starts when the course is added on that computer. A second computer starts its own count.

## Considered

- **A third course type:** rejected, because a project course could then not have a schedule.
- **Dates sent by the trainer from a server:** rejected. It needs a hosted service and remote control of learners (invariants 2 and 6).
