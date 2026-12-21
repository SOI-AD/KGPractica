# 0038 · The verified course catalogue

Accepted. A course is **Verified** only when the public repository `SOI-AD/course-catalogue` lists its exact commit. This needs no server and keeps learning available offline.

## Publishing

- The app creates each course from the template repository `SOI-AD/kgpractica-course-template` with GitHub's template feature. **It is not a fork**: in KGPractica a fork is a student's copy, and Teach and organization analytics skip courses that are forks.
- KGPractica uploads exactly the files the teacher previewed, tags the version, and opens a catalogue pull request with one file per course: repository id and name, version, commit, content hash, creator id and status.
- Automatic checks validate that commit. An SOI-AD owner other than the author approves it. Every SOI-AD owner is an overall admin, and the rule cannot be bypassed.
- An update is a new version and commit, and goes through the same review. Published learner-facing ids are kept.

## In the app

- **Verified:** the installed commit is listed. A moved tag or later edit is a different commit, so it is not verified.
- **Not verified:** not listed. The course still opens after a clear warning.
- **Withdrawn:** an owner withdrew it. Existing work and progress are kept; new installs are warned.
- Offline, the last saved catalogue and its date are used. A missing or damaged catalogue never blocks learning and never shows a course as verified.

## Roles

- Teachers edit, preview, submit and archive their own courses, and can delete unpublished drafts on their computer.
- Owners approve, withdraw and archive any course. This does not unlock encrypted student work (ADR-0012, ADR-0030).
- The app never deletes a repository or asks for `delete_repo`.

## Limits

- Owners control the organization's GitHub settings, so verification is only as trustworthy as they are.
- SOI-AD is on GitHub's Free plan. Protection therefore sits on the public catalogue repository rather than on every course repository.
- Members can currently delete SOI-AD repositories. An owner must turn that off.
- Verified means reviewed, not proven correct.
