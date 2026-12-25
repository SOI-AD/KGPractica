# Step 6: write extra practice for one module

KGPractica gives these exercises to a student who misses a skill. The module is finished. You only add exercises.

**You write:**

- `course/modules/<module>/practice/<skill>.json`, one file for each skill that needs one. It is a list of tasks, in the same format as `activities.json`
- `authoring/solutions/<module>/<task-id>.py`, `.sql` or `.c`, one for every `code-editor`, `debugging` and `sql-query`

## Which skills

A skill of the module gets a file when a level with this skill is a `code-editor`, `debugging`, `predict-output`, `sql-query`, `tdd` or `project-step`. The file has the skill's ID as its name.

## Do this in order

For each skill, write **3 exercises**:

1. **Smaller** than the skill's first level: one step, almost the example of the lesson.
2. **The common mistake**: a `debugging` or `predict-output` task about what students usually get wrong.
3. **A new situation**, as hard as the skill's middle level.

For each exercise:

1. Use only what this module's lesson and earlier modules explain.
2. Use only `code-editor`, `debugging`, `predict-output` and `sql-query`. Use plain Python without extra packages, and only datasets that exist.
3. Write the correct solution first. Work out line by line what it prints or returns. Then write the tests, and then the starter code, which must fail at least one test.
4. Choose a story, names and numbers that no task of the module uses. Never repeat a checkpoint question.
5. Write a `title`, 2 or 3 `hints` and an `explanation` that names the mistake behind a wrong answer.
6. The ID begins with the module's number and `-extra-`, such as `m1-extra-fix-total`.

Do not change `module.json`, `activities.json` or any other file.

## Final check

- [ ] Does every file have exactly 3 exercises, from easy to harder?
- [ ] Does every solution pass all its tests, and does every starter fail one?
- [ ] Is every expected output exactly what the code prints?
- [ ] Does every ID begin with the module's number and `-extra-`?

Then stop.
