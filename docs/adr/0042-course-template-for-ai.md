# 0042 · The course template is instructions, not a sample

Accepted. An AI needs to write a whole course for any subject. Our sample course was thin, and an AI copies what it sees, so a sample pulls every course towards the same topic and shape.

- `skills/create-kgpractica-course/` is the template and the only copy of it. It is also the installable skill, and it becomes the public template repository.
- It holds rules (`AGENTS.md`), small steps (outline; tasks, lesson and learn cards of each module; finish; fix; revise), guides with the exact formats, and JSON Schemas. It has **no sample module**. The old sample course is removed.
- Each format is shown once as a very small example. A test puts all of them through the app's validator, so the instructions cannot promise something that the app refuses.
- The outline (`authoring/blueprint.json`) comes first and the teacher approves it before anything else is written. It lists every syllabus topic, and a topic that is left out needs a reason.
- Modules are written one at a time, so a small context or a lost connection costs one module at most.
- Teachers may use a small, cheap model. So each step names its input and output files, ends with a checklist and a stop, and offers ready-made level and checkpoint plans instead of asking the model to design them. A test checks these plans against the quality rules.
- `authoring/` holds the brief, the outline and the solutions. Only `course/` is published, so private files cannot be published by forgetting an ignore rule.
- An AI answers with whole files as data (ADR-0037). Amending ADR-0037: it may also write `authoring/blueprint.json` and `authoring/solutions/`. KGPractica still refuses `course/.github/`, `course/submissions/`, `course/trainers.json` and trainer keys.
