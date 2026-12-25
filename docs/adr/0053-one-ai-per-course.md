# 0053 · One AI per course, asked once

Accepted. Amends ADR-0052. Gemini, Claude Code, Codex and "another AI tool" had become separate buttons at every stage of a course, and the same two buttons could appear twice on one screen with different effects.

- **Which AI writes this course?** is asked once, when the course page needs an AI for the first time. The choices are Gemini (inside KGPractica), Claude Code, Codex, or another tool that gets the instructions by copy. Each says what it is, what it needs, and whether it is on this computer.
- Every stage then has one button for the next step, named by its result: "Write “Loops” in Codex", "Send this change to Claude Code", "Fix these in Codex". ADR-0052's "Continue in …" buttons are gone; what they do has not changed.
- The choice can be changed on the course page and in **Settings → Creating courses**, which teachers see. Settings also holds the usual choice for new courses ("Ask me for each course" at first), the choice of every course in progress, and the Gemini key and model.
- It is stored in the SQLite `settings` table, as `ai_writer` and `ai_writer:<course>`. No migration is needed. It is not written to the course's folder, because it belongs to this computer.
- A program that is not installed does not block the course: the same button copies the instructions instead, beside a link to the provider's installation page.
- Work given to a program stays in sight on the course page, with the text to paste, until the course's files show something new or the teacher closes it. KGPractica still sees nothing of the program itself, so it says "Nothing finished yet" and never that the program is working.

## The lesson plan

- The first stage is a form: the pasted plan first, then five questions, the rest under "More details". The file is still the template's `authoring/brief.md`, so every AI tool reads the same thing. Lines the form does not know are kept under "Anything else".
- It is saved a second after the typing stops, before anything reads it, and on leaving the page. These saves keep no copy under `authoring/history/`; the AI's changes still do.

## Reading before the preview

A written module can be read on the Modules stage, as text through the lesson renderer (no raw HTML). `get_draft_lesson` accepts only a module of the course's outline. Pictures and interactive parts are named there and shown in the preview.
