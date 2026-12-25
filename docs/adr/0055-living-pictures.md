# 0055 · Living pictures

Accepted. Adds to ADR-0029 and ADR-0040.

Courses were meant to be visual first, but their visuals looked like boxes with words. No visual type could draw a real thing, so the AI used cards and arrows for everything.

- **`viz:picture@1`** draws a scene from data: simple shapes whose place, size and colour may be formulas of the sliders. KGPractica draws; the course only describes. No HTML, script or style comes from a course.
- **Guess first.** The sliders appear after the student has chosen an answer. The guess is not saved or scored, and the answer is shown on request.
- **Motion answers the student.** Values glide to the new position, and `pulse` runs once after a change, for things that travel. Play starts only from its button. With reduced motion nothing glides.
- **Canvas instead of SVG.** A sample with 576 squares in SVG took 21 to 42 ms for its slowest frames. The same picture on a canvas takes about 7 ms.
- **Fixed colours in both themes**, so a picture looks as its author checked it.

## Teaching the AI to use it

- The template asks for a picture in the first section of each module and one for its hardest idea. Cards and arrows are for real systems of parts.
- The author's check advises when a module has no picture or is mostly cards, arrows and text. It requires a correction when a slider changes nothing or a shape is never seen.
- Course folders keep the instructions they were made with. Before Claude Code or Codex opens, KGPractica replaces `AGENTS.md`, `guide/`, `steps/`, `references/` and `scripts/` with today's, in folders made from the template. The older files stay in `authoring/history/`.

## Considered

- **HTML, CSS and JavaScript from the course:** the most freedom, but it runs a course's code on the student's computer, which the security rules forbid.
- **Ready-made scenes only:** always good looking, but no list covers every subject.

## Limits

- The check finds what cannot be seen, not what is drawn badly or is wrong. A teacher must look at each picture.
- Real 3D and photographs are not covered.
- Older versions of KGPractica show the message that the course needs a newer app.
- When a teacher copies the instructions to another tool, the folder's older instructions are not replaced.
