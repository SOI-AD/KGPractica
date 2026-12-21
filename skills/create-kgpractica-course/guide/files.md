# The other files

The examples show the format only. Paths use `/` and never contain spaces.

## `course/manifest.json`

```json file=manifest
{
  "schema_version": "1.0",
  "content_id": "home-energy",
  "content_version": "1.0.0",
  "minimum_app_version": "0.6.0",
  "project_code": "hen01",
  "required_features": ["activity:code-editor@1", "viz:sort@1", "runtime:python@1"],
  "course_file": "course.json"
}
```

- `content_id` equals the course's `id`, and `content_version` its `version`.
- `project_code` is 2 to 20 lowercase letters, digits or hyphens. It becomes part of each student's repository name.
- Do not write `trainer_recipients` or `protect_submissions`. They are added for you.

**Features.** Declare exactly what the course uses, in tasks, the lesson and the learn cards:

| You use | Declare |
|---|---|
| A task type | `activity:<type>@1` |
| An `:::interactive` block | `viz:<type>@1` |
| A `mermaid` block | `viz:mermaid@1` |
| A `python trace` block | `viz:python-trace@1` and `runtime:python@1` |
| A `sql trace` block | `viz:sql-steps@1` and `runtime:sql@1` |
| Python in a task or project, or `tdd` | `runtime:python@1` |
| SQL in a task, or `sql-query` | `runtime:sql@1` |
| C in a task or project | `runtime:c@1` |
| `requirements.txt` | `runtime:python-packages@1` |

## `course/course.json`

```json file=course
{
  "id": "home-energy",
  "title": "Read Your Home's Energy Use",
  "description": "Analyse a month of meter readings with Python.",
  "subject": "Data analysis",
  "language": "en",
  "version": "1.0.0",
  "kind": "project",
  "outcome": "Turn raw meter readings into a short report that names the most costly device.",
  "skills": [{ "id": "read-data", "title": "I can turn a line of text into numbers" }],
  "project": {
    "id": "energy-report",
    "title": "Energy Report",
    "summary": "A program that reads meter readings and prints what each device costs.",
    "language": "python",
    "entry": "main.py",
    "result": "```text\nEnergy Report\nHeater  180 Rs\n```"
  },
  "placement": { "questions": [{ "module": "m1-readings", "activity": "m1-predict-join" }] },
  "modules": [{ "id": "m1-readings", "path": "modules/m1-readings", "order": 1 }]
}
```

- `kind` is `project` for a project course. For a topic course leave it out. `project` is then optional.
- The project's `language` is `python` or `c`. For a Flask app add `"web_app": "app"`, which turns on the Preview tab.
- Placement questions are quick levels of the named module: `multiple-choice`, `multi-select`, `fill-blanks`, `matching`, `ordering` or `predict-output`.

## `module.json`

```json file=module
{
  "id": "m1-readings",
  "title": "Read the meter",
  "description": "Turn lines of text into numbers you can add up.",
  "order": 1,
  "estimated_minutes": 60,
  "xp_reward": 100,
  "difficulty": "beginner",
  "learning_objectives": ["Split a line of text into its parts"],
  "skills": ["read-data"],
  "prerequisites": [],
  "levels": [
    {
      "activity": "m1-predict-join",
      "primary_skill": "read-data",
      "practice_rating": 900,
      "learn": "learn/01-text-or-number.md",
      "story": {
        "title": "The bill doubled",
        "scenario": "The hostel's electricity bill doubled this month. The warden gives you a file with every reading.",
        "context": "Meters all over the city write files like this one.",
        "task": "Find out why adding two readings gives a strange result."
      }
    },
    { "activity": "m1-total-cost", "primary_skill": "read-data", "practice_rating": 1200 }
  ],
  "lesson_file": "lesson.md",
  "activities_file": "activities.json",
  "assessment_file": "assessment.json",
  "completion": { "minimum_assessment_score": 60, "required_activities": ["m1-total-cost"] }
}
```

- `difficulty` is `beginner`, `intermediate` or `advanced`.
- `primary_skill` must be one of the module's `skills`. Give each skill at least 3 levels.
- `required_activities` lists the hands-on levels, including every project step. Checkpoint tasks do not belong there.
- `story` is plain text. Give the first level one, and at most two more.
- `prerequisites` are module IDs, usually the module before.

## `assessment.json`

```json file=assessment
{
  "id": "m1-checkpoint",
  "title": "Read the meter: checkpoint",
  "description": "Show that you can turn text into numbers in a new situation.",
  "passing_score": 60,
  "attempt_limit": null,
  "time_limit_minutes": 25,
  "shuffle_questions": true,
  "questions": [{ "activity_id": "m1-fix-average", "points": 20, "required": true }]
}
```

Give 10 points to a quick question and 20 to a hands-on one. Leave out project steps.

## Python packages

Only if the course cannot do without one, such as Flask. List it in `course/requirements.in` and in the blueprint's `packages`. It must be pure Python, or one that Pyodide supports. Do not write `requirements.txt`: its checksums have to be made by `pip-compile --generate-hashes requirements.in`. Say so in the notes.
