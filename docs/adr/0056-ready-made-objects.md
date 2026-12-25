# 0056 · Ready-made objects, and an AI that looks at its pictures

Accepted. Adds to ADR-0055 and ADR-0037.

An AI that has to draw a car from circles and boxes draws it badly, and it never saw the result.

## Objects and backdrops

- `viz:picture@1` gets the shape `object` with a `name`, and `scene` for a backdrop. There are 185 objects (people, nature, transport, electronics, mechanics, computing, computer vision, buildings, health, everyday things) and 9 backdrops.
- They are drawn in the style of the app's identity (ADR-0047): flat ink, a bold line, halftone shade and colour slightly off its line. On dark backdrops they get a pale edge.
- They are paths in the app's own code (`src/viz/picture/objects.ts`, `engineering.ts`, `more.ts`), not files of a course. A course only names them. The schema lists the names, and tests keep the schema, the drawings and the guide the same.
- `viz:picture@1` was not released before, so its version stays 1. From the first release on, objects may be added only with a new version or a higher minimum app version, and never removed.
- At most 120 objects in a picture, because each one is several paths.

## The AI looks

- While an AI writes, a Teach page draws each new or changed picture as one sheet: the start, both ends of each slider, and the middle of a change. KGPractica saves it as `authoring/pictures/<module>/<name>.png`, with what its check found in a `.txt` file beside it. The first line of that file says which version of the data was drawn.
- **Claude Code and Codex** open these files themselves. The template tells them how.
- **Gemini** gets the images in one more request after a lesson, a fix or a change with pictures. It may only correct those pictures, and the corrections must pass the same check. The lesson is already saved, so a failure here changes nothing.
- The drawings are never part of the published course.

## Keeping the cost low

The teacher pays for what an AI reads and writes, so the long list of objects must not be a burden.

- The guide has three parts: `guide/visuals.md` (all other visuals), `guide/picture.md` and `guide/objects.md` (names only, grouped by width).
- **Gemini** gets only the parts about the types of task and visual that the outline names for this module, and the picture guides only when pictures are written or corrected. A change that a teacher asks for gets everything. For one module (tasks, lesson, cards, one look) the instructions fell from about 104 KB to 57 KB. The course's own files and the answers come on top.
- **Claude Code and Codex** read each guide once, open the exact schemas only when needed, and look at a picture again only once after a correction.
- A test sets an upper limit for the instructions of each step.

## Limits

- One more Gemini request for each such part, which counts towards the free limit.
- A Teach page has to be open. Otherwise the job waits 25 seconds and goes on without looking.
- An AI can still misjudge a picture. The teacher looks at each one before submitting.
