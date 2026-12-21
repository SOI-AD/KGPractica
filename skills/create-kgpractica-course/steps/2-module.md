# Step 2: write one module

Write one module at a time, exactly as the approved blueprint describes it. Use its IDs, order, types and ratings.

## Files

In `course/modules/<module-id>/`:

- `module.json`
- `lesson.md`: the whole lesson, in sections
- `learn/01-….md`, `learn/02-….md`: one short card per level
- `activities.json`: every level and checkpoint task
- `assessment.json`: the checkpoint
- `visualizations/<id>.json`: data for each visual
- `datasets/<name>.sql`: only for SQL

And in `authoring/solutions/<module-id>/`: a working answer for every `code-editor`, `debugging`, `project-step` and `sql-query`, named after the activity, such as `m1-split-line.py`. For a project step with several files, use a folder with the activity's name.

## Order of work

1. **Solutions first.** Write the finished answer for each task, then make the starter code by taking parts away.
2. **Tests next.** For each task cover a normal case, an edge case and a likely mistake. The solution passes every test. The starter fails at least one.
3. **Activities**, with 2 to 3 hints and an explanation each.
4. **Lesson sections and learn cards.** They teach what the tasks need, no more.
5. **Visuals.** At least 3 larger ones, on the ideas students find hardest.
6. **Checkpoint.** New tasks that need the same skill in a different situation.
7. **`module.json`** last, so every reference is right.

## Check before you answer

- Every ID used in one file exists in the other.
- Every activity is in a level or in the checkpoint, never both.
- The level's `learn` file, each visual and each dataset exists.
- Nothing is used before it is taught.
- Each expected output is exactly what the solution prints.
- Read the lesson as a student who knows only the earlier modules. Can they do level 1?
