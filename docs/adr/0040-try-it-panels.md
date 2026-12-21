# 0040 · "Try it" panels

Accepted. Amends ADR-0016 and ADR-0029, which left out anything the learner can drag or change. Lessons need small hands-on demos next to the text, but courses may not ship scripts (AGENTS.md).

## Decision

Seven built-in panel types, used like other visualizations: `:::interactive{type="lab" id="…"}` with data in `visualizations/<id>.json`. The course describes a panel as data; the app draws and runs it.

| Feature | What the learner does |
|---|---|
| `viz:explore@1` | Selects a part of a picture, a set of cards or a flow and reads about it. A flow can also be played from start to end. |
| `viz:lab@1` | Moves sliders and sees the results, a message and a chart change at once. |
| `viz:compare@1` | Switches between two to four versions, such as wrong and right code, with their output. |
| `viz:sort@1` | Puts items into groups, by dragging or by buttons, and sees at once whether each fits and why. |
| `viz:points@1` | Moves points on a chart and sees the best line, the nearest neighbours or the average change. |
| `viz:walkthrough@1` | Steps through code in any language, with the authored values and output of each step. |
| `viz:check@1` | Answers one question and gets feedback for the chosen answer. |

## Rules

- **Not graded.** Panels save nothing, give no XP and are not sent to the trainer.
- **Paused at the start.** Playing is the learner's choice, runs once and stops at the end (DESIGN §11).
- **Keyboard and text.** Everything that can be dragged also works with buttons or arrow keys, and results are written as text, not only drawn. Reduced motion removes the transitions.
- **Reset** returns a changed panel to its start.

## Formulas

A lab's results are formulas such as `price * (1 - discount / 100)`. They are read by a small parser of our own in Rust and TypeScript; nothing is ever passed to `eval`. The language has numbers, slider and earlier result names, `+ - * / % ^`, comparisons, and a fixed list of functions (`abs min max round floor ceil sqrt exp ln log10 sin cos tan if and or not`). It has no loops, assignment, text or access to anything else. Limits: 200 characters and 40 levels of nesting.

When a course is checked, every formula must parse, use only known names, and give a number at the starting values. Both parsers are tested against the same examples in `test-fixtures/formula-vectors.json`.

## Consequences

- Seven schemas, registry entries and tests; no new dependency.
- A course that uses a panel must declare its feature and needs KGPractica 0.6.0. Older versions show the normal "not supported" message.
- `walkthrough` output is written by the author, not run. For live Python and SQL tracing use the trace blocks (ADR-0016).
- Not included: drawing or typing free input into a panel, and custom models for `points`. Each needs its own decision.
