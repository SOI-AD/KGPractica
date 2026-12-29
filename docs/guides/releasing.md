# Releasing KGPractica

Releases are built by `.github/workflows/release.yml` when a maintainer pushes a `v*` tag. The workflow produces a **draft** GitHub Release with signed installers and signed updater metadata (`latest.json`). Nothing reaches learners until a maintainer publishes the draft.

## One-time setup

1. **Updater signing key.** Run `npm run tauri signer generate -- -w kgpractica-updater.key` on a trusted machine and choose a password. Never commit the key file; keep an offline backup. Losing it means installed apps can no longer verify updates.
2. **Protected environment.** In the GitHub repository: Settings → Environments → New environment `release`. Require a reviewer and allow only `v*` tags to deploy. Pull requests never run in it.
3. **Environment secrets** (private):
   - `TAURI_SIGNING_PRIVATE_KEY`: the contents of `kgpractica-updater.key`.
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: its password.
4. **Environment variables** (public, compiled into the app):
   - `KGPRACTICA_UPDATER_PUBLIC_KEY`: the public key from step 1 (`kgpractica-updater.key.pub`).
   - `KGPRACTICA_GITHUB_CLIENT_ID`: the GitHub OAuth App client id ([how to register it](github-oauth-app.md)). Required: without it, setup cannot finish (ADR-0019).
   - `KGPRACTICA_RUNTIME_PACK_PUBLIC_KEY`: the runtime pack index key.

The update address is derived from the repository: `https://github.com/<owner>/<repo>/releases/latest/download/latest.json`. It always points at the newest *published* release.

## Making a release

1. Set the same version in `package.json`, `src-tauri/tauri.conf.json` and the root `Cargo.toml` (`[workspace.package]`). Merge to `main` with CI green.
2. Tag the merge commit and push the tag: `git tag v0.2.0 && git push origin v0.2.0`.
3. The workflow runs:
   - checks that the tag matches every version field;
   - runs the tests;
   - builds Windows (NSIS and MSI) and Linux (AppImage and deb) in the `release` environment (macOS is not supported, ADR-0028);
   - signs the updater artifacts and creates the draft release;
   - runs the smoke test on Windows and Linux in a separate job without access to the secrets. The smoke test launches the built app, waits for the Welcome screen, and checks that the Git check works over IPC. On Windows the script launches the app with an isolated WebView2 profile and a temporary loopback debugging port, then attaches the matching Microsoft Edge WebDriver; Linux uses `tauri-driver` with WebKitWebDriver. No debug settings are added to the shipped app. The job is the reusable `smoke.yml` workflow. If it fails, fix the script and retry it without a new tag: Actions → Smoke test → Run workflow, giving the Release run's id (the number in its URL; its binaries are kept for 7 days). On failure the script prints diagnostics: whether the app stays running on its own, the app data folder, the last lines of `kgpractica.log`, and the WebView2 data folder.
4. Approve the `release` environment when asked, and wait for all jobs to pass.
5. Do the manual checks below, write the release notes in the draft, then **publish** it. Release notes are shown to learners as plain text.

## Manual checks before publishing

**Upgrade from the previous release** (at least on Windows; ideally on Linux too):

- [ ] Install the previous published release, install a course, complete activities, start and finish an assessment, and submit once.
- [ ] Start the previous release (0.7.0 or later) online: the "A new version of KGPractica is ready" dialog appears by itself, with the notes (ADR-0050). Later closes it; it asks again at the next start.
- [ ] Settings → App updates → Check: the new version is offered, with its notes.
- [ ] Install and restart: the app reopens on the new version.
- [ ] Home shows the same XP and progress; Achievements and Submissions are unchanged; Settings → Help and diagnostics shows the attempt log intact and no integrity flags.
- [ ] Start an assessment, then check that installing the app update is refused until it is finished.

**New in 0.8.2** (upgrade from 0.8.1). No migrations, no native changes.

- [ ] Start 0.8.1 online after 0.8.2 is published: it offers the update by itself; Install and restart reopens on 0.8.2 with the same XP and answers.
- [ ] Teach → a course with protected submissions: the gradebook loads, and Refresh is faster than the first load and still shows newly sent work.
- [ ] A lesson with a Python example → Try it, wait a few seconds, Run: the output appears without a long "Starting Python…".

**New in 0.8.1** (upgrade from 0.8.0). No migrations, no native changes.

- [ ] Start 0.8.0 online after 0.8.1 is published: it offers the update by itself; Install and restart reopens on 0.8.1 with the same XP and answers.
- [ ] Teach → a course → Submit: the choices under "When modules open" are readable, and without a schedule the Submit button is visible without scrolling. With a schedule, the dates stand beside the settings in a wide window and below them in a narrow one.

**New in 0.8.0** (upgrade from 0.7.3). Migration 0012 runs on first start.

