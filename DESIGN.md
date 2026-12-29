# KGPractica Product and Interaction Design

**Status:** Design system and UX specification, 0.7 visual identity (ADR-0047)

## 1. Design principles

1. **Learning first:** every screen should make the next learning action obvious.
2. **Progress is visible:** show course, module, and activity progress without overwhelming the learner.
3. **Reward mastery:** XP and streaks reinforce effort and improvement, not random clicking.
4. **Independent pace:** learners move through content at their own pace; no trainer remote lock or forced progression.
5. **Offline clarity:** distinguish local saved progress from GitHub-submitted progress.
6. **Accessible by default:** keyboard operation, readable contrast, scalable text, and reduced motion.
7. **Content-driven:** screens render course data; they do not assume a Python-specific syllabus.

## 2. Visual direction: Offset Print with depth (ADR-0047, ADR-0059)

**Depth (ADR-0059).** `src/ui/elements.css` loads last and gives the elements three heights. Where the older text below differs, this paragraph wins.
- **Sunken:** text boxes, code editors, locked levels and empty cells, on `--color-surface-sunken` with `--sink`.
- **Level:** the page, a neutral grey (`#eaecf1`; dark `#11131a`).
- **Raised:** panels, buttons, answer tiles and level boxes, with a 1px ring (`--edge`) and `--shadow-1`. The one thing that matters most (the current module, the next level, the Continue card) uses `--shadow-2`.
- A primary button has a lit top edge and goes in when pressed. Gradients are used only for this light on buttons, never on panels or pages.
- Double frames and cut marks are gone. Corners are 3 to 6px. No gloss, coloured glow or pastel ground.
- The layer never changes size or position: a border keeps its width, turns transparent and is drawn as a ring, so forced colours still show it.

KGPractica looks like a printed label: flat spot inks on white paper, ruled lines, and square marks, in the KiTE college colours (PRODUCT.md). Progress is something you can count, printed cell by cell. Tokens live in `src/ui/tokens.css`; the shared press layer (top bar, buttons, badges, progress, tabs, markers) is in `src/ui/studio.css`; screens use only tokens.

**Inks.** There are three spot colours, each with one job:
- **KiTE navy** (`#2e276c`, `--color-primary`, `--color-shell`): the app bar, the primary action, and done work. Done is always solid navy.
- **KiTE red** (`#da2a28`, `--color-ink-red`): keylines, the current item and the "Next" tag. It frames things and is never the fill of a whole region. On navy it is drawn lighter (`--color-shell-mark`, `#ff6a66`), because plain red on navy is only 2.68:1.
- **Marigold** (`#f2a900`, `--color-marigold`; deeper `#d6981c` in dark, so it does not glare on navy): one goal block per screen at most (the course goal, the My skills summary, earned-badge medals). It is also the text-selection colour.
- Green, amber and deep red (`--color-danger`, `#a3161b`) are for answer feedback, warnings and errors only. Red is an accent and may appear on controls, so an error never relies on colour: it always carries an icon and words. There is no fourth "info" blue: `--color-info` is navy ink.

**What each state looks like.** There are no tinted washes. A state is shown with ink on white stock:
- **Hover:** a pale stock shade (`--color-surface-raised`).
- **Where you are** (the current lesson section, sidebar item, AI module, what a step changed): a red keyline.
- **Chosen** (a selected answer, version, file or option card): a heavier navy rule on white.
- **Pressed, answered or done** (a filter that is on, an answered question, a finished module): solid navy.
- **Notes and offers** (callouts, notices, the practice offer): white, parted by a rule in their own ink.
- **Tags** (`StatusBadge`): done is solid navy with a tick, under way a navy keyline with a half-printed cell glyph, anything else a grey keyline with an empty cell. Warnings and errors are ruled in their own ink. "Up next" on the course card is a navy keyline.
- **One red per group.** Within a module, a strip or a menu, red marks one thing: the next item or where you are. The level on screen is outlined in ink, not a second red.
- **Status glyphs are square cells** (`CellIcon`, `CellHalfIcon`, `CellDoneIcon`), never circles: empty to do, half printed in progress, solid with a tick done.
- **Done is never green.** Green stays for a correct answer, a passed test or a pass mark.

