# Step 2B: write the lesson of one module

The tasks of this module already exist. The lesson teaches what they need, and nothing more.

**You write:**

- `course/modules/<module>/lesson.md`
- `course/modules/<module>/visualizations/<id>.json`, one for every `:::interactive` block

## Do this in order

1. Read the module's `sections` in the blueprint and its tasks in `activities.json`. List every technical word, formula, unit and Python feature that the tasks and the checkpoint use. What earlier modules explained is known. **Everything else must be explained in this lesson**, with a small example, in the section where it fits.
2. Write one `## ` section for each entry of `sections`, in the same order. Use the pattern in `guide/lesson.md`.
3. For each section, add the visual that the blueprint names. The names `python-trace`, `sql-steps`, `mermaid` and `code` are code blocks inside `lesson.md`. All others are `:::interactive` blocks with a data file.
4. Write the data file for each block. Copy the fields from `guide/visuals.md` and change all the content. Take the most time for each `picture`, and go through the five questions in `guide/picture.md`.
5. **Look at your pictures**, if you can open files yourself. While the course is open in KGPractica, it draws each `picture` a few seconds after you save it: `authoring/pictures/<module>/<id>.png`, and what its check found in `<id>.txt` beside it. Wait up to 20 seconds for them. Open every image and follow `guide/looking.md`. After a correction, wait until the `.txt` file has changed, then look again, only once more for each picture. If no drawing appears, go on without.
6. Never show the answer of a level or checkpoint task. Use a different small example.

## Final check

- [ ] Does each section have 80 to 150 words and one idea?
- [ ] Does each section have something to **do**? A `mermaid` diagram, a picture or a table alone is not enough. Add a `check` panel.
- [ ] Does each `:::interactive` block have a file in `visualizations/` with exactly the same `id`?
- [ ] Does every `:::` block have its own closing `:::` line?
- [ ] Is every code block closed?
- [ ] Does the first section have a `picture` that shows the real thing, with a guess?
- [ ] Does every slider change something that can be seen?
- [ ] Are there at least 3 different kinds of visuals?
- [ ] Is every number and output in a visual correct?
- [ ] Is everything that the tasks need explained here or in an earlier module?
- [ ] Is every new word explained and written in **bold** once, and nothing explained again that an earlier module explained?

Then stop.
