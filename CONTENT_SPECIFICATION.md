# KGPractica Content Specification

**Status:** Initial v1 contract  
**Audience:** Course authors, app engineers, and reviewers

## 1. Purpose

This document defines the repository format consumed by KGPractica. Content is portable, reviewable, and validated before display. It must not contain executable application code.

## 2. Repository layout

```text
course-repository/
├── manifest.json
├── course.json
├── requirements.txt            # optional: Python packages (ADR-0023)
├── README.md
├── CHANGELOG.md
├── schemas/                    # optional authoring copies
├── assets/
│   ├── images/
│   ├── diagrams/
│   ├── audio/
│   └── video/                  # preferably links unless size is appropriate
├── modules/
│   ├── 01-programming-foundations/
│   │   ├── module.json
│   │   ├── lesson.md
│   │   ├── activities.json
│   │   ├── assessment.json
│   │   └── assets/
│   └── ...
└── resources/
```

**Reserved path:** `submissions/` at the repository root belongs to learners (ADR-0003). A course repository must not contain it; content validation fails if it exists. The app creates it in the student's fork for progress snapshots.

**Python packages** (optional, ADR-0023). A course whose code imports third-party packages, such as Flask, lists them in `requirements.txt` at the root. Write the packages you use in `requirements.in`, then run `pip-compile --generate-hashes requirements.in` and commit the `requirements.txt` it writes, with every package pinned (`flask==3.1.3`) and hashed (`--hash=sha256:…`). Declare `runtime:python-packages@1` in the manifest.

- Packages must have a pure-Python wheel on PyPI, or be built for WebAssembly by Pyodide (MarkupSafe is, for example).
- Learners download them during setup and the app checks every file against your hashes. Nothing is installed with pip.
- The packages run only in the sandbox, like all course code. Change `requirements.txt` in a course update and learners are asked to download the new set.

The app's canonical schemas live in `kgpractica-app/schemas`. Course repositories may vendor a copy for offline authoring validation, but the app's bundled schemas determine runtime acceptance.

## 3. Manifest

`manifest.json` is the entry point. It declares the content contract version, course identity, minimum app version, required renderer features, and course descriptor path.

Example:

```json
{
  "schema_version": "1.0",
  "content_id": "python-fundamentals",
  "content_version": "1.0.0",
  "minimum_app_version": "0.1.0",
  "required_features": [
    "activity:multiple-choice@1",
    "activity:code-editor@1",
    "viz:memory-visualizer@1"
  ],
  "course_file": "course.json"
}
```

Optional `project_code` (2–20 characters: `a-z`, `0-9`, `-`, starting with a letter or digit) is the short course code in each learner's fork name, `<register number>_<project code>`, for example `711726ucs123_pyf01` (ADR-0021). Without it the `content_id` is used. Courses that set it need KGPractica 0.3.0 or newer, so raise `minimum_app_version` with it.

For SOI-AD course releases using centralized analytics, require at least 0.5.0. Include the published organization recipient and the trainer’s verified public recipient, and set `protect_submissions` to true. Protected outcomes from v0.5 include the course source, version, installation ID and recipient list inside the encrypted payload. See [organization setup](docs/guides/organization-analytics.md).

