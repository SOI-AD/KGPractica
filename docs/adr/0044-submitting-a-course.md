# 0044 · Submitting a course for approval

Accepted. Implements the publishing part of ADR-0038 for courses made in Teach (ADR-0043).

- **Submit** first runs the check. A course with anything that must be fixed is not sent.
- The teacher sees the public address, whether it is a new course or an update, and who first published it when that is somebody else. They confirm that they went through every module and that nothing private is in it.
- KGPractica creates `SOI-AD/<content id>-course` and pushes the files of `course/` to `main` together with the tag `v<version>`. GitHub takes both or neither, and nothing is forced.
- **Amends ADR-0038:** the course repository is created empty instead of from the template repository, because the template now also holds instructions and private notes that must not be published.
- **`.github/` is not sent.** The app's GitHub sign-in may not write workflow files, and asking for that permission would let it change any workflow of the teacher. The catalogue check already validates every submitted commit.
- Hidden files, links, `authoring/`, `submissions/` and `trainers.json` are never sent. On an update, hidden files and `trainers.json` that are already on GitHub are kept.
- **Student work stays readable:** KGPractica adds the SOI-AD key and the teacher's key to a new course and turns protection on. Without both keys nothing is created. When SOI-AD has not published its key, the teacher is told to ask an owner, not to try again. An update keeps the keys that are on GitHub, so sharing (ADR-0034) is not undone.
- **A sent version never changes.** A correction gets the next free version number, which only the published copy records. The teacher can choose a higher number in `manifest.json`.
- The request goes from the teacher's own copy of the catalogue, so teachers need no write access to the approved list. A new version closes the teacher's older request for the same course.
- **Every step first looks at what GitHub already has.** After a lost connection, Submit again continues and creates nothing twice.
- An owner who can write to every repository is still told when a course is somebody else's.
- Teach shows whether a request waits, failed the automatic check, needs changes, was approved or was declined. Owners approve in Teach → Approvals (ADR-0046) or on GitHub.

## Limits

- Course files are public from the moment they are sent, before approval. They open as "Not verified" until then.
- Students of an existing course are offered an update as soon as it is sent, because updates follow version tags. This is a product decision (2026-12-21): unverified versions are not held back. The student is warned before the update and on the course page.
- GitHub can hold back the automatic check of a person's first request until an owner allows it to run.
- The catalogue check uses the newest published KGPractica. A course that needs a newer one fails until that version is published.
