# Step 3: finish the course

All modules exist.

**You write:** `course/course.json`, `course/manifest.json`, `course/README.md`, `course/CHANGELOG.md`, and `course/requirements.in` only if the blueprint lists `packages`.

## Do this in order

1. **`course.json`.** Follow `guide/files.md`. Copy `id`, `title`, `description`, `subject`, `language`, `outcome`, `skills` and `project` from the blueprint, but leave out the project's `steps`. Add `"kind": "project"` only when the blueprint's `style` is `project`. List every module with its path. Copy `placement` into `placement.questions`.
2. **`manifest.json`.** Work out `required_features` like this. Do not guess:
   1. Read every `activities.json`. For each different `type`, add `activity:<type>@1`.
   2. Read every `lesson.md` and every file in `learn/`. For each different `:::interactive` type, add `viz:<type>@1`. Add the ones for `mermaid`, `python trace` and `sql trace` blocks if they appear.
   3. Add the `runtime:` features with the table in `guide/files.md`.
   4. Remove duplicates. Do not add anything that you did not find.
3. **`README.md`.** Replace every `REPLACE_ME`. Add one table row per module.
4. **`CHANGELOG.md`.** Under `## 1.0.0`, write one line per module.
5. **`requirements.in`.** One package name per line.

Do not write `trainer_recipients`, `protect_submissions` or `requirements.txt`. They are added later.

## Read the course once more

Read all modules in order, as a student would.

- [ ] Is the ID in `course.json` the same as `content_id` in `manifest.json`? Are the two versions the same?
- [ ] Is each folder in `modules/` listed, in the right order?
- [ ] Is anything used before it is taught?
- [ ] Does each project step work with the solution of the step before it?
- [ ] Is every skill practised in a level and tested in a checkpoint?
- [ ] Is no `REPLACE_ME`, "TODO" or sample text left?

Correct what you find. In your notes, list the facts and answers that the teacher should check first. Then stop.