Optional `trainer_recipients` lists one or more [age](https://age-encryption.org) public recipients (`age1…`). When present, the app encrypts detailed integrity records to these keys so that only the trainer can read them (ADR-0012). Keep the matching private key out of every repository.

An optional root file `trainers.json` (`"format": "kgpractica-trainers-v1"`) maps those recipients to GitHub accounts: `login`, `github_id`, `recipients` and `added_at` for each person. KGPractica Teach → Share and `protect.mjs` maintain it; it holds public data only and is not course content (ADR-0034).

Starting in 0.4.0, the optional manifest boolean `protect_submissions` defaults to false. Set it to true with at least one verified `trainer_recipients` key to encrypt new submission payloads, including answers, work and student details. The app adds `.age` to encrypted filenames. Integrity records are already sealed. Missing recipients fail validation and invalid encryption keys prevent protected export. The public `snapshot.json` summary, filenames, fork name, course files and prior history remain visible. See [ADR-0030](docs/adr/0030-checkpoint-and-submission-privacy.md). Set `minimum_app_version` to at least `0.4.0` for this field or animated scenes (`viz:scene@1`).

`required_features` entries use `namespace:feature-name@major-version`, where namespace is `activity` (activity renderers), `viz` (lesson visualizations, including `viz:mermaid@1`), `runtime` (code runtimes such as `runtime:python@1`, `runtime:sql@1`, `runtime:c@1`; ADR-0015), or `media` (`media:video@1`, `media:video-embed@1`, `media:animation@1`; ADR-0017). There is no implicit baseline: every activity type and visualization the course uses must be listed (ADR-0002). Validation fails if a used feature is undeclared or a declared feature is unavailable in this app version; all missing features are reported together. A declared but unused feature produces a warning.

## 4. Course descriptor

`course.json` contains course-level metadata and an ordered list of module references. Paths are relative to the repository root and must remain inside it after normalization.

Example:

```json
{
  "id": "python-fundamentals",
  "title": "Python Fundamentals",
  "description": "A practical introduction to Python programming through object-oriented programming.",
  "subject": "Programming",
  "language": "en",
  "version": "1.0.0",
  "outcome": "Write, run and explain a small Python program that stores, repeats and decides.",
  "skills": [
    { "id": "variables", "title": "I can store a value in a variable" },
    { "id": "loops", "title": "I can repeat steps with a loop" }
  ],
  "modules": [
    {
      "id": "01-programming-foundations",
      "path": "modules/01-programming-foundations",
      "order": 1
    }
  ]
}
```

`project` (optional, ADR-0022) declares the course's guided project: `{ "id", "title", "summary", "language", "entry", "result" }`.

- `summary` says in plain words what the learner will build.
- `language` is `python` or `c`.
- `entry` is the file that runs, for example `app.py`.
- `web_app` (optional, Python only, ADR-0024) names the WSGI app in the entry file, for example `"app"` for `app = Flask(__name__)`. It adds a **Preview** tab that shows the page for any address, without a server; `app.run()` prints a note instead of starting one.
- `result` (Markdown, optional) shows the finished program, for example a sample run.

Its steps are `project-step` activities (§7), and a project needs at least one step.

`kind` is `modules` (the default) or `project`. In a `project` course, such as "Flask from zero", the whole course builds the project: the course page leads with it and calls the modules milestones. A `project` course must declare `project`, and every module should have at least one step (validation warns otherwise).

`placement` (optional, ADR-0026) is a short test offered before the learner starts: `{ "questions": [{ "module": "m1-basics", "activity": "m1-type-of-text" }] }`, at most 40. Use quick, automatically checked activities of the named module (multiple-choice, multi-select, fill-blanks, matching, ordering or predict-output). The learner starts at the first module with a missed question; earlier modules open fully but still need their checkpoint. Give every module you want to be skippable at least one question.

`outcome` and `skills` are optional, and `skills` needs `outcome` (ADR-0020). State the outcome as what a learner who started from zero can do at the end. Write each skill as the learner would say it ("I can …"). Each skill should be taught by at least one module: validation warns (`skill_not_taught`) otherwise. A skill becomes **Can do** for a learner when every module that teaches it has its checkpoint passed. Courses that use these fields need KGPractica 0.3.0 or newer.

### Schedule (ADR-0060, 0.8.0)

`course.json` may open modules at set times. It needs `minimum_app_version` 0.8.0.

```json
"schedule": {
  "every": 1,
  "unit": "day",
  "modules_per_opening": 1,
  "start_date": "2027-01-04",
  "time": "09:00",
  "utc_offset": "+05:30",
  "days_off": ["sunday"],
  "holidays": ["2027-01-14"],
  "require_previous": true
}
```

`unit` is `hour`, `day`, `week` or `month`. Without `start_date`, the count starts when each learner adds the course. Openings follow GitHub's clock, so each one needs the internet once (ADR-0061). With `"require_previous": false` only the time counts, and prerequisites are ignored.

## 5. Module descriptor

Example:

```json
{
  "id": "01-programming-foundations",
  "title": "Programming Foundations",
  "description": "Learn algorithms, pseudocode, and problem decomposition.",
  "order": 1,
  "estimated_minutes": 45,
  "xp_reward": 100,
  "difficulty": "beginner",
  "learning_objectives": [
    "Describe an algorithm",
    "Translate a simple problem into pseudocode"
  ],
  "skills": ["variables"],
  "prerequisites": [],
  "lesson_file": "lesson.md",
  "activities_file": "activities.json",
  "assessment_file": "assessment.json",
  "completion": {
    "minimum_assessment_score": 70,
    "required_activities": ["activity-001"]
  }
}
```

Optional `skills` lists the course skills (`course.json` `skills`) this module teaches. An unknown skill id is an error.

**Levels** (optional, ADR-0025). A module is played as a row of levels, one task each. List them in order:

```json
"levels": [
  {
    "activity": "m1-type-of-text",
    "learn": "learn/01-variables.md",
    "story": {
      "title": "Your first day",
      "scenario": "You join a team that keeps student marks…",
      "context": "Every program names the values it works with.",
      "task": "Pick the type of the value \"90\"."
    }
  },
  { "activity": "m1-match-types" }
]
```

- `activity` is the level's task, an activity of this module. Each activity is in one level at most.
- `learn` (optional) is a short Markdown file, relative to the module folder, shown before the task. It follows the lesson rules (§6). Keep it to one idea.
- `story` (optional) opens the level: `title`, `scenario` (blank lines separate paragraphs), optional `context` (why it matters) and `task`, in plain text.
- Every activity must be in a level or in the checkpoint, and every required activity in a level.
- Without `levels`, each activity becomes a level in file order, and level 1 links to the whole lesson.
- Levels open one at a time; the checkpoint opens when every level is done. The whole lesson stays readable.

Module file paths are relative to the module directory. A module may omit an assessment only if the schema and course policy explicitly permit it; the initial v1 contract requires the file.

### Optional practice metadata (0.5.0)

A level can declare `primary_skill` from the module's skills and an integer `practice_rating` from 400 through 2400. Set minimum_app_version to at least 0.5.0 when using either field. The app estimates practice mastery independently per tagged skill within each module. Untagged exercises share a module estimate. Higher ratings mean harder practice. Missing ratings use level order. Neither field affects grading, XP, prerequisites or checkpoint access.

## 6. Lesson Markdown

Use CommonMark Markdown. Raw HTML is prohibited. The app supports only these controlled constructs (ADR-0001):

```md
# Variables and values

## Concept

A variable name refers to an object.

:::callout{type="important" title="Remember"}
Python is dynamically typed.
:::

:::image{src="assets/variables.png" alt="Names referring to Python objects"}
:::

:::interactive{type="memory-visualizer" id="memory-demo-01"}
:::

:::video-link{url="https://example.org/variables" title="Variables explained" transcript="assets/variables-transcript.md"}
:::
```

Mermaid diagrams use a fenced code block with the info string `mermaid`, followed by a paragraph describing the diagram in text.

Directive rules:
- `callout` type is one of `info`, `tip`, `important`, or `warning`.
- `image` must reference an allowed local image asset and have a non-empty `alt`.
- `video-link` `url` must use `https`; the app opens it in the system browser only when the learner clicks. `transcript` is required and must resolve to a local file.
- `interactive` must reference a visualization type registered by the app and declared as `viz:<type>@<major>` in the manifest.
- `mermaid` blocks require `viz:mermaid@1`, are limited to 10,000 characters and 200 nodes (ADR-0013), and must be followed by a text description.
- `callout`, `image`, and `video-link` are core directives covered by `schema_version`; they are not declared as features.
- No directive may contain JavaScript, HTML, shell commands, or executable code.
- Unknown directives fail validation. If one reaches the renderer anyway, it is shown as a safe, visible unsupported block.

Fenced code blocks are instructional examples only. They are not automatically executed.

Additional constructs (ADR-0016, ADR-0017, ADR-0029):

| Construct | Feature | Notes |
|---|---|---|
| ```` ```python trace ```` fenced block | `viz:python-trace@1` + `runtime:python@1` | Shows a **Visualize** button; runs only when the learner clicks |
| ```` ```sql trace dataset="<name>" ```` fenced block | `viz:sql-steps@1` + `runtime:sql@1` | Uses `datasets/<name>.sql` in the module |
| `:::interactive{type="<viz>" id="<id>"}` | `viz:<viz>@<major>` | Data in `visualizations/<id>.json`, validated against the visualization's schema |
| `:::video{src captions title poster}` | `media:video@1` | Local MP4/WebM; WebVTT captions required; proposed 50 MiB limit |
| `:::video-embed{provider id title transcript}` | `media:video-embed@1` | `youtube` or `vimeo`; click-to-load in a separate window; transcript required |
| `:::animation{src alt loop}` | `media:animation@1` | Lottie (`.lottie`/`.json`); never autoplays; `alt` required |

Keep lesson sections short (one idea per section) and follow each with a quick check; see DESIGN.md §11.

### Animated concept scenes (`viz:scene@1`, ADR-0029)

Use a scene when a concept is about movement or change: something travelling between parts of a
system, or a part changing state. Write `:::interactive{type="scene" id="push-flow"}` in the
lesson and put the data in `visualizations/push-flow.json`:

```json
{
  "description": "What happens when you send your commits to GitHub with git push.",
  "nodes": [
    { "id": "laptop", "label": "Your laptop", "icon": "laptop", "x": 30, "y": 50,
      "detail": "Commits are saved here first, even with no internet." },
    { "id": "github", "label": "GitHub", "icon": "cloud", "x": 75, "y": 50 }
  ],
  "links": [{ "id": "push", "from": "laptop", "to": "github", "label": "internet", "bend": 12 }],
  "scenarios": [
    {
      "id": "accepted",
      "label": "Push accepted",
      "steps": [
        { "caption": "Your laptop has commit C; GitHub does not.",
          "nodes": { "laptop": { "items": ["A", "B", "C"] }, "github": { "items": ["A", "B"] } },
          "metrics": { "Commits not sent": "1" } },
        { "caption": "git push sends C to GitHub.",
          "flows": [{ "link": "push", "label": "C" }], "focus": ["laptop", "github"] },
        { "caption": "Both copies now match.",
          "nodes": { "github": { "items": ["A", "B", "C"], "status": "ok" } },
          "metrics": { "Commits not sent": "0" } }
      ]
    }
  ]
}
```

- `icon` is one of: `person`, `laptop`, `phone`, `browser`, `server`, `database`, `cache`, `cloud`,
  `load-balancer`, `queue`, `repository`, `branch`, `commit`, `folder`, `file`, `lock`, `key`,
  `globe`, `cpu`, `memory`, `terminal`, `package`. Courses cannot supply their own drawings.
- `x` and `y` place a component's centre on a 0–100 grid. Leave about 20 between neighbours.
- A step's `nodes` changes (`status`, `note`, `items`) and `metrics` carry forward until changed.
  An empty `note` or metric value removes it; `items: []` empties a component.
- `status` is `idle`, `busy`, `ok`, `warning`, `error` or `offline`; flow `tone` is `neutral`,
  `success`, `warning` or `danger`. `reverse: true` sends a message from `to` back to `from`.
- Add a second scenario to compare outcomes (for example "Cache hit" and "Cache miss").
- One idea per scene; keep captions to one plain sentence (DESIGN.md §11).
- Validation rejects unknown icons, duplicate IDs, and references to undeclared components or
  connections. Limits: 16 components, 32 connections, 4 scenarios, 60 steps each.

### Living pictures (ADR-0055)

`viz:picture@1` draws the real thing from data. The student guesses first, then moves sliders or drags parts and sees the drawing follow. Schema: `schemas/viz/picture.v1.schema.json`. The author's guide with a full example is `skills/create-kgpractica-course/guide/visuals.md`.

- The paper is 640 wide and 120 to 480 high. `y` grows downwards. Later shapes cover earlier ones.
- Required: `description`, `alt`, `guess` (one correct option), 1 to 4 `inputs` and 1 to 60 `shapes`. Optional: `values`, `outputs`, `messages`, `background`.
- Shapes: `rect`, `circle`, `line`, `poly`, `curve`, `text`, and `object`: one of 185 ready-made drawings by `name`, standing on `y`, at most 120 in a picture. `scene` adds a ready-made backdrop (ADR-0056). Any place, size, opacity or angle is a number or a formula. `repeat` draws copies, at most 1500 in a picture. Colours come from a fixed list.
- Formulas are those of `lab`, plus `smooth`, `noise`, `pick`, and the name `pulse`, which runs from 0 to 1 once after each change.
- `play` on an input adds a Play button. `drag` on a shape ties it to inputs. A shape whose formula has no value is left out.
- The author's check also reports a slider that changes nothing and a shape that is never seen.

### "Try it" panels (ADR-0040)

Small hands-on demos inside a lesson. They are not graded. Each one is
`:::interactive{type="<type>" id="<id>"}` with data in `visualizations/<id>.json`, and its feature
`viz:<type>@1` must be declared. Set `minimum_app_version` to at least `0.6.0`.

| Type | Use it when the learner should | Main data |
|---|---|---|
| `explore` | look at the parts of something, or follow a flow | `parts` with `label` and `detail`; `layout: "flow"`, or an `image` with `x`/`y` for each part |
| `lab` | change a value and see what it affects | `inputs` (sliders), `outputs` with a `formula`, optional `messages` and `chart` |
| `compare` | see the difference between versions | 2–4 `versions` with `code`, `output` or `image`, `highlight` lines and a `note` |
| `sort` | decide what kind each thing is | `groups`, and `items` with their `group` and `why` |
| `points` | see how data changes a result | `model` (`line`, `nearest`, `mean`), `x`, `y`, `points`; `nearest` also needs `groups` and a `probe` |
| `walkthrough` | follow code in any language | `code`, and `steps` with `lines`, `caption`, `values`, `output` |
| `check` | answer one quick question | `question`, and 2–5 `options`, each with a `why`; exactly one is `correct` |

```json
{
  "description": "Change the price and the discount. What happens to the total?",
  "inputs": [
    { "id": "price", "label": "Price", "min": 0, "max": 200, "step": 10, "value": 100, "unit": "Rs" },
    { "id": "discount", "label": "Discount", "min": 0, "max": 100, "step": 5, "value": 10, "unit": "%" }
  ],
  "outputs": [
    { "id": "total", "label": "You pay", "formula": "price * (1 - discount / 100)", "unit": "Rs" }
  ],
  "messages": [
    { "when": "discount >= 50", "text": "Half the price or more is gone.", "tone": "warning" }
  ],
  "chart": {
    "over": "discount",
    "y_label": "You pay",
    "lines": [{ "label": "With discount", "formula": "total" }]
  }
}
```

- **Formulas** use numbers, input names, results listed earlier, `+ - * / % ^`, comparisons, and
  `abs min max round floor ceil sqrt exp ln log10 sin cos tan if and or not`. A comparison gives 1
  or 0; `if(test, yes, no)` chooses. Each formula must give a number at the starting values.
- `walkthrough` output is what the author wrote; nothing is run. For Python and SQL prefer a
  `trace` block, which shows what the code really does.
- One idea per panel. Say in `description` what to try, not only what the panel is.

## 7. Activity document

`activities.json` is an array of versioned activity objects. Every activity has `id`, `type`, and `version`; `type` and `version` map to the feature `activity:<type>@<version>`, which must be declared in the manifest. The supported v1 activity types are:

| Type | Required data |
|---|---|
| `multiple-choice` | prompt, 2+ options, correct option ID |
| `multi-select` | prompt, options, correct option IDs |
| `fill-blanks` | prompt, text template, named blanks and accepted answers |
| `matching` | prompt, left and right items, correct pairs |
| `ordering` | prompt, items, correct order; optional `language` (`python`, `c`, `sql`) when the items are lines of code. Code lines keep their indentation; lines that start with spaces are shown as code even without `language`. |
| `short-answer` | prompt, response guidance, rubric |
| `code-editor` | prompt, starter code, test cases |
| `predict-output` | prompt, code, expected output |
| `debugging` | prompt, starter code, test cases |
| `practical-task` | prompt, instructions, deliverable and rubric |
| `project-step` | prompt, `project`, `step`, test cases; optional `learn` and `files`; step 1 adds the entry file |
| `sql-query` | prompt, dataset, expected result set, `order_matters` |
| `regex` | prompt, `flavor`, strings that must / must not match, optional expected groups |
| `tdd` | prompt, specification, reference solution, mutants, hidden tests |

`code-editor`, `debugging`, and `predict-output` also require `language` (`python`, `c`, or `sql`). Test cases follow the ADR-0015 harness (stdin, arguments, files, expected stdout/stderr/exit code, comparison mode, timeout).

- **Hidden tests are not secret.** A test with `visible: false` isn't listed before the learner submits, and it is shown, with its expected output, once it fails. The runner needs every test's input, files and `check` snippet, so tests reach the learner's machine. Don't treat them as hidden answer keys.
- **SQL program output.** When `language` is `sql`, the program's statements run in order against a fresh in-memory copy of the module's dataset. Standard output matches the `sqlite3` shell's default list mode:
  - no header row;
  - one line per row, values separated by `|`;
  - `NULL` printed as an empty string;
  - numbers in their shortest form, so a REAL `12.0` prints as `12` (use the `float` comparison for real numbers);
  - blobs printed as `X'hex'`.

  An error stops the run, writes `Error: <message>` to standard error, and sets exit code 1. `ATTACH` works only with `':memory:'` databases.
- **`sql-query`.** The last result set the learner's statements produce is compared with `expected`, which is not shown to the learner before checking. At most 10,000 rows are accepted.
- **`regex`.** A string matches only if the pattern matches all of it (like Python's `re.fullmatch`), for both flavors. `groups[].expected` lists each capture group of that full match, with `null` for a group that didn't take part. JavaScript patterns can't use the `verbose` flag. Checks stop after 3 seconds.
- **`project-step`** (ADR-0022). One step of the course's guided project (`course.json` `project`).
  - Put each step in the module that teaches its idea, and number the steps 1, 2, 3… in course order.
  - `learn` is a short explanation of the one idea the step needs, shown above the editor.
  - `files` maps paths to contents: the files this step adds to the project folder, for example `{"app.py": "…", "templates/index.html": "…"}`. Paths are relative, up to five levels deep, using letters, digits, `_`, `-` and `.`, with no `..` and no hidden files.
  - The learner keeps their own version of every file, and later steps build on it. Step 1 must add the entry file.
  - Tests run the entry file with the other files beside it, and Python files can import each other. The language is the project's.
  - Project steps can't be checkpoint questions. The course is complete only when every step has passed.
- **`tdd`.** Python `unittest` only.
  - Learner tests and `hidden_tests` reach the implementation as the module `solution` (`from solution import add`), and its names are also defined directly.
  - Write `hidden_tests` the same way.
  - Each mutant must make at least one test in a good learner suite fail, so make every mutant a realistic, detectable bug.
  - `reference_solution`, mutant code and `hidden_tests` are kept out of the activity's on-screen data but are delivered to the learner's machine. They are not secret.

Activity schema examples are in `schemas/activity.schema.json`. The schema is intentionally strict (`additionalProperties: false`) to prevent typos and undocumented behavior.

### Assessment answer-key warning

If the course is public and downloaded to a student's machine, objective answer keys included in the content are inspectable. Schema validation does not make them secret. For low-stakes practice, answer keys may be bundled. For higher-stakes assessments, use trainer-reviewed rubrics, randomized variants, or external assessment arrangements (supervised tests, oral checks, live demos); do not claim offline secrecy or tamper resistance. Learner submissions are tamper-evident only (ADR-0009): edits to a fork's `submissions/` made outside the app are detected and logged, but local data can still be falsified before submission.

## 8. Assessment document

An assessment references activity IDs already declared in the module's activity file. This avoids duplicating activity definitions and makes renderer selection consistent.

Example:

```json
{
  "id": "module-01-checkpoint",
  "title": "Foundations checkpoint",
  "description": "Check your understanding of algorithms and decomposition.",
  "passing_score": 70,
  "attempt_limit": null,
  "time_limit_minutes": null,
  "shuffle_questions": true,
  "questions": [
    {
      "activity_id": "activity-001",
      "points": 10,
      "required": true
    }
  ]
}
```

The app validates that every referenced activity exists and appears only once unless the assessment policy explicitly allows repeated use.

`time_limit_minutes` is optional: a positive integer, or `null`/absent for an untimed assessment (the default and recommendation). The learner's accommodation multiplier in Settings extends the limit or removes it. On expiry, answers given so far are submitted and unanswered items score 0 (ADR-0008).

## 9. Scoring and completion

- Scores are normalized to `score` and `max_score`.
- The application service, not the renderer, applies completion and XP rules.
- `minimum_assessment_score` is an integer percentage from 0 to 100.
- Required activities must have a qualifying completed attempt.
- Hints, retries, and partial credit must be reflected consistently. XP, mastery, and hint rules are defined in ADR-0007: full base XP on the first pass, a one-time improvement bonus on reaching a full score, no XP for repeats, and a visible hint penalty on XP only (scores are not affected).
- `short-answer` and `practical-task` activities are completed by learner self-review against the rubric; trainer review happens outside the app (ADR-0005).
- A course may define completion policy in module metadata; app-wide safety and compatibility rules always take precedence.
- An attempt passes at 70 % or more of its maximum score (ADR-0013).
- Assessment total: each question contributes `points × score / max_score` of its activity. A question with `required: true` must be answered before the learner can submit, except when the time limit expires. Unanswered questions score 0.

### Scoring per activity type

| Type | Maximum | Rule |
|---|---|---|
| `multiple-choice` | 1 | The selected option is `correct_option`. |
| `multi-select` | 1, or number of correct options | `partial_credit: false` (default): exactly the correct set. `true`: one point per correct option selected, minus one per incorrect option selected, minimum 0. |
| `fill-blanks` | number of blanks | One point per blank. Answers are trimmed and internal whitespace collapsed; case is ignored unless the blank sets `case_sensitive`. |
| `matching` | number of pairs, or 1 | `partial_credit: true` (default): one point per correct pair. `false`: all pairs correct. |
| `ordering` | 1, or number of items | `partial_credit: false` (default): exact order. `true`: one point per item in its correct position. |
| `predict-output` | 1 | The learner's prediction matches `expected_output` using `compare`. |
| `code-editor`, `debugging` | number of tests | One point per test: no timeout, expected stdout/stderr match with the test's `compare`, exit code equal, and `check` passes. |
| `sql-query` | 1 | Column names equal exactly; rows equal (numbers within 1e-9); row order ignored unless `order_matters`. |
| `regex` | number of cases | One point per must-match, must-not-match, and groups case. |
| `tdd` | 3 (2 without refactor) | One point each for red, green, and refactor. |
| `short-answer`, `practical-task` | rubric points | Scored by the learner's rubric self-review (criterion `points`, default 1). |

Compare modes (all normalize line endings first): `exact`; `trimmed` (trailing spaces on each line and leading/trailing blank lines ignored); `ignore_whitespace` (all whitespace removed); `tokens` (same whitespace-separated tokens); `unordered_lines` (same non-blank lines in any order); `regex` (the expected text is a pattern that must match the whole output; use syntax common to Rust and JavaScript regex engines: no lookaround or backreferences); `float` (like `tokens`, numbers may differ by `tolerance`).

Code cannot be re-run outside the WebAssembly sandbox, so the app re-applies the output comparisons itself but takes `check` results, regex case results, and TDD phase results as reported by the runtime. Like everything stored on a learner's machine, this is not tamper-proof.

## 10. Assets and path safety

- All asset references are relative paths, resolved from the **course root** (for example `assets/images/x.png`, or `modules/01-intro/assets/x.png` for a module-local file). Paths inside `module.json` (`lesson_file`, `activities_file`, `assessment_file`) are relative to the module directory.
- Paths use `/` separators and only ASCII letters, digits, `.`, `_`, and `-` (no spaces). This keeps paths portable across Windows, macOS, and Linux.
- Files that differ only by letter case (`Image.png` and `image.png`) are rejected because they collide on Windows and macOS.
- Symbolic links and junctions are rejected anywhere in the course.
- Module-specific data lives in fixed folders: `datasets/<name>.sql` for SQL datasets and `visualizations/<id>.json` for `interactive` data (ADR-0016).
- Proposed limits (`crates/kgpractica-content/src/limits.rs`): JSON 1 MiB, Markdown 512 KiB, image 5 MiB and 4096×4096, animation 5 MiB, video 50 MiB, transcript/captions 512 KiB, dataset 1 MiB, whole course 200 MiB and 10,000 files.
- Reject absolute paths, traversal segments, encoded traversal, and symlink escapes.
- Set configurable limits for file size, image dimensions, and total content size.
- Permit a conservative set of raster image formats. SVG must be sanitized or rasterized before display; never load untrusted SVG with script-capable features.
- External URLs are not fetched automatically. The learner must explicitly open them.
- Video should generally be linked rather than bundled in Git unless the file is small and licensing permits redistribution.

## 11. Localization

The initial contract uses UTF-8 and BCP 47 language tags (for example, `en`, `en-GB`, `ta`). Text is Unicode. Do not concatenate translated sentence fragments in the UI. Future localization should add locale-specific files without changing stable content IDs.

## 12. Content versioning and compatibility

- `content_version` follows semantic versioning.
- `schema_version` identifies the structural contract, not the course release.
- `minimum_app_version` is a semantic version.
- `required_features` lists every activity renderer, visualization, runtime, and media feature needed; there is no implicit baseline (ADR-0002, ADR-0015).
- Breaking content contract changes require a new schema version and migration plan.
- Keep module and activity IDs stable across typo fixes and content edits; create new IDs for semantically new activities.

## 13. Authoring and CI checklist

Run the validator locally or in CI; it applies exactly the checks the app applies:

```sh
kgpractica-validate path/to/course          # human-readable; exit 1 on errors
kgpractica-validate path/to/course --json   # machine-readable diagnostics
```

A ready-made GitHub Actions workflow for course repositories is in
`docs/course-authoring/validate-course.yml` of the app repository. It validates every push and,
for a release tag, also fails when learners couldn't use the release (see
[Publishing course updates](docs/guides/publishing-course-updates.md)).

A course repository should validate:
1. JSON syntax and schema for every document.
2. Unique course, module, activity, and assessment IDs in the correct scope. Activity IDs are unique within their module; two modules may both use `mc-1`, and the app tracks each separately.
3. All referenced files exist.
4. All paths remain inside the repository.
5. All assessment activity references resolve.
6. All activity types/features are declared in the manifest.
7. All asset references resolve and meet size/type constraints.
8. Markdown directives are allowlisted.
9. No secrets or private learner data are committed, and no `submissions/` folder exists.
10. `requirements.txt`, if present, pins and hashes every package (ADR-0023).
11. Licensing/attribution is present for third-party assets.
