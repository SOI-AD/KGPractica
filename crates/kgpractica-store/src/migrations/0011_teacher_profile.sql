-- Teachers set up the app too (ADR-0048). Each details row now says who it is for: a student
-- (register number) or a teacher (6-digit employee ID, kept in the same column, and a
-- department). Existing rows are students. The table stays append-only.
ALTER TABLE student_profile ADD COLUMN role TEXT NOT NULL DEFAULT 'student'
    CHECK (role IN ('student', 'teacher'));
ALTER TABLE student_profile ADD COLUMN department TEXT
    CHECK (department IS NULL OR length(department) BETWEEN 1 AND 60);
