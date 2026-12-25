# KGPractica Architecture

**Status:** Initial engineering baseline  
**Product:** KGPractica desktop learning and assessment platform  
**Scope:** Reusable app architecture; course content is maintained separately.

## 1. Goals and non-goals

### Goals

- Desktop application for Windows and Linux (ADR-0028; macOS is not supported).
- Offline-first learning after a course has been downloaded.
- Course-neutral rendering driven by versioned repository content.
- Gamified lessons, practice, coding activities, assessments, progress, and achievements.
- Local persistence with SQLite.
- Optional student-owned GitHub fork and explicit submission.
- Independent application updates and course-content updates.
- No hosted KGPractica backend, database, or mandatory local HTTP server.

### Non-goals for the MVP

- Central trainer dashboard or remote learner control.
- Real-time classroom synchronization.
- Proctoring or tamper-proof assessment.
- Private cloud storage managed by KGPractica.
- Arbitrary third-party executable plugins from course repositories.
- Full native CPython compatibility in the embedded code runner.

## 2. System context

```text
                    GitHub (public content repository)
                                |
                       fetch / clone / pull
                                |
                                v
+----------------------------------------------------------------+
|                        Student desktop                         |
|                                                                |
|  +----------------------+       +---------------------------+  |
|  | React / TypeScript   | <---> | Tauri IPC / Rust services |  |
|  | UI + activity views  |       | content, Git, updater, DB |  |
|  +----------------------+       +-------------+-------------+  |
|                                               |                |
|                   +---------------------------+------------+   |
|                   |              |            |            |   |
|                Content         SQLite       Git worktree  Pyodide|
|                cache           progress     / snapshots   worker |
|                   |              |            |            |   |
+-------------------|--------------|------------|------------|---+
                    |              |            |
                    +--------------+------------+
                                   |
                         manual student submission
                                   |
                                   v
                         Student's public fork
```

GitHub is a transport and collaboration surface, not an application backend. The app must not depend on a KGPractica-operated server.

## 3. Runtime layers

### 3.1 Desktop shell

Tauri 2 owns the native window, application lifecycle, updater integration, secure capability model, and IPC bridge. Do not start an HTTP server for UI-to-backend communication. The React frontend calls narrowly scoped Tauri commands.

### 3.2 Frontend

React + TypeScript provides:
- course dashboard and learning path;
- lesson and approved Markdown rendering;
- activity renderer host;
- progress, achievements, and assessment views;
- settings, repository connection, sync, and update UI.

Frontend modules must not directly manipulate arbitrary filesystem paths, invoke shell commands, or hold GitHub credentials.

### 3.3 Native application services

Rust services expose typed commands for:
- content repository discovery and loading;
- schema validation and compatibility checks;
- safe asset resolution;
- SQLite persistence and migrations;
- Git status, fetch, pull, commit, and push;
- GitHub authorization and repository operations;
- signed application update checks and installation;
- controlled Python runtime lifecycle where native integration is required.

Each service should have a frontend-independent interface and unit tests.

Code layout: the repository is a Cargo workspace. `src-tauri/` is the desktop app. `crates/kgpractica-content/` holds the bundled schemas' loader and all content validation, with no Tauri dependency, so the `kgpractica-validate` CLI can run in course-repository CI.

### 3.4 Persistence

SQLite is the authoritative local record of learner activity. Suggested logical entities:

| Entity | Purpose |
|---|---|
| `installation`, `settings` | Random installation ID (ADR-0009) and app settings |
| `course_installations` | Installed course identity, version, path, source |
| `activities` | Activity identity and version; `retired` after a content update |
| `attempts`, `self_reviews` | Learner responses, score, timestamps; rubric self-reviews (ADR-0005) |
| `attempt_events` | Hash-chained attempt log per course (ADR-0009) |
| `xp_events`, `achievements` | Awarded XP and badges (ADR-0007) |
| `assessment_sessions` | Assessment starts, effective time limit, result (ADR-0008) |
| `attempt_voids`, `assessment_voids`, `xp_freezes` | ADR-0014 consequences, recorded without changing the original rows |
| `sync_operations` | Pending and completed Git operations |
| `integrity_flags` | Confirmed-tampering flags and their affected window (ADR-0014) |
| `sealed_records` | Encrypted trainer integrity records (ADR-0012) |
| `submission_records` | Every confirmed KGPractica submission: snapshot ID, commit SHA, `submissions/` tree ID, log head hash, remote, branch, time (ADR-0009) |
| `schema_migrations` | Database migration tracking |

Record tables are append-only, enforced by SQLite triggers: no row is ever deleted, and attempts, events, XP, submissions, sealed records, and flags are never updated. Completion, mastery, and totals are derived from these records rather than stored. SQLite data must survive application updates; migrations are embedded, checksummed, and forward-only, and the app refuses a database from a newer version.

Code layout: `crates/kgpractica-domain` holds the pure rules (scoring, XP, mastery, achievements, hash chain); `crates/kgpractica-store` holds the database and the progress service that applies them in transactions.

Progress policies:
- XP history is per activity ID across content versions, so a version bump does not award the same activity's XP again.
- Attempts made inside an assessment award no activity XP; the assessment counts towards completion and mastery.
- Attempts voided and XP frozen under ADR-0014 are left out of XP history and totals but kept.

## 4. Repository model

Maintain separate repositories:

1. **`kgpractica-app`** — application source, schemas, tests, release workflows, and engineering docs.
2. **Course repository** (for example, `kgpractica-python`) — manifest, lessons, activities, assessments, and assets.
3. **Student fork** — learner-specific progress exports and optionally learner-authored work.

The application repository does not contain course-specific lesson content.

A course installation records:
- canonical upstream repository URL;
- selected branch or release/tag;
- local checkout/cache path;
- installed commit hash;
- manifest and content versions;
- last successful update time.

Locally each course has two clones (ADR-0011): a pristine, read-only content clone used for learning, and a clone of the student's fork that only ever receives `submissions/` commits on `main`. The app never merges upstream into the fork; the snapshot records the course commit used. Trainers track forks through the upstream repository's fork list and `compare/main...<student>:main`. The app must display the repository, branch, and visibility before pushing. Student forks of public course repositories are public (ADR-0004).

Learner data lives only under the reserved top-level `submissions/` folder (ADR-0003). The app never commits changes to course files, and content updates never touch `submissions/`.

