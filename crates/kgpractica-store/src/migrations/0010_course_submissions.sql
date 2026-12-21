-- The last version of a course that was sent for approval (ADR-0044). GitHub has the history.
ALTER TABLE authored_courses ADD COLUMN sent_repository TEXT;
ALTER TABLE authored_courses ADD COLUMN sent_version TEXT;
ALTER TABLE authored_courses ADD COLUMN sent_request INTEGER;
