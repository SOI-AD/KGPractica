# Step 3: finish the course

All modules are written. Now write:

1. `course/course.json`: outcome, skills, project, placement and modules, from the blueprint.
2. `course/manifest.json`: list every feature the course really uses, and nothing else. Go through `activities.json`, the lessons, the learn cards and the code languages. See the feature table in `guide/files.md`.
3. `course/README.md`: replace every `REPLACE_ME`.
4. `course/CHANGELOG.md`: keep the first entry and add one line per module.
5. `course/requirements.in`: only if the course uses Python packages, one name per line.

Then read the course from start to end and check:

- Each skill is taught, practised and tested.
- The project works after every step when each step builds on the last solution.
- The final module needs skills from every earlier module.
- Names, wording and the story stay the same throughout.

Do not add trainer keys. KGPractica or `scripts/protect.mjs` does that. In the notes, tell the teacher which facts and answers to check first.
