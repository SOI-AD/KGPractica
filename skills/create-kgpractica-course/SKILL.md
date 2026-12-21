---
name: create-kgpractica-course
description: Build, validate or revise an offline KGPractica course repository from a subject, syllabus or project brief. Produce scaffolded lessons, live visual examples, practice levels, transfer checkpoints and a safe release handoff.
---

# Create a KGPractica course

Use assets/course as a working example. It is a six-module Python course. Copy its contents into a clean course root, excluding the surrounding skill and app. For other subjects replace every sample fact, identifier and feature. Use references for exact field names and limits. Preserve existing learner-facing IDs when revising a release.

## Design backwards from a practical task

Identify the learner, starting knowledge, target artifact, runtime, time budget and evidence of success. State reasonable assumptions if unspecified. Write one observable outcome. Break the task into a prerequisite graph from first use through independent troubleshooting. Map each skill to a lesson, a worked example, guided practice, an unfamiliar checkpoint and a final integration task. Give the final module a real constraint such as invalid input, latency or a capacity limit.

## Write the repository

### Trainer recipients: automatic for the creator

Every course gets the creator as a trainer recipient automatically, so checkpoint interruptions and protected work are readable from the first release. Enable submission encryption by default for SOI-AD courses.

1. The creator opens KGPractica → Teach once while signed in to their GitHub account. Teach creates the device key and saves only its public recipient in a local authoring file.
2. From the installed skill folder, after writing the manifest, run `node scripts/protect.mjs COURSE_ROOT`. With no further argument it identifies the creator from the signed-in GitHub CLI account (`gh api user`), adds their public Teach recipient, records them in `trainers.json`, enables `protect_submissions`, requires KGPractica 0.5.0 or later and, for SOI-AD, adds the published organization recipient. Preserve existing recipients.
3. When the signed-in account is not the creator (for example an agent's or a collaborator's), pass the creator's numeric GitHub ID or their public Teach recipient instead: `node scripts/protect.mjs COURSE_ROOT CREATOR_ID_OR_PUBLIC_RECIPIENT`. Never choose an agent or collaborator's identity as the creator.
4. If the organization key is not published yet, the script still protects the course for the creator and says so. Finish the draft and block an SOI-AD release until `node scripts/protect.mjs COURSE_ROOT --check` passes.

Never read, generate, request or publish a private key. Only `age1…` public recipients go in a course. For courses outside SOI-AD use their own trusted recipients and do not add SOI-AD. Never fall back to plaintext or copy the helper into a student course.

### Sharing with co-trainers

Co-trainers who need to read students' work are added by GitHub username, like sharing a document:

- After release, the owner uses KGPractica → Teach → open the course → **Share**, types the co-trainer's username and chooses **Share**. The app adds their key, updates `trainers.json`, raises the patch version and tags the release in one step (ADR-0034).
- While authoring, run `node scripts/protect.mjs COURSE_ROOT --share LOGIN [LOGIN…]`, then raise `content_version` for the release.

Either way the co-trainer must first open Teach and choose **Let course owners find me**, which publishes their public key to a public `kgpractica-keys` repository in their account. If a username has no published key, ask them to do that; do not accept a key pasted by someone else for them. At most ten keys are allowed in total. Access covers work students send after they update; removing someone does not take back what they could already read.

Public SOI-AD originals are discovered automatically from the default branch. No course-specific Actions keys or workflows for submission collection are needed. Existing courses need a version bump and a new student submission to participate. Do not rewrite existing releases, history or submissions.

Animated scenes (`viz:scene@1`) and `protect_submissions` both require KGPractica 0.4.0 or later. For either feature set `minimum_app_version` to at least `0.4.0`. "Try it" panels (`viz:explore`, `viz:lab`, `viz:compare`, `viz:sort`, `viz:points`, `viz:walkthrough`, `viz:check`, all `@1`) require `0.6.0`; their data formats are in `references/viz/`.

1. Set matching content_id and course id, content_version and course version, minimum_app_version, project_code and course_file. Use stable lowercase hyphenated IDs. Declare every used activity, runtime, visualization and media feature in required_features. Remove unused declarations. Keep trainer materials in a separate private workspace with separate history.
2. In course.json supply title, description, language, subject, outcome, skills and ordered module references. Each path points to a directory with module.json. Match order and IDs. Use prerequisites that exist and avoid cycles. Include estimated_minutes, difficulty, learning_objectives, skills, xp_reward, completion rules, lesson_file, activities_file and assessment_file. List practice levels in teaching order. For adaptive practice in 0.5.0+, set minimum_app_version accordingly. Give each level one primary_skill listed in the module and a practice_rating from 400 to 2400 (1000 is introductory). Provide at least three distinct practice activities per skill in a module when mastery estimates are expected. Omit both fields for older apps. Each level references an activity and can carry a short learn file and story with title, scenario, context and task.
3. Write the complete lesson.md and focused learn pages. Begin with a real problem, define each new word and show the starting state. Use at least two level-two headings for section mode. Before a visual, ask for a prediction. Walk through the state change, explain the first surprising step, ask for one modification and give a second example with a boundary case. Close with a precise task and example input and output. Avoid repeated boilerplate.
4. Use fenced python trace blocks as in the example for live state changes. For other topics use a supported diagram or a schema-backed scene. For example place visualizations/flow.json in the module and reference it with the following directive when using scene data.

~~~markdown
:::interactive{type="scene" id="flow"}
:::
~~~

Provide text equivalents, meaningful labels and an offline path. Never embed executable HTML, native scripts, secrets, external tracking or arbitrary plugins. Verify the visual actually advances and illustrates the stated change.
5. Author activities.json as an array of versioned activities. Start with a scaffold, then remove support. For coding tasks provide the input format, starter code and normal, boundary and failure tests. Verify expected values independently. Include hints for practice. Avoid asking learners to copy the traced example. Use distinct transfer problems for assessment.json. Reference the correct activity IDs and set points, required flags, pass threshold, time and retry policy. Check that a beginner can reach the checkpoint and a failed attempt has a useful recovery path.
6. Public offline grading exposes test cases and any embedded keys, including hidden tests. Prefer open performance tasks and private trainer evaluation for consequential judgments. Never put worked checkpoint solutions, instructor keys, private tests or grading credentials in the public tree or its history. Use a clean release repository. Keep submissions/ reserved for the desktop client.

## Protect and verify

The sample is an unconfigured source template. Never publish it unchanged. Confirm the protected manifest contains both approved recipients and test a synthetic submission. Public metadata, filenames, fork names and prior history remain visible. Never commit decrypted work.

Add .github/workflows/course-check.yml from assets/course so every push is validated and each release tag is checked against the newest published app; a release tag must be v plus content_version. Run kgpractica-validate COURSE_ROOT --json, or from a matching app checkout run cargo run -p kgpractica-content --bin kgpractica-validate -- COURSE_ROOT --json. Resolve all errors and investigate warnings. If unavailable, report the missing validation and check schema references, paths and IDs locally. Test offline opening, visuals, keyboard navigation, success and failure, locked progression, resuming an attempt, and the final task in the app. Use only its sandboxed runtime for course code. Review the full public file list and history. Deliver the folder, outcome map, validation results, compatibility requirements and outstanding checks. Publish or tag only on explicit instruction.
