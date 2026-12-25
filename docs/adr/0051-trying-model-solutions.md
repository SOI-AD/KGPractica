# 0051 · Trying the model solutions

Accepted. A task with a wrong expected answer marks correct work as wrong, and reading the files cannot find that. So **Check my course** also runs the course's own solutions, and **Submit** does the same before it sends anything.

- Tried: `code-editor`, `debugging`, `project-step` and `sql-query` with the files in `authoring/solutions/`; `predict-output` with its own code; `tdd` with its reference solution against the hidden tests.
- **Code runs only in the sandboxed workers** (ADR-0015). The check starts workers of its own, without the active course's packages, and ends them afterwards. Rust reads the files, refuses links, and never runs anything.
- **The verdict is the student's.** Rust scores what the solution gave with the same function that scores a student's answer. TDD is the exception: its tests give the verdict, as they do for students.
- A solution that would be marked wrong **must be fixed**: Submit does not send the course. It goes to the AI with the check's other findings (step 4 of the template).
- A starter that already passes is advice. A project step starts from the solution of the step before it.
- "Could not be tried" is not "wrong". It is listed separately, and does not stop Submit: no solution in the folder (courses made before the template), C tools not installed, a Python package that is needed, or a prediction whose program ends with an error.
- The teacher sees which task is being tried and can stop.

## Limits

- The check in Submit runs in the teacher's app, so it is help for honest authors and not a guarantee. Owners still go through the course before approval (ADR-0046), and the catalogue's automatic check does not run solutions.
- A solution shows that the task can be solved and is marked right. It does not show that other correct answers are accepted, or that an explanation is true.
- Regex tasks have no stored solution, so they are not tried.
