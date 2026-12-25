# 0045 · Writing a course with Gemini in Teach

Accepted. Builds the first provider of ADR-0037 into Teach → Create (ADR-0043). It has to work with a free Gemini key, whose limits per minute and per day are low, and with small models.

## Small steps, continued from the files

- A job works through the template's own steps (ADR-0042): the outline, then tasks, lesson and learn cards of each module. Each step is one request with only the files it needs.
- What is missing is read from the course's folder. There is no job database, so work continues after a used-up limit, a lost connection, Stop or a restart. Another AI tool may also have written a part.
- The teacher approves the outline before modules are written. After that only single modules can change.
- KGPractica writes `course.json`, `manifest.json`, the README and the changelog itself. They follow from the outline and the modules, so asking an AI would only cost requests and add mistakes.
- One job runs at a time. A limit per minute is waited out; a limit per day ends the job with an explanation.

## Showing that it works

A free model can think for minutes before it sends the first word, and a still screen looks broken. So the progress card shows:

- every part of the job as a bar, the part being written, and the time spent on it and on the whole job;
- what is happening now: the request is sent, the model thinks, or it writes file 2 and its name. For models that say they think, KGPractica asks Gemini for short thought summaries (`includeThoughts`). These are not part of the answer. Only their first line is shown, as plain text of at most 80 characters, because it comes from the AI. If Google refuses the setting, the request is sent again without it;
- a beating dot while answers arrive, which rests and gets a note when nothing has come for 2 minutes;
- how many mistakes the AI is correcting on a second or third try.

"Stop after this part" saves the part being written first. "Stop now" throws it away. Screen readers hear the step and once a minute that the AI is still writing.

While modules are written, the outline's modules stay listed as written, being written now, later in this job, or not yet. Before "Write everything that is left" the teacher sees how many modules, requests and minutes that is.

The job is also shown on the taskbar button of the main window, and the button asks for attention when the job ends while the teacher is in another program. Rust drives this, so the webview gets no window permission.

A failed job says in one sentence what happened, with "Try again" (the same request) and "Choose another model". The AI's remaining mistakes are folded under "What was wrong". After the day's limit the teacher sees when it starts again in their own time.

## Tokens

- Each request's tokens come from Google's `usageMetadata`: sent, read from Google's cache, thinking, and written. They go into `authoring/usage.json` in the course's folder with the time, model, part, try and outcome (saved, had mistakes, or lost). `authoring/` is never published (ADR-0044). Nothing of the course's text is kept there; a try with mistakes keeps the first five of the check's messages, at most 300 characters each, so the instructions behind frequent mistakes can be improved.
- **Submit** writes the course's totals into the approval request: one sentence for people, and the totals by kind of part as JSON in an HTML comment (`<!-- kgpractica-ai-usage … -->`) for the owners' page. No text of the course and no single requests leave the computer; the Submit dialog says so. The author can edit the request's text, so owners see reported numbers, not proof. A course written with another tool says "not recorded".
- The progress card counts the job's tokens; the page shows the course's tokens by part, today's, the share spent on answers with mistakes or lost answers, and how much Google read from its cache.
- Every request begins with the same instructions and then the same guides for the same kind of part, so Google can serve that beginning from its cache. A retry repeats the first request and adds the answer and its mistakes at the end, for the same reason.
- The record shows which parts need corrections most often. Those instructions are improved first, because a correction costs a whole extra request; cutting instructions or thinking would save less and lower the quality.
- Thinking is set per part. The outline, the tasks, corrections and changes think fully. The first try of a lesson and of its cards, which are mostly prose, asks for less thinking: `thinkingLevel: low` for Gemini 3, a budget of 1024 thinking tokens for Gemini 2.5, and nothing for other models. A try after mistakes thinks fully again, so the saving cannot lower what is saved. If Google refuses the setting, the request is sent again without it; a refused request uses no tokens. The record marks the light tries (`light`), so the saving can be compared with the number of corrections.
- A module's step gets a focused outline: that module in full, the other modules by id, title, order and objectives only, and only that module's syllabus topics and placement questions, without indentation. The steps only read their own module. In the first real course (six modules, free key) the outline was 61 KB of every 32,000-token request and Google's cache served nothing, so this saves about 12,000 tokens a request. A change sees the whole outline, because it may rewrite it.
- Not done, because they would lower quality or do not fit: a smaller model for some parts, repairing broken answers locally (the answer schema already makes Google return valid JSON), and Google's batch mode (answers can take up to a day, without progress, and each part waits for the one before).

## An answer is checked before it is saved

- The answer is JSON with files. Each step has a fixed list of places and file types it may write; everything else is dropped. Links in the folder are refused.
- The new files go into a temporary copy, where the validator that students' apps use checks them. Tasks, types and levels must also match the outline. Coding tasks need a stored solution.
- Mistakes go back to the AI, at most twice. If they remain, nothing of that step is saved.
- A file that is replaced is first copied to `authoring/history/<time>/`, which is never published.
- Model solutions are not run while the AI writes. Check my course and Submit run them (ADR-0051), and what fails goes back to the AI.

## Key, network and privacy

- Rust calls `generativelanguage.googleapis.com` over HTTPS without redirects, with the key in a header marked as sensitive. Google's error text is mapped to our own messages and never shown or logged.
- The key is tried before it is saved in the OS credential store. The webview sends it once and afterwards only learns that one exists. A course preview cannot use it.
- The model list comes from the key. The default is the newest released Flash model. The list also gives the longest possible answer.
- Before the first request the teacher sees that Google may use content sent with a free key to improve its products, and confirms that the brief has no student data or confidential papers. The lesson plan is sent only for the outline.

## Limits

- Courses that need extra Python packages cannot be completed here, because the list with checksums has to be made with `pip-compile`. The outline says so.
- The error format for used-up limits follows Google's documentation and is tested with samples, not yet with a real used-up key.
