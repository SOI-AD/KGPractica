# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

(A Tauri 2 desktop app for Windows and Linux; its interface is a web view built with React.)

## Users

- **Students (primary):** college students, identified by register numbers such as `711726UCS123`. Many start from zero, with no coding experience. English is a second language for many of them. They work self-paced, mostly at home on their own laptops, often without a steady internet connection.
- **Trainers:** they publish courses as GitHub repositories and follow each student's work through the student's GitHub fork. There is no server. In this deployment, the trainer is also the course publisher. They see each student of their own courses read-only (ADR-0033) and can share that view with co-trainers by GitHub username (ADR-0034).
- **Teachers and course owners (primary, in Teach):** teachers make courses in the app's Teach area, by hand from the course template or with one AI chosen per course: Gemini inside the app with their own key, their own Claude Code or Codex program, or another AI tool given the copied instructions (ADR-0037, ADR-0042 to ADR-0045, ADR-0052 to ADR-0054). Each course moves through stages on its own page: create, check (the course quality check), preview as a student, then submit for approval. Organization owners approve waiting courses on an Approvals page (ADR-0046); approved courses join the verified course catalogue (ADR-0038).
- **College management:** they don't use the app. They need a clear, evidenced outcome per student: skills reached, project finished, checkpoints passed.

## Product Purpose

Take beginners from zero to a clear, stated outcome (for example, "write, run and explain your own program") through trainer-written courses: short lessons, hands-on practice, code that runs safely on the student's own machine, checkpoints, and a guided project. Success means a student finishes with skills and a project their trainer can see in their submissions.

## Positioning

- Fully offline after setup, with no KGPractica server: courses arrive as Git repositories, and student work goes back to the student's own GitHub fork.
- Code (Python, SQL, C, and Python web projects such as Flask) runs in a sandbox inside the app.
- Course content is data that any trainer can author and validate; the app holds no syllabus of its own.

## Operating Context

- **First run:** Git check, then "About you" (name and register number), then GitHub sign-in, then choosing a course, then download, the GitHub copy of the course, and the course's Python packages.
- **Daily use:** a level-by-level path (ADR-0025): story, a short Learn card, the task, instant feedback, Next level. Each module ends in a checkpoint. An optional placement test is offered at the start.
- **Submitting:** sent to the student's fork automatically after each passed level and finished checkpoint, and retried when offline; otherwise an explicit "Send now" (ADR-0027). The trainer reads `submissions/` on GitHub.
- **Teaching:** a teacher works on one course at a time in Teach, often over several sessions, and needs to see which stage it is in and what the check found. Writing with Gemini shows live progress and token totals. Claude Code and Codex work in their own window, so the app shows only what they have finished.

## Capabilities and Constraints

- Engineering rules and product invariants live in `AGENTS.md` and `docs/adr/`. These are binding: offline-first, sandboxed code only, no raw HTML from courses, plain language on student screens, and never claiming the work is tamper-proof.
- Student independence: there is no trainer remote control, and students move at their own pace.
- Plain-language rule: student-facing text avoids technical words. `src/test/plainLanguage.test.ts` enforces this.

## Brand Commitments

- Product name: **KGPractica**.
- College brand: **KGiSL Institute of Technology (KiTE)**, tagline "co-Kreate your Genius". Brand colours, sampled from the official logo (`https://www.kgkite.ac.in/wp-content/uploads/2025/12/KiTE.png`): **navy `#2E276C`** (main) and **red `#DA2A28`** (accent, used sparingly). The user confirmed these as the colours to use.
- The KG Practica app mark (`src-tauri/icons/app-icon.svg`, code brackets around a pass tick) is the product's own logo since 0.6.1.
- The KiTE logo file is not bundled. Using the college logo in the app stays an open decision (confirmed not yet, December 2026).
- The interface has depth (ADR-0059, December 2026): raised panels and buttons, sunken inputs and locked items. The user chose to keep every view and layout, the college colours and the wording, and to change only the look of the elements. They rejected decorative 3D effects, rounded cards everywhere and pastel backgrounds as looking machine-made.

## Evidence on Hand

- A real course: Python Foundations, a separate repository, with modules m1–m4.
- Test fixtures in `test-fixtures/courses/`.
- Informal feedback, December 2026: college students like the intended users said the interface looks flat and its components look 2D. How many said so, and on which screens, was not recorded.
- There are no testimonials, usage numbers or outcomes data yet. Don't fabricate any.

## Product Principles

1. The next learning step is always obvious, and one level is one small idea.
2. Write for a beginner reading in a second language: short sentences, no jargon, no idioms.
3. Show progress and evidence honestly: what was done, not claims about it.
4. Learning works offline. The network is only for setup, submitting and updates.
5. Course content is data: screens never assume one subject.

## Accessibility & Inclusion

- WCAG 2.1 AA: keyboard operation everywhere, readable contrast, text scaling, and reduced motion (see DESIGN.md §8).
- Simple English, for readers whose first language isn't English.
- Must stay fast and readable on modest home laptops.
