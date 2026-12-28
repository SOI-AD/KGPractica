# Submitting your work, and how KGPractica checks it

This guide is for learners. Your trainer's version is
[Trainer integrity records](trainer-integrity-records.md).

## What a submission sends

KGPractica sends work after you pass a level or finish a checkpoint. Offline submissions retry when you reconnect. To review the active course, open **Settings → Profile & GitHub**. Expand **Details** under **Submit your work** to check file names and sizes. Choose **Submit to GitHub** to send manually. Your work goes to your own **public** fork of the course on GitHub, on branch `main`, in the `submissions/` folder only:

- `snapshot.json`: a summary of your progress, plus details that help check it.
- `attempts.jsonl`: every answer you gave, in order, linked together so that edits can be noticed.
- `student.json`: your name and register number.
- `outcome.json`: your course goal and which skills you can do so far.
- `project/…`: your project files so far, if your course has a project.
- `work/…`: the code you saved for code activities.
- `integrity/…`: integrity records, encrypted so that only your trainer can read them. These exist only if your course has them switched on.

KGPractica never changes anything outside `submissions/`, never deletes anything, and never rewrites your repository's history. Your progress is always saved on this computer first; submitting only sends a copy.

## The check before every submission

Before each submission, KGPractica compares your fork with its own record of what it last submitted:

| What it finds | What happens |
|---|---|
| Nothing unexpected | Your work is submitted. |
| Changes outside `submissions/` (for example GitHub's "Sync fork") | That's fine; your work is submitted. |
| A submission from another computer where you use KGPractica | That's fine. It is noted, and your work is added after it. |
| Changes to `submissions/` that KGPractica didn't make | Your work is put back with a new commit. The other commits stay in the history. This is an integrity flag (below). |
| The history of your fork was rewritten (for example, a force-push) | The same as above. |

## Integrity flags

Some changes can only come from altering your results outside KGPractica. When KGPractica finds one of these, it records a permanent **integrity flag**:

- changes to `submissions/` on GitHub that KGPractica didn't make, or a rewritten history;
- progress data on this computer changed outside KGPractica, or replaced with an older copy;
- course files on this computer changed, for example answer keys. KGPractica puts the original files back straight away.

- KGPractica's saved time changed to open a module before its date. The work done in that module is cleared, and the module opens empty on its date. Work in other modules is not affected.

The other flags have these effects:

- **Assessment results from the affected period are void and must be retaken.** The affected period runs from your last clean submission to the moment of detection. Results from before then are kept.
- **XP earned in that period is frozen:** it is shown struck through and not counted.
- **The flag is permanent.** It appears on Home and in **Settings → Profile & GitHub**, and it is included in your submissions. Restoring an old copy of your progress doesn't remove it: the flag is in your fork, so KGPractica brings it back, and records the restore as well.

Everything else you have done is kept, and nothing is deleted.

These are **never** flags: syncing your fork with the course, editing files outside `submissions/`, using a second computer, reinstalling, a wrong clock, closing the app during a timed assessment, or a submission interrupted by a lost connection.

## What this can and can't do

These checks are **tamper-evident, not tamper-proof**. KGPractica can notice many changes, but it cannot prevent them, because your computer and your data are under your control:

- Changes made before KGPractica first checked cannot be detected.
- A determined person can forge the links between records.
- The course's answer keys are on your computer, so they can be read.

Your trainer decides what any of this means for you. Important assessments may also include supervised tests, oral checks or live demonstrations.
