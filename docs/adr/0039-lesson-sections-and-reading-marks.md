# 0039 · Lessons one section at a time, and Mark as complete

Accepted. A whole lesson on one page is too long to take in, and learners had no way to note that they had read it.

## Sections

- A lesson is split at its level-2 (`##`) headings. Text before the first one belongs to the first section. Existing courses need no change.
- One section is shown at a time by default. The whole lesson stays available.
- Heading ids, and links to them, are the same in both views. Link and footnote definitions work in every section.
- Arrow keys turn the page only while the page itself or its navigation has the focus, never inside an editor, a visualization or a form.

## Reading marks

- **Next** ticks the section just read. **Mark lesson as complete** ticks the lesson, and can be undone.
- Marks are saved in SQLite (`lesson_reading`, one row per lesson), with the section to reopen. An undo clears a value; rows are never deleted.
- Section ids come from headings. If a course update renames a heading, that section's tick is dropped. A lesson marked complete stays complete.
- A failed save is reported and the tick is taken back. A failed read does not stop the lesson from opening.

## What a mark does not do

Clicking a button does not prove learning (ADR-0007). A mark gives no XP and does not affect mastery, unlocking or checkpoints. It is not in the submission snapshot, so trainers do not see it. It only changes what the app suggests: after a lesson is marked complete, the first level is offered instead of the lesson.
