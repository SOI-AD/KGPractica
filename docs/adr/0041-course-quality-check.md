# 0041 · The course quality check

Accepted. Validation says whether a course can open. It does not say whether the course is good to learn from. A review of the Flask, DSA and OOP courses found checkpoints that repeat practice questions, tasks without hints or explanations, and long lesson sections.

- The check runs only on a course that passed validation. It is a report for the author and never stops a learner from opening a course.
- **Must fix:** a password or key in a file, leftover sample text, a lesson without sections or with one over 250 words, and checkpoint questions that repeat a level. A course made in Teach has to clear these before it is submitted for verification (ADR-0038).
- **Advice:** 8 to 12 levels per module with two thirds hands-on, 3 visuals, 2 to 3 hints and an explanation for every task, something to try in every lesson section, 6 to 10 checkpoint questions with 2 hands-on and a time limit, a project step per module, a placement test, and encrypted submissions. A teacher may have good reasons to differ.
- "Hands-on" means the learner makes or repairs something: code, debugging, SQL, regex, tests, practical tasks and project steps.
- A found secret is reported by file and line only, never repeated.
- The numbers live in `quality.rs`. Changing them changes advice, not which courses open.
- Course repositories run it with `kgpractica-validate <folder> --quality`. The app will use the same code for "Check my course". Running model solutions and starter code needs the code sandbox, so that part belongs to the app.
