# KGPractica Engineering Instructions

These instructions apply to the entire `kgpractica-app` repository unless a more specific `AGENTS.md` overrides them.

## Product invariants

1. KGPractica is an offline-first desktop application for Windows and Linux (ADR-0028; macOS is not supported) for trainer-led, self-paced learning and assessment.
2. The application must not require a hosted KGPractica backend, hosted database, or always-running local HTTP server.
3. Course content is data. Do not hardcode Python-course lessons, module names, examples, or assessment questions in application UI code.
4. The app must remain useful offline after course content has been downloaded. Network access is limited to explicitly user-authorized GitHub operations, software updates, course Python packages the learner downloads during setup or on request (ADR-0023), the verified course catalogue (ADR-0038), GitHub's time for courses with a schedule (ADR-0061), requests a teacher sends to their chosen AI provider while creating a course (ADR-0037), and optional external resources.
5. SQLite is the local source of truth for active progress. Git repositories contain portable content and student-export snapshots; Git is not the transactional database.
6. Student progression is independent. Do not introduce trainer remote-control or centralized cohort-management assumptions without a separately approved product decision. Trainers and organization owners may see each student of their own courses read-only (ADR-0033), and share that view with co-trainers by GitHub username (ADR-0034).
7. Never claim that offline assessments or Git commits are tamper-proof. Students control their machines and local data.

## Architecture and technology

- Desktop shell: Tauri 2.
- UI: React, TypeScript, Vite.
- Native services: Rust commands exposed through Tauri IPC.
- Persistence: SQLite with explicit migrations.
- Content contracts: JSON Schema Draft 2020-12.
- Content rendering: Markdown with raw HTML disabled and a controlled directive allowlist.
- Code execution: WebAssembly runtimes in sandboxed workers only (ADR-0015). Python (Pyodide) and SQL (sql.js) are bundled; C (Clang in WebAssembly) is a signed, on-demand runtime pack; Java is deferred. Never run course or learner code with native compilers or interpreters.
- Visualizations: live Python and SQL tracing, authored data-structure steps, regex diagrams (ADR-0016), animated concept scenes (ADR-0029), hands-on "Try it" panels described as data (ADR-0040), living pictures drawn from data (ADR-0055) with ready-made objects (ADR-0056). Media: local video, click-to-load online video in a separate window, Lottie animations (ADR-0017).
- Git operations: the learner's installed Git CLI, required at setup, spawned without a shell with a fixed subcommand allowlist and hooks/prompts disabled (ADR-0006).
- GitHub: student-authorized OAuth flow; never embed a developer token or client secret in the distributed app.
- AI course creation: teachers only, with their own provider key or the provider's own signed-in program (ADR-0037).
- Updates: signed platform artifacts and signed updater metadata.

Technology choices may be changed only through a documented architecture decision record (ADR) in `docs/adr/`.

## Security rules

- Treat every repository, Markdown file, JSON file, image, SVG, archive, and code sample fetched from GitHub as untrusted input.
- Never execute JavaScript, HTML, shell commands, native binaries, or arbitrary plugins supplied by a course repository.
- Do not render raw HTML from Markdown. Sanitize any supported rich content and use a strict directive registry.
- Validate paths after normalization. Reject absolute paths, traversal (`..`), symlink escapes, and references outside the content root.
- Enforce file-size, image-dimension, archive-expansion, and activity-count limits.
- Do not store OAuth tokens, refresh tokens, passwords, or signing keys in a student repository, logs, crash reports, or exported progress.
- Store credentials only through the platform secure credential store where feasible. Minimize token scopes and provide disconnect/revoke behavior.
- Keep updater private signing keys outside source control and build runners accessible to untrusted pull requests.
- Run code execution in a constrained worker/runtime. Do not provide unrestricted filesystem, process, network, or native access to student code.
- Treat AI answers and teachers' source documents as untrusted. The AI returns files as schema-checked data and gets no file, command, web or GitHub access; KGPractica validates and writes them (ADR-0037).
- Never read, store or forward an AI provider's sign-in. AI keys live only in the OS credential store.
- Show a course as verified only when the catalogue lists its exact installed commit (ADR-0038).
- Never deserialize untrusted data into unsafe native object formats.
- Do not include answer keys in public course content when assessment integrity matters. Explain that locally delivered content cannot be kept secret from a determined learner.

## Content and renderer rules

