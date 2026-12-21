-- Courses a teacher is writing (ADR-0043). The files stay in the folder the teacher chose; this
-- is only the list. "Remove from list" sets `hidden_at`; rows and files are never deleted.
CREATE TABLE authored_courses (
    id TEXT PRIMARY KEY,
    folder TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    hidden_at TEXT
) STRICT;

CREATE TRIGGER no_delete_authored_courses BEFORE DELETE ON authored_courses BEGIN SELECT RAISE(ABORT, 'rows are never deleted'); END;
