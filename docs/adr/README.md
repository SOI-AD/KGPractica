# Architecture Decision Records

Technology and contract choices in KGPractica change only through an ADR (see `AGENTS.md`).
Each record states the context, the decision, and its consequences. Accepted ADRs are
not edited in substance; a later ADR supersedes them.

| ADR | Title | Status |
|---|---|---|
| [0001](0001-markdown-directive-allowlist.md) | Markdown directive allowlist for v1 | Accepted (amended by 0016, 0017) |
| [0002](0002-feature-identifiers.md) | Feature identifiers and declaration rule | Accepted (amended by 0015) |
| [0003](0003-student-snapshot-location.md) | Student snapshots in a reserved `submissions/` folder | Accepted (revised by 0009) |
| [0004](0004-public-student-forks.md) | Student forks are public | Accepted |
| [0005](0005-manual-review-activities.md) | Review of short-answer and practical-task activities | Accepted |
| [0006](0006-git-cli.md) | Git operations through the system Git CLI | Accepted |
| [0007](0007-xp-mastery-hints.md) | XP, mastery, and hint rules | Accepted |
| [0008](0008-timed-assessments.md) | Optional timed assessments with accommodations | Accepted |
| [0009](0009-tamper-evident-submissions.md) | Tamper-evident submissions | Accepted (consequences revised by 0014) |
| [0010](0010-trainer-verification-mode.md) | Trainer verification mode | Superseded by 0012 |
| [0011](0011-local-repository-layout.md) | Local repository layout and fork tracking | Accepted (amended by 0019) |
| [0012](0012-sealed-trainer-integrity-records.md) | Sealed trainer integrity records | Accepted |
| [0013](0013-confirmed-v1-parameters.md) | Confirmed v1 parameters | Accepted |
| [0014](0014-tampering-consequences.md) | Consequences of confirmed tampering | Accepted |
| [0015](0015-code-runtimes.md) | Multi-language code runtimes, test harness, and runtime packs | Accepted |
| [0016](0016-visualizations.md) | Step-by-step code, data-structure, SQL, and regex visualizations | Accepted |
| [0017](0017-media-video-animation.md) | Local video, click-to-load online video, and animations | Accepted |
| [0018](0018-coding-activity-types.md) | Coding activity types: multi-language code, SQL, regex, and TDD | Accepted |
| [0019](0019-github-required-at-setup.md) | GitHub sign-in and fork required during setup | Accepted |
| [0020](0020-course-outcome-and-skills.md) | Course outcome and skills | Accepted |
| [0021](0021-student-identity-at-setup.md) | Student name and register number at setup, and fork names | Accepted |
| [0022](0022-guided-project.md) | Guided projects and project courses | Accepted |
| [0023](0023-course-python-packages.md) | Course Python packages from requirements.txt | Accepted |
| [0024](0024-web-project-preview.md) | Previewing Python web projects | Accepted |
| [0025](0025-level-by-level-path.md) | A level-by-level course path | Accepted |
| [0026](0026-placement-test.md) | An optional placement test | Accepted |
| [0027](0027-automatic-sending.md) | Sending work automatically after each passed level | Accepted |
| [0028](0028-windows-and-linux-only.md) | Windows and Linux only; macOS is not supported | Accepted |
| [0029](0029-animated-concept-scenes.md) | Animated concept scenes (`viz:scene@1`) | Accepted |
| [0030](0030-checkpoint-and-submission-privacy.md) | Checkpoint review and protected submissions | Accepted |
| [0031](0031-learning-and-teaching-pilot.md) | Local practice suggestions and private teaching reports | Pilot |
| [0032](0032-organization-analytics.md) | Organization analytics in GitHub Actions | Pilot |
| [0033](0033-per-student-gradebook.md) | Per-student gradebook in Teach | Accepted |
| [0034](0034-sharing-with-co-trainers.md) | Sharing a course with co-trainers by GitHub username | Accepted |
| [0035](0035-personalized-practice-and-coaching.md) | Personalized practice and trainer coaching | Pilot |
| [0036](0036-concept-evidence-and-adaptation.md) | Concept evidence and adaptation | Pilot |
| [0037](0037-ai-course-creation.md) | Creating courses with AI in Teach | Accepted |
| [0038](0038-verified-course-catalogue.md) | The verified course catalogue | Accepted |
| [0039](0039-lesson-sections-and-reading-marks.md) | Lessons one section at a time, and Mark as complete | Accepted |
| [0040](0040-try-it-panels.md) | "Try it" panels | Accepted |
| [0041](0041-course-quality-check.md) | The course quality check | Accepted |
| [0042](0042-course-template-for-ai.md) | The course template is instructions, not a sample | Accepted |
| [0043](0043-create-a-course-in-teach.md) | Creating a course in Teach: save as, check, preview | Accepted |
| [0044](0044-submitting-a-course.md) | Submitting a course for approval | Accepted |
| [0045](0045-writing-a-course-with-gemini.md) | Writing a course with Gemini in Teach | Accepted |
| [0046](0046-approving-courses-in-teach.md) | Approving courses in Teach | Accepted |
| [0047](0047-visual-identity-0-7.md) | Visual identity for 0.7: Offset Print | Accepted |
| [0048](0048-teacher-setup.md) | Teachers set up the app too | Accepted |
| [0049](0049-windows-popups-during-a-checkpoint.md) | Windows pop-ups during a checkpoint | Accepted |
| [0050](0050-ask-to-update-at-start.md) | Ask to update when the app starts | Accepted |
| [0051](0051-trying-model-solutions.md) | Trying the model solutions in Check my course and Submit | Accepted |
| [0052](0052-continue-in-the-teachers-own-program.md) | Continuing in the teacher's own Claude Code or Codex | Accepted |
| [0053](0053-one-ai-per-course.md) | One AI per course, asked once | Accepted |
| [0054](0054-start-the-program-with-the-instruction.md) | Starting the teacher's program with the instruction | Accepted |
| [0055](0055-living-pictures.md) | Living pictures: drawings described as data | Accepted |
| [0056](0056-ready-made-objects.md) | Ready-made objects, and an AI that looks at its pictures | Accepted |
| [0057](0057-teach-once-before-it-is-needed.md) | Teach once, before it is needed | Accepted |
| [0058](0058-new-practice-for-weak-skills.md) | New practice for weak skills | Accepted |
| [0059](0059-depth-in-the-interface.md) | Depth in the interface | Accepted |
| [0060](0060-scheduled-opening.md) | Modules that open on a schedule | Accepted |
| [0061](0061-real-time-for-schedules.md) | GitHub's clock opens scheduled modules | Accepted |

## Open questions

- Java runtime: deferred (ADR-0015). A later ADR chooses between a licensed in-sandbox JDK (CheerpJ) and a sandboxed native JDK.
- SQL dataset limits (proposed 1 MiB, 10,000 rows) and local video size limit (proposed 50 MiB per file): ADR-0016, ADR-0017.
