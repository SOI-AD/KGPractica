# 0058 · New practice for weak skills

Accepted for 0.8.0. Extends ADR-0036: a student who misses a skill gets a new exercise for it, marked "Personalized to you".

## Who writes the exercises

The **teacher's AI writes them once**, as part of the course. The app then chooses for each student. The first idea was that every student makes exercises with their own Gemini key. It was dropped:

- Google's terms (effective 23 March 2026) require users of the Gemini API to be 18, and forbid it in apps that people under 18 are likely to use. First-year students can be 17.
- One set for the whole class costs far fewer tokens than one for every student.
- Students need no key, account or internet, and nothing about them is sent to an AI provider.

The price is that the supply is limited: three exercises for each skill of a module.

## In a course

- `modules/<module>/practice/<skill>.json`, in the format of `activities.json`, at most 10 exercises. The file is named after a skill that the module teaches.
- Only `code-editor`, `debugging`, `predict-output` and `sql-query`: KGPractica can prove these by running their solution. IDs may not repeat an activity of the module.
- `module.json` does not name the folder. Versions before 0.8.0 ignore it, so a course needs no higher minimum version for it.

## For the student

- A skill is missed when the latest unaided try of one of the course's levels with that `primary_skill` did not pass. The next extra exercise of that module then leads the practice plan, on Home and in My skills, one at a time, until it is passed. After two failed tries, the level itself links to it.
- Extra exercises earn no XP and change no marks, levels or checkpoints. Only the course's own levels decide whether a skill is still weak.
- Tries are saved in the attempt log like any other and are part of the submission. Passed ones count towards achievements. Trainers have no separate view of them yet.
- Turning off suggestions also turns these off.

## For the teacher

- **Check and preview** has **Write extra practice**, about one request for each module (step 6 of the template). The request holds the lesson and what each task asks, but no answers, tests or unused formats. Other requests do not include the extra exercises, unless the teacher's change speaks of practice.
- With Gemini, KGPractica then runs every new exercise in the sandboxed workers (ADR-0015, ADR-0051). What fails goes back to the AI, at most twice, with only the files of that skill. What still fails is taken out; `authoring/history/` keeps it.
- With another AI program, **Check my course** runs them, and lists what to fix.
- An extra exercise counts as failed when its solution is missing or marked wrong, when its starter already passes, or when it needs a package that the check does not have. **Submit** does not send a course with a failing one. C exercises stay "could not be tried" when the C tools are not installed.

## Limits

- A working solution does not show that an exercise is clear or teaches well. The teacher should read them; the preview shows one after a missed level.
- The background run happens while the course's page is open. Leaving the page stops it, and coming back starts it again.
- Skills without coding levels get no extra practice.