## 5. Content loading pipeline

1. Discover `manifest.json` at the content root.
2. Enforce size and path limits before reading referenced files.
3. Validate the manifest against the app's manifest schema.
4. Check `schema_version`, `minimum_app_version`, and `required_features`.
5. Resolve `course_file` within the content root and validate `course.json`.
6. Resolve module descriptors and validate module metadata.
7. Validate activity and assessment documents against their schemas.
8. Resolve lesson Markdown and assets through a path-safe resolver.
9. Build an immutable in-memory course model for the UI.
10. Display a structured content diagnostic if any required item fails.

Do not partially load malformed required content. Optional assets may fail independently with a visible placeholder.

## 6. Activity renderer architecture

Use a registry keyed by activity type and major renderer version.

```ts
export interface ActivityRendererProps {
  activity: Activity;
  onComplete: (result: ActivityResult) => void;
}

export interface ActivityRendererRegistration {
  type: string;
  version: number;
  component: React.ComponentType<ActivityRendererProps>;
}

class ActivityRegistry {
  private renderers = new Map<string, ActivityRendererRegistration>();

  register(renderer: ActivityRendererRegistration) {
    const key = `${renderer.type}@${renderer.version}`;
    if (this.renderers.has(key)) throw new Error(`Duplicate renderer: ${key}`);
    this.renderers.set(key, renderer);
  }

  resolve(type: string, version: number) {
    return this.renderers.get(`${type}@${version}`);
  }
}
```

The schema validates activity data; the registry resolves the implementation. These are separate responsibilities.

Initial renderer set (feature identifiers per ADR-0002):
- `activity:multiple-choice@1`
- `activity:multi-select@1`
- `activity:fill-blanks@1`
- `activity:matching@1`
- `activity:ordering@1`
- `activity:short-answer@1`
- `activity:code-editor@1`
- `activity:predict-output@1`
- `activity:debugging@1`
- `activity:practical-task@1`
- `activity:sql-query@1`, `activity:regex@1`, `activity:tdd@1` (ADR-0018)

Code activities declare a `language` (`python`, `c`, `sql`) and the matching `runtime:<language>@1` feature (ADR-0015).

An activity document's `type` and `version` map to the feature `activity:<type>@<version>`. Unknown type/version must render a compatibility error with the required feature identifier. Never silently skip it.

### Renderer contract

A renderer receives validated, immutable activity data and emits a normalized attempt result. It must not write directly to SQLite or Git. The application service validates and persists the result, calculates score/XP, and updates progression.

A normalized result should include:
- `activity_id`;
- `activity_version`;
- `status` (`completed`, `needs_review`, or `abandoned`);
- `score` and `max_score` where applicable;
- learner response payload;
- test summary where applicable;
- start and completion timestamps;
- hints used;
- renderer/runtime metadata.

Do not trust a renderer's claimed score. Recompute objective scoring in the application service where feasible. XP, mastery, and hint penalties follow ADR-0007.

`short-answer` and `practical-task` attempts have status `needs_review`. The learner self-reviews against the rubric, which counts as completion for progression; trainer review happens outside the app by reading the learner's fork (ADR-0005).

### 6.1 Implementation (v1)

- **Registry (`src/activities/`):** `defineRenderer({type, version, parse, Component, selfReview?})` pairs a data guard with a presentational component, and `ActivityRegistry` registers them explicitly in `activities/index.ts`. Registering a type and major version twice throws. An unknown type or version, or data that fails the renderer's guard, shows a visible compatibility notice naming `activity:<type>@<version>`.
- **Renderer props:** `{data, idPrefix, disabled, feedback, onChange(response | null)}`. A renderer reports the learner's raw `Response` (or `null` while incomplete) and never calls IPC.
- **`ActivityHost`** owns the attempt:
  - shows the prompt and the hints, with the XP cost stated before a hint is opened;
  - offers "Check answer", then shows the result summary in a live region with focus moved to it;
  - shows explanations, "Try again" and "Next activity";
  - for review activities, runs the rubric self-review step.
- **Commands:**
  - `get_module_activities` returns each activity's learner view and its progress.
  - `submit_attempt` takes the raw response, the hint count and the start time, and returns the outcome, the explanations now visible, and the updated progress.
  - `record_self_review` records the learner's rubric self-review.
  - Rust bounds every argument: response kind and size, text length, hint count, and a start time no later than now plus one minute of skew. It then scores, records the attempt in the hash-chained log, and awards XP (ADR-0007).
- **Learner view:**
  - These are left out: correct options, accepted blank answers, matching pairs, the correct order, expected output, and all explanations.
  - Matching answers and ordering items are shuffled, and ordering items are never shown already in the correct order.
  - After an attempt, the learner sees the explanations of the options they chose. Other explanations appear once the activity is passed.
  - This keeps answers off the screen only: the course files are on the learner's machine.
- **Renderers in v1:**
  - `multiple-choice`, `multi-select`: native radio buttons and checkboxes.
  - `fill-blanks`: the template is shown as plain text with an input per `{{blank}}`.
  - `matching`: a native select of lettered answers for each item.
  - `ordering`: Move up / Move down buttons, each move announced, focus following the moved item; no drag needed.
  - `short-answer`, `practical-task`: a text area with a character count, then the rubric self-review.
  - `predict-output`: the code is shown, never run.
  - Coding, SQL, regex and TDD activities arrive with the runtimes in Phase 6 and show the compatibility notice until then.
- **Practice screen:** one activity at a time, starting at the first activity not yet passed, with a step list showing each status as icon and text. The activity list is fetched once per visit; each result updates progress locally, so items are never reshuffled mid-answer.

### 6.2 Progression and assessments (v1)

- **Progression** (`src-tauri/src/services/progression.rs`, ADR-0007):
  - Computed in Rust only, from persisted progress.
  - Activity progress, XP history and drafts are keyed by course, **module** and activity, because activity ids are unique only within a module.
  - Module complete and mastered follow `mastery::module_complete`/`module_mastered`. A module is unlocked when its prerequisite modules are complete; completed modules can always be revisited. Locked modules can still be previewed, but practice and the assessment wait.
  - `get_course_progress` returns each module's state, XP, all badges (earned with dates, and upcoming with how to earn them), and Home's next step: the lesson of an unstarted module, then its required practice, then its assessment.
  - After every practice attempt, self-review and finished assessment, `after_progress` awards the module-completion XP (once) and newly earned badges. The result's `milestones` show them, for example "Module complete: +9 XP" and "Badge earned: …".
