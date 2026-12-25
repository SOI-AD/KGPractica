# 0037 · Creating courses with AI in Teach

Accepted. Teachers describe a course in Teach, an AI writes a draft, and KGPractica checks, previews and submits it (ADR-0038). Learning, grading and existing courses do not change, and the app stays fully usable without any AI.

## The AI returns files as data

Every provider works the same way: KGPractica sends the instructions, the approved outline and the teacher's material, and receives `{ files: [{ path, content }], notes }` checked against a JSON Schema. The AI gets no file, command, web or GitHub access. KGPractica validates each path and size, then writes the draft itself.

- Lesson plans and AI answers are untrusted input. Hidden instructions in a document can only affect draft text, which still has to pass the checks, the teacher's preview and an owner's approval.
- An answer may only name allowed text file types inside the course folder. It can never write `submissions/`, `.github/`, `trainers.json` or trainer keys; KGPractica adds those from the template.
- Work is saved after each module, so a usage limit or lost connection resumes there. A teacher can change provider midway.

## Providers

- **Gemini API key** is the default, because staff receive keys with credits. Rust calls `generativelanguage.googleapis.com` directly and nothing is installed. The key is stored in the OS credential store, never in SQLite, a course or a log. The teacher types it into a password field once; the webview never gets it back (ADR-0045). Each teacher has their own key; the app never ships or shares one.
- **Amended by ADR-0052:** Claude and ChatGPT plans are used only in the teacher's own open program, not hidden as described next.
- **Claude, ChatGPT, Antigravity and OpenCode** run through the provider's own unmodified program on the teacher's computer. Sign-in happens only in that program. KGPractica never reads, stores or forwards those credentials, as the providers' terms require.
- Programs are found at known install locations, started without a shell, with fixed arguments, a time limit and an empty working folder. Prompts go through standard input. The child process never receives a GitHub token.
- Installing a missing program needs the teacher's click and uses the provider's official package.
- Other tools can use **Export AI kit** and **Import draft**. Imported drafts pass the same checks.

## Evidence (Windows, 2026-12-21)

- Claude Code 2.1.353 with `--restricted --strict-mcp-config --tools "" --json-schema` returned a valid lesson file, had no usable tool, and wrote nothing.
- Codex 0.177.1 with a read-only sandbox, shell and web search disabled, and `--output-schema` returned a valid file. Reading outside the folder and opening a website both failed. It still listed account connectors unless those features were also disabled, so they must be.
- Letting Codex edit the folder itself was rejected: unattended writes were refused while web access still worked.
- Not tested yet: the Gemini API (needs a key), Antigravity and OpenCode (not installed), and Linux. A provider is not offered until its own isolation test passes.

## Privacy and quality

Before sending, Teach names the provider and lists what will be sent. Teachers confirm that it contains no student data or confidential papers. The validator checks structure, not truth: a teacher must open every module and an owner must approve before a course is verified.