**Paper and rules.**
- The page is grey and panels are white, lifted by a small shadow (ADR-0059). `--shadow-3` is kept only for overlays (dialogs, menus).
- Panels are separated by ink rules: `--rule-thin` 1px, `--rule` 1.5px, `--rule-heavy` 3px, in `--color-rule`.
- The Home continue card and the current module are single raised panels (ADR-0059). Earned badges use a navy double rule, and course complete a navy double frame.
- Concept scenes print in three flat inks (navy, red, black ink) with no glows, drop shadows or dotted canvas; messages in a scene keep the feedback colours.
- Corners are small: `--radius-sm` 3px, `--radius-md` 5px, `--radius-lg` and `--radius-xl` 6px. Pills are not used.

**The press sheet (signature).** The course path, the level row, setup steps, Teach course stages and AI-writing progress all use one system of states: a locked or open item is a keyline, the next item has a red frame (with a "Next" tag where there is room), and a done item is solid navy with a drawn tick. Counts are printed as cells, one per item (`LevelCells`, the My skills cells, AI parts), always with the same number written out and a `progressbar` role for screen readers. There are no continuous bars: `ProgressBar` draws cells too, one per item when it is given a count of 40 or fewer (lesson sections), otherwise 20 cells of 5% each (course sidebar, course and project cards, gradebook). Draft rows in Teach show their five stages as cells. Passing a level prints its cell: navy wipes in from the left in 180 ms, only on that change, and at once under reduced motion.

**Saved.** The top bar says "Saved" in quiet text by Settings, because progress is written the moment it is made. It says "Sending to your trainer…" while work is sent and "Saved. Will send when online" while a send waits for the internet.

**One frame at a time.** A course cover inside a framed block (the continue card, course and project cards) drops its own keyline. Stats are square cells in a ruled strip. My skills groups are ruled rows, not boxes; below 12 skills the search and filters are hidden, and a single group has no header. Paragraphs use `text-wrap: pretty`.

**Type.** Anek Latin, a variable font bundled in `src/ui/fonts/` (OFL; nothing is fetched at runtime; CSP `font-src 'self'`). Its width axis does the work: titles are set wide (`--stretch-title`, 116%), the interface normal (`--stretch-ui`), and figures condensed with tabular numerals (`--stretch-figure`, 92%; `.num`, `.num-lg`). Lessons stay at 17px with a 1.6 line height.

**Marks and icons.**
- Numbered markers (module numbers, sections, questions, choice letters, steps) are squares.
- Icons are the app's drawn line icons (`src/ui/icons.tsx`), hidden from screen readers next to visible text. Typed glyphs (✓ ✗ ○ →) and emoji are not used as icons.
- Course covers are flat navy labels with white initials inside a white frame and a red keyline. The ground comes from the course id, from four navy shades. Nothing is downloaded for them.
- There are no uppercase letter-spaced labels above headings, no coloured stripe down one side of a box, and no icon tiles on statistics. Home's progress numbers are one ruled strip.

**Teach home and Create a course.** One title row (Your courses, then Approvals and Create a course on its baseline). Courses in progress come first, three at most with a link to the rest, each with its stage cells and no status tag unless the AI is writing it or its folder is missing. Courses on GitHub follow under their own heading with a quiet Refresh; the owner choice appears only when there are organizations, and search only from 12 courses. The list refreshes by itself when the window comes back after five minutes. Course access settings sit at the end. Create a course lists courses in progress first, then "Start your first course" or "Start another course" with one field, the course's name.

**One course in Teach (ADR-0053).** The five stages are a strip: red marks where the course is, and the stage on screen is a raised cell with an ink rule below it. Each stage has one main button, named by its result and by the AI that does it. Which AI writes the course is asked once and then shown as one quiet line with Change; key, model and tokens are behind it and in Settings → Creating courses. A button is not greyed out to make the teacher guess: it says what is missing and moves the focus there. The lesson plan and the outline keep their main button in reach at the bottom of the window. Problems are named by module and task ("“Loops”, task 3"), with file names on request. The tag beside the title has a tick only after the check found nothing to fix.