- **Assessments** (`src-tauri/src/services/assessments.rs`, ADR-0008):
  - **Starting:**
    - The intro shows the questions, the pass mark, attempts used and the limit, history, and the effective time limit with the learner's accommodation (Settings → Accessibility: standard, 1.25×, 1.5×, 2×, or no time limit).
    - The multiplier is recorded on the session. A timed start asks for confirmation.
    - Voided attempts (ADR-0014) don't count toward the attempt limit, so they can be retaken.
  - **Questions:** shown one at a time, in an order shuffled by the session's stored seed, so it stays the same when reopened. Hints are removed.
  - **Saving answers:** each saved answer is an attempt in the session (hash-chained, no XP). `save_assessment_answer` returns only "saved", so correctness stays hidden until the end. The latest answer per question counts. Review questions get their rubric self-review straight after saving.
  - **The clock:**
    - The deadline is wall-clock from the start and enforced in Rust: answers more than 5 s late are refused.
    - A session found past its deadline when the assessment is opened is finished as expired with the answers saved so far, so closing the app does not pause the clock. The UI timer finishes on its own at zero.
    - The countdown is announced at 5 minutes and 1 minute.
  - **The result:** each question scores `points × score/max` in hundredths, and unanswered questions score 0. The result lists each question's points and the share of parts correct, without revealing answers. Self-reviewed answers are listed separately.
  - The timer is not tamper-proof (product invariant 7).

## 7. Markdown and visual content

- Use a CommonMark-compatible parser.
- Disable raw HTML.
- Sanitize links and allow only approved URL schemes.
- Resolve local images and diagrams through the safe content asset resolver.
- Support exactly the directive allowlist in ADR-0001: `callout`, `image`, `video-link`, and `interactive`, plus fenced `mermaid` code blocks.
- An `interactive` directive may reference only an app-registered visualization type (`viz:<name>@<major>`); it cannot provide executable code.
- Mermaid is parsed by a bundled renderer with scripting disabled and limits on diagram size and complexity; it requires the `viz:mermaid@1` feature.
- `video-link` opens an `https` URL in the system browser only on explicit learner action; it never embeds or fetches the video, and requires a local transcript.
- Never execute scripts or arbitrary embedded HTML from content.

### 7.1 Implementation (v1)

- **Pipeline (`src/markdown/`):** react-markdown with `skipHtml`, remark-gfm, remark-directive and `remarkKgDirectives`. Allowlisted container directives (ADR-0001, ADR-0017) map to components. Any other container directive renders a visible "can't be shown" block, and its body is dropped. Text and leaf directives turn back into their literal text. Level-2 and level-3 headings get stable ids, and the lesson's table of contents is built from the same parse.
- **Links:**
  - `https:` links ask for confirmation, then Rust re-checks the URL and opens the system browser (`open_external_url`).
  - Links to another module's lesson file navigate in the app, and `#` anchors scroll.
  - Everything else is shown as text and never followed.
