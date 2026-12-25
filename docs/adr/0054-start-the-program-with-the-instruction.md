# 0054 · Starting the teacher's program with the instruction

Accepted. Amends ADR-0052, which opened Claude Code or Codex empty and asked the teacher to paste. In use, it looked as if nothing had happened.

- The button opens the program with the instruction as its first message, the documented `claude "query"` and `codex [PROMPT]`. The text is the one the course page shows. No option is set, so the program still asks about trusting the folder, signing in and changing files as it is set up to.
- The rest of ADR-0052 stands: the installed, unmodified program, in its own window, only after the teacher's click, with its own sign-in. KGPractica reads no output and sends no further message.
- The text is one process argument, never a shell line. It is not passed when it starts with `-`, is longer than 15,000 bytes, or the program is npm's `.cmd` launcher on Windows, where a shell would read it. Then the program opens empty and the page says to paste. The instruction is copied in every case.

## The providers' pages

Read on 2026-12-25. Both document a first message for an interactive session. Anthropic also documents links with which other apps fill in, but do not send, a prompt. Anthropic does not permit routing requests through plan credentials on behalf of users; here the teacher's own program makes its own requests. Neither provider says anything about an app starting its program with a message for its user. If one objects, this goes back to pasting.

## Limits

- Not yet tried on Linux, where the terminal passes the text on.
