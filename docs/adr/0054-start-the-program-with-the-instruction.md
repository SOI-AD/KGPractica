# 0054 · Starting the teacher's program with the instruction

Accepted. Amends ADR-0052, which opened Claude Code or Codex empty and asked the teacher to paste. In use, it looked as if nothing had happened.

- The button opens the program with the instruction as its first message, the documented `claude "query"` and `codex [PROMPT]`. The text is the one the course page shows. No option is set, so the program still asks about trusting the folder, signing in and changing files as it is set up to.
- The rest of ADR-0052 stands: the installed, unmodified program, in its own window, only after the teacher's click, with its own sign-in. KGPractica reads no output and sends no further message.
- The text is one process argument, never a shell line. It is not passed when it starts with `-`, is longer than 15,000 bytes, or the program is npm's `.cmd` launcher on Windows, where a shell would read it. Then the program opens empty and the page says to paste. The instruction is copied in every case.

## One trip to the other window

Asking for each module separately sent the teacher to the other window and back for every one.

- With a program or another tool, the main button after the outline asks for all modules and the finish in one message. One module at a time is the second button. With Gemini, which works on the page itself, it stays the other way round.
- While the work is out, the page looks at the course's folder every three seconds and shows each finished module by itself. A module counts as finished when its `module.json` exists, which the template writes last. Nothing of the program is read.
- Gemini is offered first and described as the easiest to start with, because it needs no second window.

## The providers' pages

Read on 2026-12-25. Both document a first message for an interactive session. Anthropic also documents links with which other apps fill in, but do not send, a prompt. Anthropic does not permit routing requests through plan credentials on behalf of users; here the teacher's own program makes its own requests. Neither provider says anything about an app starting its program with a message for its user. If one objects, this goes back to pasting.

## Limits

- Not yet tried on Linux, where the terminal passes the text on.
