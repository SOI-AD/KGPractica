# 0052 · Continuing in the teacher's own Claude Code or Codex

Accepted. Amends ADR-0037. ADR-0053 changes where the buttons are and what they are called. ADR-0054 passes the instruction to the program, which replaces the pasting described below. Teachers with a Claude or ChatGPT plan want to use it for writing courses.

ADR-0037 planned to run these programs hidden, with KGPractica sending the prompts and reading the answers. Read on 2026-12-25, Anthropic's legal page does not permit third-party developers to route requests through plan credentials on behalf of their users, and OpenAI recommends API keys for automation. So this is not built for subscriptions unless a provider agrees in writing.

- **Continue in Claude Code / Continue in Codex** copies the instruction for the next step and opens the installed, unmodified program in a window of its own, in the course's folder. The teacher pastes, watches and answers its questions. This is the program's ordinary use by its own user.
- The lesson plan can be written in KGPractica without Gemini. It is saved before the program opens, so the program reads what the teacher sees, and the teacher first confirms that it has no student data.
- KGPractica passes no prompt, sets no option, reads no output, and never sees the sign-in. The template's `AGENTS.md` and `CLAUDE.md` guide the program.
- The buttons appear with the next step, with what the check found, and with a text box for a change, also when Gemini is connected. Without a program, a link opens the provider's own installation page. KGPractica installs nothing.
- The program is started by its full path, from the known install locations and then from absolute PATH entries, so a file in a course's folder can never be started instead. There is no shell on Windows, except that npm's `.cmd` launchers need one; on Linux it opens in the installed terminal.
- It is refused while Gemini writes the same course, because two writers would overwrite each other.
- What the program wrote is read when the teacher comes back to the window. It passes the same check, preview, Submit and approval as everything else.

## Limits

- These programs have their own file, command and web access, which the teacher allows or refuses in the program. KGPractica does not limit them, unlike the built-in writer.
- There is no progress in KGPractica, and their tokens are not in the course's record.
- Claude Code is not part of Claude's free plan. Which ChatGPT plans include Codex can change.
- Neither provider's pages say anything about an app opening their program for its user. If one objects, the buttons go and the copied instruction stays.
- Not yet tried on Linux.
