-- Time confirmed by GitHub (ADR-0061). The computer's clock never opens a scheduled module.
-- The newest row counts; a row later than GitHub's present time was not written by KGPractica.
CREATE TABLE time_checks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    server_at TEXT NOT NULL
) STRICT;

-- GitHub's time when a scheduled course was first checked: its start when each learner joins.
CREATE TABLE course_joins (
    content_id TEXT PRIMARY KEY,
    server_at TEXT NOT NULL
) STRICT;

CREATE TRIGGER no_delete_time_checks BEFORE DELETE ON time_checks BEGIN SELECT RAISE(ABORT, 'rows are never deleted'); END;
CREATE TRIGGER no_update_time_checks BEFORE UPDATE ON time_checks BEGIN SELECT RAISE(ABORT, 'record rows are append-only'); END;
CREATE TRIGGER no_delete_course_joins BEFORE DELETE ON course_joins BEGIN SELECT RAISE(ABORT, 'rows are never deleted'); END;
CREATE TRIGGER no_update_course_joins BEFORE UPDATE ON course_joins BEGIN SELECT RAISE(ABORT, 'record rows are append-only'); END;