- [ ] Start 0.7.3 online after 0.8.0 is published: it offers the update by itself; Install and restart reopens on 0.8.0 with the same XP and answers.
- [ ] A course with a schedule opens its first module online, and shows when the next one opens (ADR-0060).
- [ ] Setting the computer's date forward opens no module. Setting it back changes nothing either (ADR-0061).
- [ ] Offline, the open modules of a scheduled course still work.
- [ ] A course without a schedule opens its modules as before.
- [ ] In a course with extra practice, a missed skill brings an exercise marked "Personalized to you", which earns no XP (ADR-0058).
- [ ] Teach → Submit has the schedule form, and saving it raises the course's minimum version to 0.8.0.

**New in 0.7.3** (upgrade from 0.7.2). No migrations.

- [ ] Start 0.7.2 online after 0.7.3 is published: it offers the update by itself; Install and restart reopens on 0.7.3 with the same XP and answers.
- [ ] Home, Course, a lesson, a task and a checkpoint show raised panels and buttons, and sunken inputs and locked levels (ADR-0059), in light, dark and high contrast. Nothing has moved.
- [ ] The same pages look right on Linux.

**New in 0.7.2** (upgrade from 0.7.1). No migrations.

- [ ] Start 0.7.1 online after 0.7.2 is published: it offers the update by itself; Install and restart reopens on 0.7.2 with the same XP and answers.
- [ ] Run a Python program that asks for input and leave some unread, then submit a right answer to another input task: it is marked right.
- [ ] A course with a living picture shows and moves it (ADR-0055).
- [ ] Teach → a course: Change the AI, open Claude Code or Codex, and it starts with the instructions (ADR-0054).
- [ ] Check my course tries the solutions of the coding tasks (ADR-0051), and Ask for a change offers All modules.

**New in 0.7.1** (upgrade from 0.7.0). No migrations, no native changes.

- [ ] Start 0.7.0 online after 0.7.1 is published: it asks "A new version of KGPractica is ready" by itself (ADR-0050); Install and restart reopens on 0.7.1.
- [ ] In a checkpoint, pick an option, go to the next question and back: the choice is still there and the question shows as answered, with no Save button. Type an answer and press Finish at once: the confirm counts it as answered.
- [ ] A Predict the output level and a checkpoint question with code show Copy but no Try it.

**New in 0.7.0** (upgrade from 0.6.1). A new look only (ADR-0047): no migrations, no native changes.

- [ ] The app opens in the new look: navy top bar, Anek Latin text (titles wide, numbers narrow). If the text falls back to a plain system font, the bundled font did not load.
- [ ] Home, Course, a level, a lesson and a checkpoint show the same progress, XP and answers as before the update.
- [ ] Settings → Display: Dark, and then High contrast, keep every screen readable. The red "current" marks and the marigold goal block are visible in both.
- [ ] Tab through Home and a level: every focused control shows a clear outline.
- [ ] Teach: the navy bar runs the full window width, with the red-keyline "Teach" label.

**New in 0.6.0** (upgrade from 0.5.0, the last published release; 0.5.1 was never published). Migrations 0008–0010 run on first start.

- [ ] A course lesson that was half read before the update opens one section at a time, with Mark as complete (ADR-0039); earlier progress and XP are unchanged.
- [ ] A course that uses Try it panels shows them and they respond (ADR-0040).
- [ ] The course page says whether the installed version is verified by SOI-AD; updating to an unverified version shows the warning first (ADR-0038).
- [ ] A trainer who signed in on 0.5.0 opens Teach: GitHub asks once more, now also to read their organizations (`read:org`, added in the unpublished 0.5.1), and the organization's courses then appear.
- [ ] Teach → Create a course: save the template to a new folder, Check my course, and Preview: the preview opens in its own window, and closing it leaves the real progress untouched (ADR-0043).
- [ ] Teach → AI key: save a Gemini key, restart the app, and the key is still saved (Windows Credential Manager; on Linux the Secret Service keyring). Remove it again. The key never appears in the log or in Settings → Help and diagnostics (ADR-0045).
- [ ] Write a small course with AI: progress shows while it writes, the token record appears, and stopping and starting again continues where it stopped.
- [ ] Teach → Approvals: an SOI-AD owner sees the button and the waiting list; an account that is not an owner does not (ADR-0046). Approve or Submit for real only with a test course agreed by the owners.

## If something goes wrong

- **A bad build is still a draft:** delete the draft release and the tag, fix the problem, and tag again.
- **A bad release is published:** publish a fixed, higher version. Never re-use a version number. Never publish an older build as "latest": the app refuses downgrades and requires the signed version to match.
- **The signing key leaked:** generate a new key and release a version signed with the old key whose build contains the new public key. Every later release is signed with the new key.
