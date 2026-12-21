-- How far the learner has read each lesson (ADR-0039). A personal marker: it never affects XP,
-- mastery, unlocking or submissions. `sections` holds the ids of finished sections and
-- `section_count` how many the lesson had when it was last read. `completed_at` is NULL until
-- the learner marks the lesson as complete, and again after an undo.
CREATE TABLE lesson_reading (
    content_id TEXT NOT NULL,
    module_id TEXT NOT NULL,
    sections TEXT NOT NULL CHECK (json_valid(sections)),
    section_count INTEGER NOT NULL CHECK (section_count >= 0),
    last_section TEXT,
    completed_at TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (content_id, module_id)
) STRICT;

CREATE TRIGGER no_delete_lesson_reading BEFORE DELETE ON lesson_reading BEGIN SELECT RAISE(ABORT, 'rows are never deleted'); END;
