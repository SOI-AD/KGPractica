# Step 5: change what the teacher asks

**You write:** only the files that you change, each one whole.

## Do this in order

1. Read the request twice. In your notes, write in one or two sentences what you will change.
2. List every file that has to change. Use this table:

| You change | Also check |
|---|---|
| A task's code or question | its tests, hints, explanation and solution |
| A project step | all later project steps and their solutions |
| Add or remove a level | `activities.json`, `module.json` and the blueprint |
| Add or remove a checkpoint task | `activities.json`, `assessment.json` and the blueprint |
| Add or remove a visual | `lesson.md` or the learn card, and its data file |
| Use a new or no longer used type | `required_features` in `manifest.json` |
| Add, remove or move a module | `course.json`, `prerequisites`, the project's step numbers and the blueprint |

3. Make the change. Leave everything else exactly as it was, letter by letter.
4. **Keep the ID when you correct a task.** When you replace a task with a different one, use a new ID. Students' progress is saved under the ID.
5. If you changed a `picture` and can open files yourself, look at its drawing as step 5 of `steps/2b-lesson.md` says.
6. If the request breaks a rule in `AGENTS.md`, do the closest thing that is allowed and explain it in your notes.
7. Only if the teacher says that the course is already released: raise `content_version` in `manifest.json` and `version` in `course.json` to the same new number, and add it to `CHANGELOG.md`. Use the last number for corrections (1.0.1), the middle one for new content (1.1.0), and the first one when tasks are removed or replaced (2.0.0).

## Final check

- [ ] Did you do everything that was asked, and nothing else?
- [ ] Does every name still match in all files?

Then stop.
