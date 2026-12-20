# Publishing course updates

Learners choose when to update a course: in KGPractica, **Settings → Course content → Check for updates**. The app downloads the new version, validates it, and shows the learner what changes before anything is installed, including any trainer keys added to or removed from `trainer_recipients`. Their progress, answers and submissions are never changed by an update, and they can go back to the version they had.

## Release with tags

Learners who installed from a release tag (for example `v1.0.0`) are offered newer tags, newest first, ordered by version number (`v1.10.0` comes after `v1.9.0`). Raise `content_version` in `manifest.json` with each release: the learner sees it as "Version 1.0.0 → 1.1.0".

Learners who installed from a branch are told when the branch has new commits. Tags are better: every learner on `v1.1.0` sees exactly the same course.

### Get told when a release isn't usable

Copy [`docs/course-authoring/validate-course.yml`](../course-authoring/validate-course.yml) into the course repository as `.github/workflows/course-check.yml`. Every push is then validated, and each release tag is checked before learners rely on it. If a check fails, GitHub emails whoever pushed (with the default notification settings) and the run's summary says what to fix:

- **The tag doesn't match `content_version`.** Tag `v1.1.0` for `"content_version": "1.1.0"`.
- **The course needs a KGPractica that isn't published yet.** New learners get the newest tag by default and would see an error. Publish the app first, then tag the course.
- **A higher-numbered tag exists**, for example a stray `v2.0.0`, so learners are still offered that one first.

Pushes to `main` are validated too, but only warned about while the app they need is unpublished. The check never changes or deletes a tag: delete a bad one yourself (`git push --delete origin v2.0.0`), then tag again.

## What learners see

| Your change | Shown as | Learner's progress |
|---|---|---|
| New module or activity | New | Starts unattempted |
| Edited lesson text | Updated lesson | Unchanged |
| Edited activity, same `id` and `version` | Updated activity | Earlier attempts and passes still count |
| Activity removed | No longer in the course | Attempts and XP kept |
| Same `id`, higher `version` | No longer in the course, and new | Earlier attempts still count, with a note on the activity; passing again earns no second XP |

Keep `id`s stable. Renaming an id makes the activity count as removed plus new.

## What is refused

An update the app can't use is refused, and the learner keeps their current version. This covers:

- content that fails validation (run `kgpractica-validate` in your CI first);
- content needing a newer app (`minimum_app_version`) or a feature the app lacks;
- a different `content_id`;
- a top-level `submissions/` folder.

A learner can't update while an assessment is open.