- Every supported activity type has a versioned JSON Schema and a registered renderer.
- Renderer registration must be explicit and deterministic. Unknown activity types or unsupported versions produce a visible compatibility error; they are never silently skipped.
- Content schema validation occurs before content is made available to the learner.
- A content pack declares `schema_version`, `content_version`, `minimum_app_version`, and `required_features`.
- Feature identifiers use `namespace:feature-name@major-version` syntax, where namespace is `activity`, `viz`, `runtime`, or `media` (ADR-0002, ADR-0015). Every activity renderer and visualization a course uses must be declared; there is no implicit baseline (ADR-0002).
- Markdown custom directives must be documented and allowlisted (ADR-0001: `callout`, `image`, `video-link`, `interactive`, and `mermaid` code blocks; ADR-0016: `python trace` and `sql trace` code blocks; ADR-0017: `video`, `video-embed`, `animation`).
- Follow the cognitive-load rules in DESIGN.md §11 for every learning screen and visualization. Unknown directives fail validation, or render as a safe, visible unsupported-content block if one reaches the renderer.
- Extra practice (`practice/<skill>.json`, ADR-0058) uses only activity types whose solution KGPractica can run, earns no XP and changes no marks or unlocking.
- Content links and asset references must be relative to the content root unless explicitly allowlisted.

## TypeScript and Rust conventions

- Enable TypeScript `strict` mode. Avoid `any`; use `unknown` at trust boundaries and validate before narrowing.
- Keep UI components presentational where practical. Put persistence, Git, filesystem, and updater logic behind typed service interfaces.
- All Tauri commands must validate arguments and return typed, serializable results.
- Do not expose broad filesystem or shell capabilities to the webview. Use narrowly scoped Rust commands.
- Rust errors must be actionable and must not leak secrets or local sensitive paths unnecessarily.
- Use structured logging with redaction. Never log tokens, code execution secrets, or full private user data.
- Prefer small modules with clear ownership over global mutable state.

## Persistence and synchronization

- SQLite migrations are versioned, tested, and forward-only in released builds.
- Local progress writes must succeed independently of GitHub availability.
- Commit snapshots at meaningful checkpoints and on explicit submission; do not commit on every keystroke.
- Never overwrite learner answers or progress during content update.
- Learner snapshots are written only under the reserved top-level `submissions/` folder; content updates never touch it and course content may not contain it (ADR-0003).
- Each course uses two local clones: a pristine content clone and the learner's fork clone, which only ever receives `submissions/` commits on `main` (ADR-0011).
- Submissions are tamper-evident, not tamper-proof (ADR-0009): submit responses and a hash-chained attempt log, not trusted scores; record every confirmed submission commit in SQLite; check the fork before each submission; on mismatch, restore `submissions/` with a new commit and log the event.
- Never delete a student's repository, any file in its history, or any SQLite row; never force-push or rewrite history. On *confirmed* tampering, apply exactly the ADR-0014 consequences (void affected assessments, freeze affected XP, permanent integrity flag), and for work done before a scheduled module opened, the ADR-0061 ones (the module returns to a clean start; its rows are voided, not deleted). Everything else is reported, not punished.
- Integrity observations are sealed for the trainer with the course's `trainer_recipients` key at detection time; their plaintext is never stored (ADR-0012).
- XP, mastery, and hint rules are defined in ADR-0007 and computed only by the application service.
- Keep student data and course content changes separable. Detect conflicts and require a safe resolution path.
- Failed network operations remain queued/retryable without blocking learning.
- Work is sent to the student's fork automatically after each passed level and each finished checkpoint, and retried when offline (ADR-0027). Otherwise a push is an explicit student action ("Send now" on the Submissions page). Never send on every keystroke.

## Testing requirements

- Unit-test schemas, content validation, path validation, scoring, XP rules, migrations, and sync state transitions.
- Component-test each activity renderer for success, failure, hints, accessibility, and keyboard interaction.
- Integration-test a complete vertical slice: load content, render lesson, complete activity, persist result, export snapshot, and submit to a test repository.
- Test offline behavior and interrupted/retried synchronization.
- Test submission integrity (ADR-0009): hash-chain verification, web-UI edits, force-pushed history, GitHub "Sync fork", a second installation, and an interrupted push — none may delete data. Only ADR-0014 triggers may void or freeze results, and only within the affected window.
- Test sealed records (ADR-0012): encryption round trip, chain gaps, disabled without recipients, no plaintext persisted.
- Test content update conflict cases and unsupported feature/version behavior.
- Test signed update verification and preservation of SQLite/workspace data.
- Run platform packaging smoke tests on Windows and Linux before release.
- Do not weaken or delete tests merely to make a build pass. Explain any skipped test and why.

## Definition of done

A change is complete when:
- Its behavior and public interfaces are documented.
- Relevant schema, unit, component, and integration tests pass.
- Accessibility and keyboard behavior are considered.
- Errors and loading/empty/offline states are implemented.
- No secrets or untrusted-code execution paths are introduced.
- Migrations and backward compatibility are addressed where relevant.
- The app can still run without a hosted KGPractica service.