- **Assets:** served by the `kgpractica-asset:` URI scheme protocol. On Windows WebView2 this is `http://kgpractica-asset.localhost/<content_id>/<path>`. It is not an HTTP server.
  - Only the main window is answered, and only GET and HEAD.
  - Each request is resolved with `path_safe` inside the active course root. `%` and `\` are refused.
  - Files are allowlisted by extension and checked by magic bytes and size limits.
  - SVG is rasterized to PNG with resvg; external references and scripts are never loaded.
  - Video supports single byte ranges.
  - Every response carries `nosniff` and a `default-src 'none'; sandbox` CSP. CORS is allowed for the app origin only, which caption tracks and animation fetches need.
- **Lessons and the course outline** come from the validated `CourseModel`, cached per course. The model is re-validated the first time it is loaded each session, and content that no longer validates fails with `content_invalid`.
- **Mermaid:** loaded on demand with `securityLevel: "strict"` and no HTML labels. The SVG output is sanitized with DOMPurify, and the exact 10,000-character and 200-node limits are enforced (ADR-0013). Failures show a visible notice; the author's following paragraph remains the description.
- **Media (ADR-0017):**
  - `video`: native `<video>` with a required captions `<track>`, `preload="metadata"`, never autoplays.
  - `video-embed`: nothing is requested until the learner confirms a dialog naming the provider. Rust then builds the privacy-mode embed URL and opens a separate `video` window that has no capabilities and may only navigate to the provider's hosts. Offline, the button is replaced by a notice and the transcript opens inline.
  - `animation`: the dotLottie WebAssembly player is bundled locally with no CDN fallback. It shows the first frame and a play button; under reduced motion it offers a frame slider instead.
- **Visualizations (ADR-0016, DESIGN §11), `src/viz/`:**
  - **Step viewer (`Stepper`).** Every visualization uses it. It opens paused at step 1 and offers First, Back, Next and Last, arrow keys, Home and End, a slider, and Play with three speeds. Each step's caption is announced politely. The step buttons use `aria-disabled` so keyboard focus is never lost at either end, and there are no transitions under reduced motion.
  - **`viz:python-trace@1`.** Nothing runs until the learner clicks Visualize, in a ```` ```python trace ```` block, an `interactive` block, or the coder's Visualize tab.
    - A `sys.settrace` tracer in the Pyodide worker (`src/runtime/python/tracer.ts`) records only the learner's code: line, event, frames with variables, reachable objects with stable ids, and output so far. The format is in `schemas/execution-trace.schema.json`.
    - Limits are 1,000 steps, 200 objects, 50 items per container and 200 characters per string, each flagged and explained when hit. The trace comes back as one structured message, not through the 2 MiB output, under the normal time limit.
    - The view shows the code with the next line (→) and the line that just ran (✓), both also in text. Beside it: frames (functions and classes in the global frame collapsed), objects, and output.
    - Changed variables and objects are outlined and marked in text. References are links to their object, with arrows drawn over them as decoration only.
    - Captions describe what the previous line did, for example "Line 3 ran: `total` becomes 15."
  - **`viz:sql-steps@1`** (`src/runtime/sql/clauses.ts`, `steps.ts`):
    - A small tokenizer splits one statement into its top-level clauses. It skips strings, quoted names, comments and parentheses.
    - For a `SELECT`, the SQL worker runs one derived query per stage on a fresh copy of the dataset:
      - FROM/JOIN rows;
      - WHERE, with each row kept or removed;
      - GROUP BY, numbering groups with `DENSE_RANK`;
      - HAVING, with each group kept or removed;
      - the SELECT list, then ORDER BY, then LIMIT.
    - For `INSERT`/`UPDATE`/`DELETE`, the table before and after, with rows matched by rowid and marked added, changed or removed.
    - CTEs, set operations, window functions, and stages that can't be derived fall back to the result plus `EXPLAIN QUERY PLAN`, with a note saying why. Several statements are refused with "Visualize one statement at a time."
    - The real query runs first, so errors read as the learner wrote them. Tables show at most 200 rows, with the full count, and every row's status is written in words.
    - Entry points: ```` ```sql trace dataset="…" ```` blocks, `interactive` sql-steps, the coder's Visualize tab for SQL, and "See the query step by step" in `sql-query` activities.
  - **`viz:dsa@1`** (`src/viz/dsa/`):
    - Arrays, stacks and queues are cells with indexes and named pointers. Linked lists are followed from the head, with cycles and unlinked nodes stated. Hash maps are tables.
    - Binary trees and graphs are SVG drawings, each with a text outline or adjacency list. Highlights mark changed elements in text as well.
    - Authored steps come from `interactive` dsa blocks with the author's captions.
    - A Python trace can show its lists, dicts, `next`-linked objects and `left`/`right` trees as structures, through the "Show … as data structures" checkbox.
  - **`viz:regex@1`** (`src/viz/regex/`, `src/runtime/regex/matches.ts`):
    - Patterns are parsed with `regexp-tree`. Python syntax is converted for drawing only: named groups, `\A`/`\Z`, verbose spacing and comments, leading inline flags.
    - The parse becomes a railroad diagram drawn as React SVG elements, never `innerHTML`, so pattern text can't become markup. A plain-English reading sits underneath as its text equivalent.
    - Patterns that can't be parsed, or that exceed 200 nodes, show a notice; matching still works.
    - Matches come from the real engine: Python `re.finditer` in the Python worker, with code-point offsets converted to UTF-16, or JavaScript `matchAll` with indices in the regex worker. Each sample stops at 100 matches, and runs stop after 3 s.
    - Each sample highlights its matches with `<mark>`, labelled for screen readers. Every match is listed with its groups, by name where available.
    - Entry points: `interactive` regex blocks, and a live "Diagram of your pattern" in regex activities.
  - **`viz:scene@1`** (`src/viz/scene/`, ADR-0029):
    - Authored components (built-in icons only), connections and scenarios, drawn as React SVG. `stateAt` folds the carried-forward component state and figures for a step.
    - The frame is fitted to everything a scenario shows (minimum width 900 units). Cards carry an icon badge coloured by kind, a status pill, a note bubble and chips.
    - Labelled messages travel along curved connections with `requestAnimationFrame` and a glowing trail, only when the learner steps forward by one and motion is not reduced; a timer delivers them if frames are paused. At rest, messages are tags mid-connection. Changed cards pulse once, arrivals ripple, errors shake once, new items pop in, uninvolved parts dim, and figures count to their new value with a change badge.
    - Cards with a `detail` are buttons (Enter or Space) that show it below the drawing. "Read this step as text" lists messages, component states and figures.
    - Rust checks the schema plus unique IDs and every reference to a component or connection.
  - **"Try it" panels** (`src/viz/panels/`, ADR-0040): `explore`, `lab`, `compare`, `sort`, `points`, `walkthrough`, `check`.
    - `Panel` is the shared frame with Reset. Nothing is saved or sent. Charts are React SVG (`ChartFrame`).
    - `lab` formulas are parsed by `formula.ts` in the app and `formula.rs` in the content checker; both follow `test-fixtures/formula-vectors.json`, and neither uses `eval`.
    - Dragging uses pointer events (the desktop shell takes native drag and drop); every drag also works with buttons or arrow keys.
    - Rust (`panels.rs`) checks references, ranges, line numbers, formulas and pictures.
  - **`viz:picture@1`** (`src/viz/picture/`, ADR-0055):
    - `model.ts` reads the data and turns slider values into a list of marks, without drawing. `draw.ts` puts the marks on a canvas. `Picture.tsx` holds the guess, sliders, dragging, Play and Reset.
    - The canvas is redrawn only while something changes. Shown values glide to the sliders; results use the sliders' real values. `pulse` runs once after a change. With reduced motion, everything jumps and Play becomes steps.
    - Colours are a fixed list, the same in both themes. The canvas has the author's text description, and every drag also works with a slider.
    - `objects.ts` and `engineering.ts` hold the ready-made objects and backdrops (ADR-0056). `snapshot.ts` draws one sheet of a picture for the course's AI; `course_ai/pictures.rs` saves it under `authoring/pictures/`.
    - `picture.rs` checks references, formulas and limits for everyone, and tries the sliders for the author.
  - **Registry.** `interactive` blocks resolve through `VIZ_REGISTRY` (python-trace, sql-steps, dsa, regex, scene, picture, and the panels); `viz:mermaid@1` is rendered by the Markdown pipeline. A test requires the frontend's features to equal Rust's accepted `viz:` features exactly.

## 8. Code execution

Multi-language runtimes, the shared test harness, interactive input, and on-demand runtime packs are defined in ADR-0015; visualizations in ADR-0016. Python details:

For the MVP, bundle a pinned Pyodide distribution and execute learner code in a worker-like isolated execution context. The UI should show that this is a browser/WebAssembly Python environment, not a full native Python installation.

Controls:
- execution time limit: 30 s wall-clock per run; the worker is terminated and recreated on timeout (ADR-0013);
- output size limit: 2 MiB (ADR-0013);
- memory limit where supported;
- no network access by default;
- no access to the host filesystem;
- resettable runtime state;
- deterministic test harness where possible.

Document package and native-extension limitations. A later native execution mode would require a separate security review and sandbox design; it must not be silently substituted.

### 8.1 Implementation (v1, Python and SQL)

- **Bundled runtimes:**
  - `scripts/copy-runtimes.mjs` copies Pyodide and the sql.js WebAssembly file from `node_modules` into `public/runtimes/` before every dev run and build.
  - Each file is checked against the SHA-256 and package version pinned in `runtimes.lock.json`. A mismatch stops the build until someone reviews the change and re-pins with `npm run runtimes -- --update`.
- **Workers** (`src/runtime/{python,sql}/worker.ts`):
  - Each runtime has its own module worker, started from a `blob:` URL that imports the real script (`src/runtime/runtimes.ts`). A blob worker inherits the window's Content-Security-Policy, so it can fetch only same-origin files and load only same-origin scripts. Pyodide's few `eval` paths (C-extension loading, `emscripten_run_script`) are therefore blocked.
  - Once the engine has loaded, `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `WebTransport`, `importScripts`, `indexedDB`, `caches`, `Worker`, `SharedWorker` and `BroadcastChannel` are replaced with stubs that throw, on the worker's scope and its prototypes. This is defense in depth: the inherited Content-Security-Policy is what keeps programs off the network.
  - Python also loses the modules `js`, `pyodide_js`, `pyodide.http` and `micropip`, and `loadPackage` is disabled: courses use the standard library only.
  - Workers have no IPC.