**Student layout.** One course on Home shows only the Continue card, with a quiet "Add another course" line; the course grid appears from two courses. A count drawn as cells is not repeated as a percentage beside it ("9 of 24 levels done"), and the course sidebar uses the same measure; on My skills the cells are the figure and the heading says the count once. The next level's cell is a red frame, never a red fill. A lesson has one section control: numbered cells under the title you can press (done is navy with a tick, the one on screen a red frame), with "Section 2 of 5 · 1 read" beside them; the title and its details stay the same on every section. Until the lesson is marked complete that is the one primary button, and practice is secondary; afterwards practice is primary. Inside a framed card (a lesson, a level's reading, an activity), code blocks are ruled panels (rules above and below), not cards inside the card. An activity's type label sits under its heading, never above it. Done level pips keep their number with a small corner tick. The level sheet on the course page splits its labels evenly over its rows (seven that fit five a row become four and three). A badge's earned date sits on its own ruled line.

**Motion and help.** Turning a lesson section slides the new page 14 px in from the side it comes from, 180 ms with a fast ease-out, starting at 40% opacity so no frame is blank; opening a lesson shows it at rest. With reduced motion (system or Settings) the page only fades. Panel entrances use the same curve and also skip the first view (Compare's first version). Help sits in both bars: a sheet of keyboard shortcuts, keys drawn as ruled type sorts, with a link to How KGPractica works. The ? key opens it, except while typing or during a checkpoint. Ctrl+Enter checks an answer from anywhere in the activity; in the code editor it runs the program.

**Tests in coding exercises.** Each test is a ruled row (Test N, its name, Passed, Failed or Not run yet) that opens to numbered steps: what it runs (input, arguments, files), what it checks (what it should print, numbered by line, with the compare rule in words; the checks of a visible test; "It should finish without an error" instead of an exit code), and what went wrong. After a run, what was printed sits beside what was expected and the first different line is marked in both, with a sentence naming the difference. Hidden tests keep their checks hidden.

**Shell.** The learning app and Teach share the same full-width navy bar. The current section is underlined in `--color-shell-mark`, and Teach is marked by a red-keyline "Teach" label (Teach has no accent of its own).

**Theme and contrast.** Light by default; Settings → Display offers Light, Dark and Same as my computer. Dark keeps the same roles on neutral dark grey (surface `#1c1f29`, action `#5850d4`, accent text `#b5afff`, red `#ff6a66`). High contrast strengthens rules and text in both themes. All text and control pairs meet WCAG 2.2 AA.

**Motion.** Short and purposeful: 150–200ms with `--ease-out` (no bounce). A lesson section slides in when changed. The AI part being written blinks in two flat steps. There is no page-load choreography. Reduced motion stops all of it.

**App icon** (`src-tauri/icons/app-icon.svg`, the source of every size): code brackets `< >` around a KiTE-red tick on KiTE navy, meaning "write code, pass the check". It belongs to the KG family through its colours only, never the college's letters. Regenerate the sizes with `npx tauri icon src-tauri/icons/app-icon.svg -o <folder>` and copy over only the files already in `src-tauri/icons/`. The college logo is not used yet (PRODUCT.md).

**Content.** Code is syntax-highlighted on a flat code ground, program output uses a terminal-style block, and Mermaid diagrams follow the app theme.

The course page is a path of levels (ADR-0025); lessons use a contents sidebar and an article. The brand, colours and wording are KGPractica's own. Never use colour alone to communicate correctness, status or progress.

## 3. Information architecture

Primary navigation is a top bar (KGPractica mark, then the links below, a "Saved on this computer" indicator, and Settings):
- **Home** — continue learning, progress tiles, every installed course as a card, sync/update status.
- **Course** — the course overview: modules, their steps (lesson, practice, checkpoint), prerequisites, completion state.
- **Achievements** — XP, badges, streak, milestones.
- **Settings → Profile & GitHub** contains the account, submission setup, file preview and manual submission for the active course.
- **Settings** — course source, GitHub connection, appearance, accessibility, updates, diagnostics.

## 4. Core screens

### Welcome and course setup
- Explain that learning runs locally, and that GitHub holds the public course and the learner's own fork, which is how the trainer follows their work.
- A five-step stepper (ADR-0019, ADR-0021): **Git → About you → GitHub account → Choose a course → Download**. Each step's state is written out, not shown by color only.
- Check for an installed, supported Git first (ADR-0006). If it is missing or too old, show platform-specific install guidance and a "Check again" action; setup does not continue until Git is available.
- Then **About you** (ADR-0048): first "Who is using this computer?", A student or A teacher. A student gives their name and register number (with an example, "small letters are fine"); a teacher gives their name, 6-digit employee ID and department (a list, or Other to type one). Both are shown back on "Check your details" before saving. The app checks each field and explains a wrong one next to it. Settings → Your details allows a correction, which the trainer sees, and has **I am a teacher**. Teach appears only for teachers: in the top bar, and as "Go to Teach" when they add a course.
- Then GitHub sign-in (device flow): a large code with Copy and "Open GitHub", and a waiting state. If the build has no client id, setup stops with a message for the trainer.
- Allow opening a repository URL or choosing a previously installed course.
- Show who shared the course, its address, the version (releases; work-in-progress branches only under "Other versions"), and that the learner's own copy will be public on their account, before anything is downloaded or created (DESIGN §11.12: no "fork" or "repository" on screen).
- The course opens only once the details are recorded and the fork is linked; a learner from an earlier version is asked for their details first, and their fork is then renamed (ADR-0021).
- The fork is named `<register number>_<project code>`, e.g. `711726ucs123_pyf01`; a teacher's uses their employee ID.
- The course opens only once the fork is linked. A failed fork keeps the course installed and offers Try again; a course without a fork opens on "Finish setting up", which creates the fork only when the learner asks.

### Home dashboard ("My learning")
The page fills the first screen at 1366×768 in three bands, then a footer row:
- A greeting with the name the learner gave at setup (their GitHub name only as a fallback).
- **Continue card** (white, raised): the navy course cover, the course title, its goal, the next step in words ("Next: level 4 of …"), course progress as level cells ("9 of 24 levels done"), and one **Continue** button. Text keeps a readable width (46rem); at 1100px and below the button sits under the text.
- **Your progress**: one ruled strip of three display-size numbers: XP (points for practice), modules complete (links to the course), badges with the latest one.
- **My courses**: one card per installed course (cover, module count, time, level, progress, Start / Resume / Review), and an **Add a course** card.
- **Footer row** above a thin rule: any app update, and "How KGPractica works".
- The top bar shows a quiet "Saved" with a green tick at every width (the local-save indicator).

### Top bar
- Logo, a thin divider, then the sections as text links (no icons) with 24px between them; the bar is solid navy and the current page is underlined in light red.
- On the right: "Saved" with a small green tick, and Settings as a gear button with its name as a tooltip and accessible label.
- The bar's contents line up with the page content (same width and gutters). On pages with the course contents panel, the logo lines up with the panel instead. Below 1180px the gaps tighten so a course with "My project" fits at the 1024px minimum.
- Spacing is laptop-first (1366×768, where the window is about 1366×700): 40px page gutters, 40px above section titles, roomy cards and tiles, body line height 1.6.
- If an integrity flag exists (ADR-0014), a banner that cannot be dismissed states factually what was detected, when, and which assessments are void and must be retaken.
- Separate GitHub status: not connected, connected, pending submission, or up to date.
- App update status must not be confused with content update status.
- When a newer app version exists, a dialog asks at start (ADR-0050): "A new version of KGPractica is ready", the release notes as plain text, then **Install and restart** or **Later**. It waits while a checkpoint or the placement test is open. Later asks again at the next start.

### Course overview: the path (ADR-0025)
- A banner with the course title, description, facts (modules, time, level, version), progress as level cells, and Continue.
- Before the course starts, an offer of the placement test (ADR-0026), never required.
- "Your path": each module is a numbered stage on one road, with title, description, time, "N of M levels done" and state in words (Ready to start, In progress, Complete, Mastered, Locked).
- Below the banner, the **current module** is one raised panel: its title, state ("Up next"), facts, "Read the lesson", one primary action (Continue / Start lesson), and its levels as a press sheet ending in the checkpoint (§2): done (solid navy, tick), next (red frame, "Next" tag), open, locked (keyline, not a link). It is the first thing on the page at 1280×800.
- The path lists every module once. The current module keeps only its heading row there ("You are here", with a link up to the label), so its levels are never shown twice. Every marker is named for screen readers ("Level 2: Types, your next level").
- Each stage links to its whole lesson.
- The banner shows the course version and **Check for updates**. Pressing it opens the same update panel as Settings, right there: it checks GitHub for a newer release (only when pressed), and offers to review and apply it. Progress is never changed, and the previous version is kept.
- Show prerequisite relationships.
- Permit review of completed modules.
- Do not block a learner from revisiting content.
- If progression rules exist, explain the requirement for unlocking the next item.

**Schedules (ADR-0060).** A module whose time has not come is locked and says when it opens ("Opens tomorrow at 9:00 AM"). It opens by itself while the app is running, by GitHub's clock (ADR-0061); offline it says it opens once the date has been checked online. When everything open is finished, Home says "You are up to date" and names the next opening.

### Lesson viewer
- Lessons, practice and checkpoints share a **course layout**: the course contents on the left (each module's Lesson / Practice / Checkpoint, current step marked, ticks for done, course progress on top). Below 1200 px it folds into a "Course contents" button.
- Readable content column (about 48 rem, white card) with clear heading hierarchy. A first heading that repeats the lesson title is not shown twice.
- Inline code chips, styled tables, callouts with icons, diagrams, and approved interactive visualizations.
- Code blocks have a header with the language and **Copy**. Python examples offer **Try it**: an editor and Run, using the sandboxed runtime. Python starts loading when the panel opens; nothing runs until Run is pressed, and nothing is saved or graded. Output blocks are never runnable.
- **One section at a time** (ADR-0039): each level-2 heading is its own screen, with "Section 3 of 8", Back and Next, arrow keys, and the section list with ticks (on the right; numbered dots above the lesson below 1280 px). A section slides in once; reduced motion shows it at once. Focus moves to the new section.
- **Show full lesson** gives the whole text with an "On this page" table of contents, for searching and revision. The choice is remembered.
- After the last section: **Mark lesson as complete** with Undo, the “Start practice” card, and previous/next lesson cards. The course page shows "Lesson complete" or "3 of 8 sections read".
- Preserve scroll position when navigating to an activity and back.

### Level (ADR-0025)
- One card per level: the level heading, breadcrumb and level row sit on the page itself; the Learn reading is a flat panel without a border; only the task is a bordered card.
- A header with "Level N of M", the module's level markers, and links to the Story and the whole lesson.
- The story opens the level, with Start; then the short Learn card; then "Your task" (focus moves there).
- After a pass, one primary button goes on: **Next level**, then **Go to the checkpoint**.
- A locked level explains why and links to the level that is open.
- After a pass, the work is sent to the trainer by itself (ADR-0027); one quiet line says when it arrived, or that it will be sent when GitHub can be reached.

### Placement test (ADR-0026)
- An intro says what it is for, that it doesn't change marks or XP, and that it is taken once.
- One question at a time, nothing checked until the end; Skip counts as not known.
- The result names where the learner starts and lists the modules that opened.

### Activity workspace
- Inside a level, the task: one activity card.
- One primary task at a time, in a card with a chip naming its kind ("Multiple choice", "Predict the output", …).
- Choices are full-width tiles with A–D letters; the native radio or checkbox remains for keyboard and screen readers. After checking, tiles say "Correct" / "Not correct" as well as changing color.
- The result panel shows an icon, the verdict, XP, and the explanation.
- Prompt and instructions remain visible while answering.
- Show attempts, hints, and feedback in a predictable location.
- Show a hint's XP cost before the learner reveals it (ADR-0007). Hints never change the score.
- For short-answer and practical tasks, guide the learner through a rubric self-review after submitting, and label the result "Checked by you. Your trainer will look at it too.", never as a trainer grade (ADR-0005).
- Do not reveal a correct answer before the learner has made an attempt unless the activity explicitly teaches by demonstration.
- Code activities: a slim header (the language, and an (i) button whose tooltip lists the keyboard shortcuts), the editor, then one action bar: **Run** and **Run tests** on the left, Reset as a quiet link, and the save state beside **Submit for checking** at the right end. Results sit in tabs: Output, Tests (N), Visualize.
- Ordering tasks made of code lines show each line in the code font with its indentation exactly as written; screen readers hear "(indented 4 spaces)".
- Ordering tasks use grip handles for direct pointer reordering with a visible insertion indicator. Selecting a handle and then another handle moves the selected item without dragging. Keyboard users can move the focused item with Up/Down or Home/End; moves are announced and focus follows the item. Internal reordering never uses native data transfers, so it remains available during checkpoints.
- Support keyboard-only operation and readable focus states.

### Assessment
- Explain scope, number of questions/tasks, time expectation if any, scoring, and pass threshold before starting.
- If the assessment is timed (ADR-0008), show the effective time limit after the learner's accommodation setting before starting, keep remaining time visible, and announce 5-minute and 1-minute warnings to assistive technology. On expiry, submit answers given so far and show the review summary.
- Show progress through the assessment: a sticky bar with the question count and timer, and numbered question buttons (answered / current).
- Results show a score ring with the pass mark, always with the same numbers written out, and a per-question review list.
- Answers save as you go, with no Save button: a choice at once, typing after a short pause (each save is an attempt row, so not on every key), anything waiting before Finish or a timeout. Nothing saves until the learner acts in a question; an ordering left as shown has "Keep this order". All questions stay mounted, so moving between them never loses or hides an answer.
- Code in a checkpoint or practice question is never runnable (no Try it, no trace): it is the question.
- The intro says answers are kept and count even if time runs out; a last try is a ruled warning with its icon and what happens next. While running, the line reads "Full screen is on. Stay in this window until you finish." until something is counted.
- Avoid accidental submission; confirm final submission.
- Provide a useful review summary after submission.
- Make clear whether results are locally recorded or submitted to GitHub.

### My skills
- The course goal (`outcome`) and "N of M skills you can do" in the marigold block, with one cell per skill, and each skill with its state in words (Can do, Practising, Not started) and the modules that teach it (ADR-0020).
- "Can do" needs a passed checkpoint in every module that teaches the skill; the page says so.
- A checkpoint table: best score, pass mark, Passed / Not yet.
- Skills are grouped by the module that first teaches them, each group showing "N of M can do", with a filter (All, Can do, Practising, Not started, each with its count). Courses with up to 30 skills open every group; larger courses (up to 300) open the groups being practised.
- When the course is complete: a completion summary (skills, checkpoints, modules). It is sent with the rest of the work (ADR-0027).
- The course overview shows the goal and links here.

### Projects
- Always in the top bar. A showcase of the projects the learner **finished**, one card per project across all their courses: the navy cover, "Finished", the title, the course, a short summary and "N files · Python". Projects not finished yet are listed below with their steps done.
- Each file says whether it is the learner's own code ("Your code, as you last saved it") or the course's starter code, which the file list also tags "starter". A project with no step done says so and names its first step.
- A card opens the project: **About this project** first (what it does, the file that runs, what it prints when finished), then each file in a viewer beside the file list, then the steps with their state. "Continue with step N" appears only for the course that is open.
- Submissions include `project/<id>/README.md` with the same explanation for the trainer, unless the course provides its own README.
- In practice, a project step shows "Step N of your project" and the files it adds, a **Learn** box with the one idea, then **Build**: a file list (the entry file marked "runs") above the editor. Each file saves as the learner types; "Reset this file" is offered only for files this step adds.

### Achievements
- Show earned and upcoming achievements.
- Explain the behavior required to earn each achievement.
- Avoid manipulative streak mechanics; do not punish a learner for taking a break.
- XP rules must be documented and consistent (ADR-0007), and explained in plain language on this screen.

### Submissions in Profile & GitHub
- Show one GitHub account card. Show submission controls for the active course when signed in.
- Learners see one verb, **send**: the card is "Send your work", the button "Send now" (ADR-0027), the state "Sent at 3:40 pm" (date and time on another day) or "Sent just now", and the top bar says "Sending to your trainer…". "Submit" and Git words stay out of student copy.
- Explain exactly which files will be committed and pushed.
- Show repository destination, branch, and visibility. Submissions to a fork of a public course are public (ADR-0004).
- Only files under `submissions/` are committed (ADR-0003).
- Before each submission the app checks the fork (ADR-0009). If it finds changes in `submissions/` not made by KGPractica, it shows a calm, factual notice — what changed, the commits involved, and that the folder will be restored and the event recorded for the trainer. No blame language. No progress is lost or deleted; only the ADR-0014 consequences apply (void and retake affected assessments, frozen XP, integrity flag). Changes outside `submissions/` (such as syncing the fork) are not flagged.
- On confirmed tampering (ADR-0014), explain the consequence plainly: which assessments are void and must be retaken, which XP is frozen, and that the flag is visible to the trainer.
- List encrypted integrity files as "Integrity record — encrypted, readable only by your trainer" (ADR-0012). Never hide a file from the preview.
- Do not describe submissions as tamper-proof. Explain in plain language that the trainer receives answers and an attempt history, not just scores.
- Preview changed files and allow excluding optional personal metadata.
- After a passed level or finished checkpoint, KGPractica sends work automatically and retries offline submissions (ADR-0027). **Submit to GitHub** starts a manual submission. Opening Settings never starts a submission.
- Clearly distinguish “saved locally”, “committed locally”, and “pushed to GitHub”.

### Settings and diagnostics
- Course repository and installed version.
- Check for content updates.
- App update channel and version.
- GitHub connection and disconnect.
- Detected Git version and status.
- Accessibility preferences and reduced motion, including the assessment time accommodation (1.0, 1.25, 1.5, 2.0, or no time limit).
- Local data location and export/backup controls.
- Diagnostics export with privacy warning.

## 5. Gamification model

Recommended learning loop:

**Learn → Observe → Interact → Practice → Apply → Checkpoint → Reflect**

Use:
- XP for meaningful completion, improvement, and successful practice;
- module completion milestones;
- optional streaks that are forgiving and local;
- badges tied to learning behaviors;
- hints with transparent scoring impact, if any;
- mastery summaries based on repeated evidence rather than one lucky attempt.

Never award full XP repeatedly for replaying the same trivial action. Make retry rules visible. Avoid leaderboards in the MVP because public comparison can distract from learning and requires additional privacy decisions.

## 6. Activity interaction patterns

| Type | Primary interaction | Feedback |
|---|---|---|
| Multiple choice | Select one option and submit | Correctness plus explanation |
| Multi-select | Select several options and submit | Per-option or overall feedback |
| Fill blanks | Enter missing values | Inline validation and explanation |
| Matching | Pair items | Matched state and correction |
| Ordering | Reorder items | Sequence feedback |
| Short answer | Text response | Rubric self-review; trainer reviews the fork outside the app |
| Code editor | Write and run code | Output and test results |
| Predict output | Enter expected output | Compare with actual output |
| Debugging | Edit faulty code | Tests and diagnostic feedback |
| Practical task | Complete a task and submit artifact | Rubric self-review and evidence; trainer reviews the fork outside the app |
| SQL query | Write a query against a dataset | Result table vs expected; clause-by-clause visualization |
| Regex | Write a pattern | Per-string match results, highlighted groups, railroad diagram |
| TDD | Write tests (red), then code (green), then refactor | Mutants caught, tests passing, per phase |

## 7. Content authoring experience

The MVP authoring workflow is repository-based:
- course authors edit JSON, Markdown, and assets;
- schemas validate documents in CI;
- pull requests review lesson and assessment changes;
- the app displays validation diagnostics for malformed content.

A future authoring UI may be added, but it must export the same canonical repository format. Do not create a second proprietary content model.

## 8. Accessibility and usability requirements

- All interactive controls have accessible names and keyboard support.
- Focus order follows visual order; focus is visible.
- Do not rely on drag-and-drop alone; provide keyboard-operable move controls for ordering/matching.
- Text can scale to 200% without loss of content or functionality.
- Respect OS high-contrast and reduced-motion preferences where available.
- Captions/transcripts are required for instructional video content.
- Diagrams need a text description or equivalent.
- Code output and errors are announced appropriately to assistive technology.
- Avoid time limits by default. If a course defines one, the learner's accommodation setting applies (ADR-0008).
- Provide clear, non-color status labels.

## 9. Responsive desktop layout

Design for common laptop displays first:
- minimum supported window size must be defined and tested (1024 × 640 logical pixels, ADR-0013);
- lesson reading width should remain comfortable on wide monitors;
- code workspace may use a resizable split pane;
- dialogs must fit smaller supported windows;
- avoid hover-only actions.

## 10. UI states

Every data-driven screen must define:
- loading;
- empty;
- success;
- validation error;
- offline;
- unavailable/unsupported content;
- permission denied;
- recoverable sync failure.

Do not show a generic spinner indefinitely. Provide retry or a safe exit path.

A screen that fails while drawing never blanks the window: `ErrorBoundary` catches it around the page area (the app bar and Teach bar keep working, Try again and Go to Home are offered, and moving to another page tries again) and, as a last stop, around the whole app (Reload KGPractica). The raw message stays under Details.

Long names and titles wrap; nothing is cut except the teacher's name and department in the Teach bar, which shorten with "…" (full text in the tooltip) and hide below 740px wide. Drags (ordering, sort, points) follow one pointer, ignore a second finger, and end cleanly when the pointer is taken away, cancelled or the window loses focus.

## 11. Cognitive load

Rich visuals must make learning easier, not busier. These rules apply to every lesson, activity,
and visualization (ADR-0016, ADR-0017, ADR-0018).

1. **One focus at a time.** At most two working panes are visible (for example, editor + one
   of output, tests, console, or visualization). Everything else sits behind clearly labelled tabs.
2. **Learner controls the pace.** Visualizations open paused at step 1. Step forward and back
   (buttons and arrow keys), scrub with a slider, or play at an adjustable speed. Nothing
   autoplays: no video, animation, or trace.
3. **Show what changed.** Each step highlights only what changed (the new variable value, the moved
   pointer, the removed row). Unchanged parts are visually quiet.
4. **Plain-language captions.** Every step has a one-line caption ("`total` becomes 15",
   "Row 3 removed by WHERE price > 100"). Authors may override captions in visualization data.
5. **Progressive disclosure.** Advanced detail is collapsed by default: global frames,
   full error tracebacks, hidden-test details, query plans. "Show more" reveals it.
6. **Summary before detail.** Test results show "3 of 5 passing" first and open only the first
   failing test with an expected-vs-actual diff. Errors show a short explanation before the raw
   message. On learner screens a failure is an `ErrorNote`: a warning icon, one plain sentence
   of what didn't work, Try again when it can help, and the app's raw text under Details. Written-out
   messages (offline, Git missing, sign-in ended) are shown in full instead.
7. **Consistent placement.** Run, test, reset, hint, and step controls are always in the same
   places with the same shortcuts, across all languages and activity types.
8. **Chunked lessons.** One idea per lesson section, each followed by a quick check. A long section
   (proposed: more than 400 words without a heading, check, or visual) produces an authoring
   warning in validation.
9. **Motion with a purpose.** Animation is used only to show change or causality, never as
   decoration. Under reduced motion, transitions become instant and animations become steppable.
   Python trace references use matching object identifiers and selectable links instead of lines
   drawn over variables, code or output. Each reference opens its own object, including function
   and class details; missing objects are labelled rather than linking to an empty location.
   Code and state panels stack at narrow widths, while large authored diagrams scroll locally.
   The default Python walkthrough shows actual recorded variable values, before/after changes,
   list cells, dictionary keys and values, function results and printed output. Caller variables
   and large groups of variables are disclosed on request. Separate Data structures and Memory
   details views retain the same step position and provide deeper inspection; neither is required
   to follow the program. Preview expansion is bounded and unavailable values are labelled.
10. **Dual coding.** Every visual has a text equivalent (description, captions, transcript), which
    also serves screen-reader users.
11. **Limits are explained.** When a trace or output is cut short, say why and what to try
    (for example, "Showing the first 1,000 steps. Try a smaller input.").
    Long lists are paged with Previous, Next and "Page 2 of 4" (`ui/components/Pager.tsx`):
    10 skills, 25 students in a gradebook, 12 courses in Teach, 10 drafts or waiting courses,
    and 25 attempts or timeline events on a student's page. A search, filter or sort change goes
    back to the first page.
12. **Plain words for learners.** Students start from zero, so student screens never use the
    app's technical vocabulary. Say what happens, in the learner's terms:

    | Instead of | Say |
    |---|---|
    | WebAssembly, Pyodide, sql.js, SQLite, Clang, runtime | the language name (Python, SQL, C), or "code" |
    | repository, fork | "course", "course address", "your copy on GitHub", "your submission space" |
    | commit, SHA | "Sent to your trainer at 3:40 pm" |
    | snapshot, attempt log | "your work", "your progress and attempt history" |
    | integrity record | "a note about your work" |
    | credential store | "secure password store" |

    The technical side (GitHub address, branch, commit, file list, the tamper-evident wording)
    is still available, closed by default under **Details** (`SubmissionDetails.tsx`). Settings
    keeps its support cards for trainers. `src/test/plainLanguage.test.ts` reads every student
    screen and fails when one of these words appears in visible text outside Details. Honesty
    rules are unchanged: nothing claims the work is tamper-proof.
