# Step 2C: write the learn cards and `module.json`

The tasks and the lesson of this module already exist.

**You write:**

- `course/modules/<module>/learn/01-<name>.md`, `02-<name>.md` and so on
- `course/modules/<module>/module.json`
- `course/modules/<module>/visualizations/<id>.json`, only if a card needs a new visual. Most need none; then prefer `compare` or `check`

## Do this in order

1. **Learn cards.** Write one for each level that brings a new idea, usually 6 to 8 per module. Every `project-step` has one too. Mixed and repeated levels need none. The card prepares the student for the task: it shows the technique, and the Python that the task needs, on a smaller example. A task must never be the first place where something new appears. See "Learn cards" in `guide/lesson.md`.
2. **`module.json`.** Follow the format in `guide/files.md`:
   1. Copy `id`, `title`, `order`, `difficulty`, `prerequisites` and `skills` from the blueprint. `minutes` becomes `estimated_minutes`, and `objectives` becomes `learning_objectives`.
   2. Write one entry in `levels` for each level, in the blueprint's order: `skill` becomes `primary_skill`, and `rating` becomes `practice_rating`.
   3. Add `learn` to the levels that have a card, such as `learn/01-text-or-number.md`.
   4. Add a `story` to the first level.
   5. `required_activities` lists the hands-on levels.
   6. Keep `xp_reward` at 100, the three file names and `minimum_assessment_score` at 60 as shown.

## Final check

- [ ] Does `levels` contain every level of the blueprint, and no checkpoint task?
- [ ] Is every `activity` spelled exactly as in `activities.json`?
- [ ] Does every `learn` file exist, and is every card used by one level?
- [ ] Is every `primary_skill` in the module's `skills`?
- [ ] Does `required_activities` contain only levels?
- [ ] Can a student who read the lesson and the card start the task without looking anything up?
- [ ] Does no card give away the answer to its task?

Then stop. The next module starts again with step 2A.