- **Supervisor** (`src/runtime/client.ts`):
  - Runs one job at a time.
  - Enforces the 30 s wall clock (a test's `timeout_ms` can only shorten it) and the 2 MiB output limit. On a breach it terminates the worker; the run settles with the output so far, and the next job starts a fresh worker.
  - Engine start-up is bounded at 60 s. "Stop" and "Reset runtime" terminate the worker.
- **Engines:**
  - `python/engine.ts`: every run gets a new namespace (`__name__ == "__main__"`), its own working directory with the test's files, and stdin from the request, with end-of-file after it. `sys.exit` codes are kept, and uncaught exceptions print a traceback without the harness frame (exit code 1). A test's `check` runs afterwards in the same namespace.
  - `sql/engine.ts`: every run uses a fresh in-memory database seeded from the dataset, with the output format in CONTENT_SPECIFICATION §7.
  - Both engines are tested against the real Pyodide and sql.js in Node.
- **Harness** (`src/runtime/harness.ts`, `compare.ts`):
  - Tests run one after another, with input from the test, never interactively.
  - Pass/fail is decided locally with the same rules and comparison modes as Rust, tested against `test-fixtures/compare-vectors.json`, for instant feedback.
  - On submission, the raw outputs (each capped at 512 KiB and marked if cut) go to `submit_attempt`, and Rust re-scores them. Only `check` outcomes are taken as reported (product invariant 7).
- **Coder workspace** (`src/activities/coder/`):
  - CodeMirror 6, which doesn't capture Tab, so keyboard users can leave it; Escape leaves too, Ctrl+] indents, Ctrl+Enter runs and Ctrl+Shift+Enter runs the tests.
  - Run, with optional input, shows the output and a plain-language explanation of the error with "Go to line".
  - Run tests uses the visible tests only. Submit for checking runs every test.
  - The Tests panel opens the first failure with expected and actual output; a hidden test appears once it fails. Reset code asks for confirmation.
  - Drafts are saved to SQLite (migration 0002, `drafts`: updated, never deleted) about a second after typing stops.
  - `sql-query` shows the result table and submits the last result set. Errors and results over 10,000 rows aren't submitted.
- **Settings → Code runtimes** runs a tiny program in each runtime, to confirm code runs on this machine.
- **Interactive input:**
  - The window is cross-origin isolated: `security.headers` in `tauri.conf.json` and `server.headers` in Vite set COOP `same-origin` and COEP `require-corp`. Course assets keep loading because the asset protocol sends CORP and CORS for the app origin.
  - A `SharedArrayBuffer` (`src/runtime/stdin.ts`) carries one line or end-of-file at a time. Python's `input()` posts `stdin-request` and blocks in `Atomics.wait`.
  - The supervisor pauses the time limit while the program waits, so the learner's typing time doesn't count.
  - The console shows the full transcript, including echoed input, with an input field that takes focus, Send (Enter), and End input (end-of-file).
  - Without isolation (`crossOriginIsolated` false), Run falls back to the input box. Test runs are never interactive.
- **Regex** (`src/runtime/regex/`, ADR-0018):
  - A string matches only if the pattern matches all of it (Python `re.fullmatch` semantics) in both flavors. Groups are compared on that full match.
  - Python patterns run with `re` in the Python worker. JavaScript patterns run in a small regex worker as a sticky `(?:pattern)(?![\s\S])`, which backtracks like `fullmatch` and stays whole-string under the `m` flag.
  - A check is stopped after 3 s, so a catastrophically backtracking pattern never freezes the app.
  - Rust takes the per-case outcomes as reported.
- **TDD** (`src/runtime/tdd.ts`, ADR-0018):
  - The implementation is loaded as the module `solution`, and its names are also visible to the tests. Only `unittest.TestCase` classes defined by the test code are run.
  - **Red:** the learner's tests run at least one test and pass on the reference solution, and every mutant makes at least one fail.
  - **Green:** the implementation passes the learner's tests and the author's hidden tests. A hidden-test file with no tests counts as passing.
  - **Refactor:** after a Green pass, the implementation was changed and still passes.
  - Submit re-runs Red and Green on the current code.
  - The reference solution, mutant code and hidden tests are left out of the activity view and fetched with `get_tdd_harness` only when a check runs. They still reach the learner's machine and are not secret.
- **C** (`src/runtime/c/`, `src-tauri/src/services/runtime_packs.rs`, ADR-0015 amendment):
  - Clang in WebAssembly compiles C17 with `-O1 -Wall`. The program runs under `@bjorn3/browser_wasi_shim` with in-memory files only, arguments, and standard input that is either given or interactive.
  - Compiler errors are explained with their line. A crash ends the run with exit code 134. Compiled programs are cached per source, so a test run compiles once.
  - The compiler's data comes from the signed runtime pack. A C activity first shows "Get the C runtime"; the app reads the signed index for the size, asks before downloading, shows progress, and then opens the workspace.
  - The asset protocol serves installed pack files at `/_runtime/<pack>/<file>`. Only listed files are served, with CORS for the app origin and CORP.
  - Settings → Code runtimes shows the pack's status and, once it's installed, a "Check C" button.

## 9. GitHub integration and synchronization

### Git executable

Git operations use the learner's installed `git` (ADR-0006). The Rust service spawns it directly (no shell) with a fixed subcommand allowlist, prompts and hooks disabled, timeouts, output limits, and `https://github.com/` remotes only. Tokens are passed through an app-owned short-lived credential mechanism, never in arguments, URLs, `.git/config`, or logs. A supported Git version (proposed minimum: 2.34) is required at setup.

### Authentication

Use an OAuth flow suitable for installed desktop apps (for example, GitHub Device Flow where supported). Do not ship a client secret. Request the narrowest practical permissions (`public_repo`, confirmed in ADR-0013, needed to fork and push to public repositories). Keep tokens in the OS credential store, not in repository files or SQLite exports.

### First-time setup

Required in this order (ADR-0019, ADR-0021); the course opens only after step 4.

0. App detects Git and checks its version; setup does not continue until a supported Git is installed.
0b. User enters name and register number (`set_student_profile`), checked against the build's register-number format and stored append-only (migration 0005).
1. User authorizes GitHub (device flow). Without a client id in the build, setup stops here.
2. User selects a course repository and version; the app shows where the public fork will be created.
3. App downloads/clones the public course and records the local installation.
4. App finds or creates the student-owned fork, named `<register number>_<project code>`, renames an older fork to that name, and clones it (`link_fork`). If this fails, the course stays installed and the app offers Try again; on later starts a course without a fork opens on "Finish setting up".
5. App configures `origin` and `upstream`.

### Implementation (v1): sign-in and fork

- **Device flow** (`src-tauri/src/services/github.rs`):
  - Uses the OAuth App's public client id, a build setting (`KGPRACTICA_GITHUB_CLIENT_ID`). There is no client secret. Without the setting, the app says sign-in is not set up, and setup cannot finish (ADR-0019). Registration: [docs/guides/github-oauth-app.md](docs/guides/github-oauth-app.md).
  - The learner gets a code; Copy and "Open GitHub" help them enter it. The app checks at GitHub's interval, slowing down when asked. Expired and denied sign-ins are explained.
  - GitHub's verification page must be on `https://github.com/`.
  - Scope is `public_repo`. Teach also asks for `read:org`, and later sign-ins on that computer keep asking for it until Disconnect.
- **Token:**
  - Stored with `keyring` in Windows Credential Manager, macOS Keychain or Secret Service. Without a store it is kept in memory for the session, and the UI says so.
  - It never leaves Rust: commands return only the account (login and id, kept in settings). It is never written to SQLite, logs or any repository.
  - Disconnect forgets it on this computer and explains how to revoke access on github.com.
  - GitHub may issue tokens that expire after eight hours. The refresh token is saved with the access token in the same credential-store entry, and both are renewed before a request when fewer than ten minutes are left. Being offline never forgets a sign-in; only GitHub refusing the renewal does.
  - A token GitHub rejects (401) is forgotten when linking a course; Teach offers to sign in again in place.
- **Requests** go over HTTPS to `github.com` and `api.github.com` only, without following redirects, with a 1 MiB response cap and a generic user agent.
- **Model solutions** (`services/solutions.rs`, `screens/teach/solutions.ts`, ADR-0051): `draft_solutions` reads a draft's tasks and their solutions, the webview runs them in workers of its own, and `judge_solutions` scores the results like a student's answers.
- **Verified courses** (`services/catalogue.rs`, ADR-0038): `check_course_source` and `get_course_verification` compare a commit with `SOI-AD/course-catalogue`. The last answer is kept in `settings` under `catalogue:<repository>`.
- **Fork** (`services/fork.rs`, ADR-0004, ADR-0011):
  - Before creating anything, setup (and Profile & GitHub) shows the destination `github.com/<login>/<repo>`, branch `main`, **public** visibility, and that only `submissions/` is ever written.
  - The app reuses `<login>/<repo>` if it is a fork of the course. It refuses a same-named repository that isn't, explaining what to do. Otherwise it creates the fork with `default_branch_only` and waits until GitHub reports it.
  - It clones the default branch with full history into `courses/<id>/fork` through the allowlisted runner's `clone_branch`.
  - An existing clone is never replaced, because it may hold unpushed submission commits.
  - The link is recorded in `forks` (migration 0003; updated, never deleted).

### Implementation (v1): submitting

- **Snapshot** (`services/snapshot.rs`):
  - Built only from SQLite: `snapshot.json` (`schemas/snapshot.schema.json`), `attempts.jsonl` (every chain event, `schemas/attempt-event.schema.json`), and `work/<module>/<activity>.<ext>` holding the saved code of code activities.
  - Summary scores are display values only.
  - It contains no tokens, local paths or logs; a test checks for paths.
  - Profile & GitHub lists the exact files and sizes, the destination, the branch and public visibility before anything is sent.
  - **Settings → Profile & GitHub** offers manual submission for the active course. Automatic submissions after passing levels and finishing checkpoints use the same command (ADR-0027).
- **Git** (`kgpractica-git/src/repo.rs`):
  - The allowlist gains `fetch`, `checkout`, `add`, `commit`, `push`, `merge-base`, `log` and `show`.
  - Revisions are only commit ids, `HEAD`, or `refs/remotes/origin/<branch>`, all built by the app; `add` and `log` take only `submissions`.
  - The token reaches Git as an `http.extraheader` set through the environment of that one process. It never appears in arguments, URLs, `.git/config` or logs, and its `Debug` output is redacted.
  - Commits use `<login> <id+login@users.noreply.github.com>`. Pushes are never forced; a moved fork gives `Rejected`, and the app checks again and builds on top (up to three rounds).
- **Check before each submission** (`services/submission.rs`, ADR-0009 §4): fetch, then compare with the latest `submission_records` row.
  - The `submissions/` tree differs: external modification, listing the commits that touched `submissions/`.
  - The recorded commit is no longer in history: history rewritten.
  - The fork holds a well-formed snapshot from another `installation_id`: installation changed.
  - Edits outside `submissions/`, such as GitHub "Sync fork", are clean.
- **Mismatch flow:**
  - Append the event to the attempt log, once per fork state.
  - Rebuild `submissions/` on top of the remote head with `restore_of` and a `KGPractica-Restore` trailer.
  - Push normally. Foreign commits stay in history, and progress is unchanged.
  - The learner sees a plain, non-blaming note.
- **Recording and retry:**
  - Each submission is a `sync_operations` row: queued, then committed locally (with the would-be record), then pushed.
  - A confirmed push inserts `submission_records`.
  - If the app stops after GitHub accepted a push but before recording it, the next check finds that commit in the fork's history and records it, instead of treating it as a foreign change.
  - When offline (network error or timeout), the row is marked failed and the outcome is `pending`. Nothing is lost, and the screen shows the failure until the learner submits again.

### Implementation (v1): consequences and sealed records

- **Triggers** (`services/integrity.rs`, ADR-0014). Only these four create a flag. `apply_flag` in the store refuses any other kind.
  - External modification or rewritten history: from the pre-submission check.
  - `local_db_modified`:
    - an attempt-log hash chain that fails, flagged once per break;
    - this installation's snapshot in the fork being ahead of the local log, meaning the database was restored from an older copy;
    - flags present in the fork but missing locally, which are re-imported, and the restore is flagged.
  - `local_content_modified`: `git status`, or a moved `HEAD`, in the pristine content clone.
- **When checks run:** the local checks run when the app opens a course (`check_integrity`) and before every submission.
- **Content restore:** the content clone is put back offline from its own objects (`checkout --force` of the installed commit, then untracked files are removed), and the cached model is dropped.
- **Consequences:** applied in one transaction, and only add rows.
  - Window: from the last clean point (the latest confirmed submission, else installation) to detection.
  - Assessment sessions started or finished in the window go into `assessment_voids`, and their attempts into `attempt_voids`.
  - XP awarded in the window goes into `xp_freezes`.
  - Flag ids are deterministic per observation, so a detection is never applied twice.
- **What the learner sees:**
  - Home and Profile & GitHub show a permanent, factual banner.
  - XP shows frozen amounts struck through.
  - `snapshot.json` carries `integrity_flags[]`.
- **Sealed records** (ADR-0012):
  - Each observation is encrypted with age to the manifest's `trainer_recipients` when it is detected:
    - ADR-0009 events;
    - applied consequences;
    - a clock set back more than 5 minutes;
    - accommodation changes.
  - Only ciphertext is stored (`sealed_records`) and written to `submissions/integrity/<seq>.age`.
  - `snapshot.json` records `sealed_count` and `sealed_head_sha256`.
  - Without recipients, sealing is off.
- **Guides:** for learners and for trainers, in `docs/guides/`.

### Manual submission

1. Fetch the fork and run the integrity check against the latest `submission_records` row (ADR-0009): compare the `submissions/` tree ID and confirm the recorded commit is still in the remote history.
2. If the check finds changes not made by KGPractica, tell the learner, regenerate `submissions/` from SQLite on top of the remote head, and append an `external_modification_detected` or `history_rewritten` event. Never delete the repository, force-push, or rewrite history; foreign commits stay as evidence. Apply the ADR-0014 consequences (void affected assessments, freeze affected XP, integrity flag); nothing outside the affected window changes.
3. Show a preview of files and metadata to be committed.
4. Exclude secrets, caches, executable outputs, and unnecessary personal data.
5. Commit a versioned snapshot under `submissions/` — `snapshot.json`, the append-only hash-chained `attempts.jsonl`, and learner work files (ADR-0003) — with `KGPractica-Snapshot` and `KGPractica-Log-Head` trailers.
6. Push to the student's fork (never force). If the remote moved during submission, repeat from step 1; preserve local state on any conflict.
7. After a confirmed push, record the commit in `submission_records` and report the exact commit and repository URL.

### Submission integrity

Submissions are **tamper-evident, not tamper-proof** (ADR-0009). Students own their fork and their local data. KGPractica:
- submits evidence (responses, code, attempt log) rather than trusted scores; anyone checking re-scores from responses;
- detects edits to `submissions/` made outside the app and restores the folder without destroying history;
- treats changes outside `submissions/` (e.g. GitHub "Sync fork") as normal, and a snapshot from another installation as `installation_changed`, not tampering;
- applies fixed consequences only to confirmed tampering (ADR-0014): affected assessments are voided and must be retaken, affected XP is frozen, and a permanent integrity flag is shown and published. No data is ever deleted;
- seals detailed integrity observations for the trainer with the course's public key (ADR-0012), readable by a separate future trainer app.

It cannot detect tampering that happens before the app first observes it, or a determined student who forges trailers and the hash chain. Trainer-side verification is a separate future application (ADR-0012).

### Content updates

Content update and learner progress are separate data domains. Update course files without overwriting learner-generated submission files; refuse any update that would touch `submissions/`. Prefer immutable course releases/tags for reproducibility. For branch-based updates, preserve the prior commit and show a diff/summary.

The MVP should require an explicit update action, check for a clean/safe worktree, and refuse destructive overwrite. Keep a local backup before applying updates.

**Implementation (Phase 9).** Settings → *Course content*. Every step is the learner's action:

1. **Check** (`check_content_update`, network): `git ls-remote` on the course address. A course installed from a release tag lists newer tags (version order); a course installed from a branch reports whether the branch head moved.
2. **Review** (`prepare_content_update`): a fresh shallow clone into staging, the full install validation (schemas, features, app version, `submissions/` refused), a check that the `content_id` is the same course, then a comparison in Rust with the installed model: modules added and removed, lessons changed, activities added, changed, and retired (removed, or given a new version), and newly required features. Content this app can't use is refused with the validator's report; nothing changes.
3. **Apply** (`apply_content_update`) or **Not now** (`cancel_content_update`, which deletes the download). Applying is refused while an assessment is open. The clone moves to `courses/<id>/content-<commit12>`, then one SQLite transaction (migration 0004) points `course_installations` at it, keeps the old version in `previous_*` columns, marks the activities not in the new content `retired` and the rest active, and appends a `content_updates` row (append-only). Older content folders beyond the current and previous version are removed; content can always be downloaded again.
4. **Go back** (`rollback_content_update`): the previous version, if it still validates with this app, becomes current the same way, and the newer one becomes the previous version.

Learner data is never touched: attempts, XP, drafts, sessions, and submissions stay. Progress for an activity counts attempts on all its versions, so a new version neither takes away a pass nor earns XP twice; the activity shows a note that earlier attempts are kept. Because the switch updates `commit_sha` and the content directory together, the ADR-0014 local-content check keeps comparing the right clone.

### Offline behavior

- Lessons and installed assets remain available offline.
- Local progress writes do not require network.
- GitHub operations queue or remain pending until connectivity returns.
- A failed push must never discard learner work.

## 10. Application update strategy

Application updates and course updates are independent.

- Publish signed installers and updater metadata as GitHub Releases.
- Use Tauri updater signature verification.
- Keep private signing keys outside source control and protected build infrastructure.
- Preserve SQLite database, course checkouts, and student workspaces during installation.
- Provide platform-specific packaging: Windows installer (NSIS and MSI) and Linux AppImage/deb (ADR-0028).
- Test upgrade from the previous supported release on Windows and Linux.
- Content may declare `minimum_app_version` and `required_features`; prompt for an app update if necessary.

GitHub Releases are subject to GitHub policies and limits. Do not treat them as guaranteed unlimited hosting.

**Implementation (Phase 10).**

- **Plugin:** `tauri-plugin-updater`, driven only from Rust (`commands/app_update.rs`); the webview has no updater permission. The endpoint and public key are build settings (`KGPRACTICA_UPDATER_ENDPOINT`, an allowlisted `https` GitHub address, and `KGPRACTICA_UPDATER_PUBLIC_KEY`). `tauri.conf.json` keeps an empty placeholder key and sets `requireSignedVersion: true`, so an endpoint cannot pair a higher version number with an older signed build.
- **Flow:**
  - **Check** (`check_app_update`): manual from Settings → App updates, or once at startup if the learner turned that on. It is off by default and never installs by itself.
  - **Notes:** release notes are shown as plain text.
  - **Install** (`install_app_update`, after the learner chooses): refused while any assessment is open. It downloads with progress and verifies the minisign signature before installing; the Windows installer runs in passive mode. Then the app restarts.
  - **Status:** the last check and the available version are stored in SQLite settings, shown on Home and in diagnostics.
- **What it doesn't touch:** progress, courses, and the data folder are outside the installation directory.
- **Signing keys:** the private signing key exists only in the protected release environment (see `docs/guides/releasing.md`).
- **Deviation:** there is a single stable channel; no beta channel yet.

## 11. Versioning and compatibility

- App uses semantic versioning.
- Content uses a separate `content_version`.
- Schema version changes only when the contract changes incompatibly or requires an explicit migration.
- Renderer versions are independently versioned.
- A content pack declares every required feature, such as `activity:code-editor@1` or `viz:mermaid@1`; there is no implicit baseline (ADR-0002).
- The app maintains a capability registry and reports all missing features before the learner starts.

## 12. Observability and diagnostics

Provide a local diagnostics screen with:
- app version and platform;
- course ID/version/commit;
- schema validation summary;
- renderer capabilities;
- Git status and last sync;
- last recorded submission commit and integrity-check result;
- updater status;
- recent non-sensitive errors.

Logs must redact credentials, avoid dumping learner code by default, and be exportable only after user confirmation.

**Implementation (Phase 10).**

- **Log:** `src-tauri/src/logging.rs` writes one JSON object per line to `kgpractica.log` in the platform log folder, moving it to `kgpractica.1.log` at 1 MiB. Every message is redacted before it is kept: GitHub tokens, authorization headers, bearer tokens, age secret keys, email addresses, the app-data folder (`<app-data>`) and the home folder (`~`). Messages are capped at 600 characters. Learner answers and code are never logged. Errors are recorded where they are created (`AppError::new`), except the learner's own input mistakes (`invalid_argument`, `not_found`, `already_installed`); a few info lines mark installs, content switches, and submissions. Integrity flags are logged by kind only. The last 50 warnings and errors stay in memory for diagnostics.
- **Diagnostics** (Settings → Help and diagnostics, `get_diagnostics`) covers:
  - the app version and platform, and the database state and schema version;
  - per course: id, version, ref and commit, a fresh validation count, retired activities, attempt-log check, fork linked, last submission and sync state, and integrity flag kinds;
  - the supported features, Git status, whether GitHub is configured and connected (not the account), and recent problems.

  The learner sees the whole redacted report before it is copied or saved (`save_diagnostics`, to Downloads under a new name). The app update status (configured, automatic check, last check, available version) is included.
- **Settings** also has:
  - Display: text size 100–200 % on the root font size, reduce motion, and high contrast. These are stored in SQLite, applied at startup, and fall back to the system preference when off.
  - Your data: the data folder, a backup made with SQLite `VACUUM INTO` and saved to Downloads, never overwriting a file (credentials are not in the database).
  - The Git version.

## 13. Key architecture decisions

| Decision | Initial choice | Rationale |
|---|---|---|
| Desktop framework | Tauri 2 | Native shell and IPC without mandatory local server |
| UI | React + TypeScript | Component ecosystem and typed renderer host |
| Native services | Rust | Filesystem, Git, updater, and database boundaries |
| Progress store | SQLite | Reliable offline transactional persistence |
| Content format | JSON + Markdown + assets | Reviewable, diffable, schema-validated |
| Python runtime | Bundled Pyodide | Avoid requiring a separate Python install for MVP |
| Content extensibility | Registered renderers | New app releases add capabilities safely |
| Distribution | GitHub Releases | No separate hosting required for initial public distribution |
| Git engine | System Git CLI, required at setup | Smaller app, no bundled Git to patch (ADR-0006) |
| Learner data location | Reserved `submissions/` folder in the fork | No path conflicts with course updates (ADR-0003) |
| Submission integrity | Tamper-evident: evidence + hash chain + recorded commits, restore without deletion | Detects edits without a backend or destructive punishment (ADR-0009) |
| Local repository layout | Pristine content clone + fork clone with `submissions/`-only commits | Conflict-free updates; clean forks for trainer tracking (ADR-0011) |
| Trainer integrity records | age-encrypted to course `trainer_recipients` | Confidential from students without a backend (ADR-0012) |
| Tampering consequences | Void + retake + frozen XP + permanent flag; no deletion | Enforced consequence that keeps evidence (ADR-0014) |

Revisit decisions through ADRs in `docs/adr/` rather than ad hoc implementation changes.
