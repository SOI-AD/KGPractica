# 0050 · Ask to update when the app starts

Accepted. Changes the app-update default from Phase 10.2.

Until now KGPractica looked for a new version only when the learner pressed Check in Settings, or after they turned on a startup check that was off by default. Most learners never did, so classes ran on old versions with fixes they didn't have.

- **The check.** At every start KGPractica asks the release server whether a newer signed version exists. It is on unless the learner turns it off in Settings → App updates. The choice is saved under a new key, so the `auto_check: false` that earlier versions saved by default does not keep it off; someone who had turned it off on purpose is asked once more, and can turn it off again. Offline, the check fails quietly and learning goes on.
- **The prompt.** If a newer version exists, a dialog says so, with its release notes as plain text: **Install and restart** or **Later**. Later asks again at the next start; the Home footer and Settings keep showing the update meanwhile. The dialog waits while a checkpoint or the placement test is open, and installing stays refused during an assessment, as before. It shows on every screen, Teach included, but not in a teacher's preview window (ADR-0043).
- **Not forced.** Nothing installs by itself, and an old version keeps working. Blocking an old version would need a server to say which versions are allowed, and would stop learners who are offline; both go against the product invariants (offline-first, no hosted backend). A trainer who needs one version for a class can say so; the version is shown in Settings.
- **Unchanged.** Updates are signed and verified before they install (minisign key built into the app), only GitHub release addresses are allowed, and an update never changes progress, answers or courses.

This takes effect from the first version that has it. Learners on an earlier version install that one themselves; every version after it is offered at start.
