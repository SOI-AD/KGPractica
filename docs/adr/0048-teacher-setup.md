# 0048 · Teachers set up the app too

Accepted. Amends ADR-0021 (who the learner is) and ADR-0034 (finding a co-trainer).

Teachers were asked for a register number during setup, which they don't have, and every student saw a link to Teach that wasn't meant for them.

- **About you** first asks **Who is using this computer?**, with the choices **A student** and **A teacher**. A student gives their name and register number, as before. A teacher gives their name, their **employee ID** and their **department**.
- The employee ID is exactly six digits, like `902209`; spaces are dropped. A wrong one gets "Your employee ID has 6 digits, like 902209." next to the field. The department is chosen from a list set for the institution (in `services/profile.rs`, like the register-number format), or typed after choosing **Other**. A typed department has at most 60 characters: letters, numbers, spaces and `& . - ( )`.
- **Storage.** Migration 0011 adds `role` (`student` or `teacher`, default `student`) and `department` to the append-only `student_profile` table. A teacher's employee ID goes in `register_number`. Existing rows are students. A correction or a change of role adds a row; no row is changed or deleted.
- **Teach is shown only to teachers.** A student sees no Teach link in setup or in the top bar. Settings → Your details has **I am a teacher**. Turning it on asks for the employee ID and department; turning it off asks for the register number again, so an employee ID is never used as a register number. The role is a setting on this computer, not a permission: anyone can turn it on, and Teach still decides access from the GitHub account, as before.
- **Teachers can learn.** A teacher can still add a course. Their copy is named `<employee ID>_<project code>`, and `submissions/student.json` includes `role` and `department` (`schemas/student.schema.json`). The gradebook marks the row **Teacher**, and the CSV has a Role column.
- **Where a teacher's details are shown**, the name and department only, never the employee ID:
  - in the Teach bar;
  - in a course sent for approval: the request text says "Sent by <name>, <department>." and carries the same details in a hidden comment. Approvals reads them back and checks them again, as with the AI totals (ADR-0045);
  - with the teaching key (**Let course owners find me**): `teacher.json` in the teacher's public `kgpractica-keys` repository. A course owner who looks up a co-trainer sees the name and department, checked as untrusted input.
- All of this comes from the teacher's own machine, so it can be edited, like everything a learner sends. It tells people who is who. It isn't proof of anything.

Tests: the migration and the role check in the table; the employee-ID and department checks; both setup paths; turning the switch on and off; Teach shown only to teachers; the sender note and `teacher.json` (written once, refused when malformed, never containing the employee ID); a submission after a change of role.
