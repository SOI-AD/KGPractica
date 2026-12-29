# 0033 · Per-student gradebook in Teach

Accepted for v0.5.0. Supersedes the aggregate-only presentation of ADR-0031 and ADR-0032 in Teach; their data paths stay.

## Context

Teach showed only class totals, hidden below five students. Trainers could not see how any one student was doing, which is what they need to teach. Every learner already sends their work to a public fork under `submissions/` (ADR-0003, ADR-0011): a public `snapshot.json` with per-module and per-activity progress, best checkpoint scores, XP and integrity flags, and `student.json`, `outcome.json`, `attempts.jsonl`, `placement.json` and work files. In courses with `protect_submissions` the latter are encrypted to the course's `trainer_recipients` (ADR-0012).

## Decision

This is the separately approved product decision that AGENTS.md invariant 6 asks for: **trainers and organization owners see each student of their courses individually.** It adds visibility, not control. There is still no remote control, assignment, grading override or central roster; student progression stays independent.

- **Who.** The signed-in GitHub account must have write, maintain or admin rights on the course repository: the course creator, trainers added as collaborators and organization owners. Other accounts are refused before any fork is read.
- **What, for protected courses.** Names, register numbers, outcomes, checkpoint results, attempt history, placement and code are readable only on a device holding a key listed in the course's recipients: the trainer's device key, or a key imported with `teaching import-key`. Organization owners import the organization key once; the analytics worker (ADR-0032) does not publish per-student data. Without a key the gradebook shows public progress and says why the rest is hidden.
- **What, for open courses.** The same files are already public on GitHub. The gradebook shows them and tells the trainer that turning on `protect_submissions` keeps them private to trainers.
- **How.** Two read-only commands, `course_gradebook` and `student_detail`, read forks through the trainer's existing GitHub session (GraphQL listing, blob API for ciphertext). Nothing is executed or written to GitHub. Decrypted data stays in memory for the open page; it is not stored in SQLite, logged or included in diagnostics. Downloaded files are kept as GitHub sent them (protected ones still encrypted) in memory until the app closes, up to 64 MB, so a refresh downloads only new or changed files; access is still checked with GitHub each time. A trainer can explicitly export the gradebook as CSV to Downloads; formula-like cells are neutralised.
- **Checkpoint log.** The student page decrypts the sealed checkpoint records (`submissions/integrity/*.age`, ADR-0012) with the same keys and shows interruptions per attempt and as a timeline. It checks that sequence numbers have no gaps and that each record names the SHA-256 of the previous ciphertext, and warns otherwise. Public integrity flags are listed with their consequences.
- **Limits.** Up to 1,000 forks per course, 700 KB per file and 120 work files per student. Up to 1,500 checkpoint log records per student. A partial load is marked.

## Consequences

- Teach becomes: courses → gradebook (students, modules, hardest activities, CSV) → student page (progress, checkpoints and skills, attempts, code, details).
- Statuses (finished, on track, inactive after 7 days, integrity flag, old course version, not started) are hints for a conversation. Offline work and Git history are tamper-evident, not tamper-proof (invariant 7); integrity flags are never shown as proof.
- Everyone who holds a course key, including the organization key, can read every student's protected work for that course, inside or outside the app. Key holders must be limited accordingly; revoking a key does not unlock or relock old ciphertext.
- Loading a large class makes many GitHub API calls and can hit rate limits; the page reports a partial load and can be refreshed.
