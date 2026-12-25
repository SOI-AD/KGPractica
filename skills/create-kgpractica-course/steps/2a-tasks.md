# Step 2A: write the tasks of one module

You work on **one** module. Its ID is written as `<module>` below.

**You write:**

- `course/modules/<module>/activities.json`
- `course/modules/<module>/assessment.json`
- `course/modules/<module>/datasets/<name>.sql`, only if a task uses SQL
- `authoring/solutions/<module>/…`, one for every coding task

## Do this in order

1. Find the module in the blueprint. Its `levels` and `checkpoint` are your list of tasks. Use the same IDs and types. Do not add or leave out any.
   Then list what students know by now: `introduces` of this module's sections and of all earlier modules. Your tasks may use only this. If a task needs something else, make the task simpler.
2. **Datasets** first, if there are any.
3. For each `code-editor`, `debugging`, `project-step` and `sql-query`:
   1. Write the **correct solution**. Save it as `authoring/solutions/<module>/<task-id>.py`, `.sql` or `.c`. For a project step, save the folder `authoring/solutions/<module>/<task-id>/` with **all** project files as they are after this step.
   2. Work out what it prints or returns, line by line.
   3. Write the **tests**: one normal case, one edge case (empty, zero, the last item) and one case that catches the common mistake.
   4. Make the **starter code** by taking the important part out of the solution. For `debugging`, put one mistake into it.
   5. Check: the solution passes every test, and the starter fails at least one.
4. For every other task, write the question and the right answer. Then check the answer again.
5. Write 2 or 3 `hints` and one `explanation` for every task.
6. Put all tasks into `activities.json`: first the levels in order, then the checkpoint tasks.
7. Write `assessment.json`. It lists only the checkpoint tasks:

```json file=assessment
{
  "id": "m1-checkpoint",
  "title": "Read the meter: checkpoint",
  "description": "Show that you can turn text into numbers in a new situation.",
  "passing_score": 60,
  "attempt_limit": null,
  "time_limit_minutes": 26,
  "shuffle_questions": true,
  "questions": [{ "activity_id": "m1-fix-average", "points": 20, "required": true }]
}
```

- `id` is the module's number and `-checkpoint`. Keep `passing_score`, `attempt_limit` and `shuffle_questions` as shown.
- `time_limit_minutes`: 2 for each quick task and 6 for each hands-on one. The usual 7 tasks need 26.
- `points` come from the checkpoint plan. `required` is `true` for hands-on tasks and `false` for quick ones.

## Tests: how to choose

| The student writes | Use |
|---|---|
| A Python function | `check` with `assert` and a message, and `"expected": { "exit_code": 0 }` |
| A program that prints | `expected.stdout` with `"compare": "trimmed"` |
| A program that asks for input | the same, with `stdin` such as `"5\n7\n"` |
| A C program | `stdin` and `expected.stdout`. Never `check`. |
| A Flask app | `check` with `app.test_client()` |

## Final check

- [ ] Is every level and checkpoint task of the blueprint in `activities.json`, with exactly the same ID and type?
- [ ] Does `assessment.json` list every checkpoint task and no level?
- [ ] Does every task have `title`, `prompt`, 2 or 3 `hints` and `explanation`?
- [ ] Does the prompt say exactly what to write: the function's name, its inputs, what it returns or prints?
- [ ] Is every expected output exactly what the solution prints?
- [ ] Is every technical word, formula, unit and Python feature in a task introduced in this module or an earlier one?
- [ ] Does each hands-on task ask for one new thing at most, in plain words?
- [ ] Does every `dataset` have a file with that name?
- [ ] Is the JSON correct? Look at the table in `AGENTS.md` again, above all `\n`, `\"` and `\\`.

Then stop.
