# How to teach in KGPractica

Students learn by doing. Text is short, and every screen gives them something to try. Make them curious first: show the real thing, let them guess, let them find out, and only then explain.

## Teach it once, before it is needed

The modules are one path. Students do them in order, and each module starts where the last one stopped.

- **Once.** Explain a word, symbol, formula or technique only where the course needs it first. Later modules use it without explaining it, and do something new with it. A definition that comes back wastes the student's time.
- **Before.** Students meet everything a task needs before the task: the technical words, the formula, the units, the Python function or feature. The lesson explains it with a small example, the learn card shows it once more in use, and only then they do it themselves.
- **In small steps.** A hands-on task asks for one new thing at most. The rest is known.
- **In plain words.** A prompt never contains a technical word that is still new. Write "the middle column of the picture, `cx`", not "principal point (cx, cy)". Write longer prompts as numbered steps.

## Level plans

A module has 8 to 12 levels. **Use one of these plans.** They already have the right mix. Copy the types and ratings, and choose the ideas yourself. You may add up to 2 more hands-on levels.

"Hands-on" means that the student makes or repairs something. At least two thirds of the levels must be hands-on. Quick levels are the others.

### Plan A: subjects with code

| Level | Type | Rating | What the student does |
|---|---|---|---|
| 1 | `multiple-choice` | 800 | Answers a question about the situation. Has the `story`. |
| 2 | `predict-output` | 900 | Predicts what a short program prints |
| 3 | `code-editor` | 1000 | Writes one or two lines |
| 4 | `fill-blanks` | 1000 | Completes the key words of a new idea |
| 5 | `debugging` | 1100 | Repairs the most common mistake |
| 6 | `code-editor` | 1200 | Writes a small function or program |
| 7 | `project-step` | 1250 | Adds a part to the project |
| 8 | `debugging` | 1300 | Repairs a harder mistake |
| 9 | `code-editor` | 1500 | **The lab:** a longer task from a real situation, with fewer instructions |
| 10 | `code-editor` | 1600 | Mixes today's idea with an earlier module. In module 1: today's ideas together. |

- For **SQL**, use `sql-query` instead of `code-editor`, and `predict-output` with `"language": "sql"`.
- In a **topic course without a project**, use another `code-editor` at level 7.
- `tdd` may replace level 6 or 8 in a Python course, from module 3 on. `regex` may replace level 6 when patterns are the topic.

### Plan B: subjects without code

| Level | Type | Rating | What the student does |
|---|---|---|---|
| 1 | `multiple-choice` | 800 | Answers a question about the situation. Has the `story`. |
| 2 | `matching` | 900 | Matches words and meanings |
| 3 | `practical-task` | 1000 | Works on a small case with a given table or list |
| 4 | `ordering` | 1000 | Puts the steps of a method in order |
| 5 | `practical-task` | 1100 | Finds and corrects the mistakes in a poor example |
| 6 | `practical-task` | 1200 | Applies the method alone |
| 7 | `practical-task` | 1250 | Adds a part to the course's document or design |
| 8 | `practical-task` | 1400 | Decides between two options and gives reasons |
| 9 | `practical-task` | 1500 | **The lab:** a longer real case |

**Ratings in later modules:** add 50 for each module after the first. Module 3 uses the table's number plus 100. Never go above 2000.

**Skills:** give each level exactly one skill of the module. Each skill gets at least 3 levels.

## Checkpoint plans

A checkpoint has 6 to 10 tasks. All of them are **new**: a checkpoint task is never also a level.

| Question | With code | Points | Without code | Points |
|---|---|---|---|---|
| 1 | `multiple-choice` | 10 | `multiple-choice` | 10 |
| 2 | `predict-output` | 10 | `multi-select` | 10 |
| 3 | `fill-blanks` | 10 | `matching` | 10 |
| 4 | `ordering` | 10 | `ordering` | 10 |
| 5 | `debugging` | 20 | `multiple-choice` | 10 |
| 6 | `code-editor` | 20 | `practical-task` | 20 |
| 7 | `code-editor` | 20 | `practical-task` | 20 |

- For SQL, use `sql-query` instead of `code-editor`.
- Test the same skills in a **different situation**. If the levels count bus seats, the checkpoint counts library books. Changing only the numbers is not enough.
- Test only what this module and earlier ones taught.
- Never use a `project-step`.

## The situation

Choose one real situation per module, and keep it for all levels. It must need today's idea. Students should know it: a canteen queue, bus timings, a hostel bill, a small shop. Invent the names and numbers.

## Hints: 2 or 3 for every task

1. Where to look, or a question. "How many times does the loop run?"
2. The idea or function to use. "`range(1, 5)` stops before 5."
3. Almost the answer. "Change the second number so that 5 is included."

A hint never contains the complete answer.

## Explanation: one for every task

2 to 4 sentences. First say why the answer is right. Then name the most common mistake and why it is wrong. For `multiple-choice` and `multi-select`, also give every option its own `explanation`.

## Wrong answers and bugs

Use mistakes that students really make: a loop that runs once too often, `=` instead of `==`, text joined instead of numbers added, a condition the wrong way round, a missing `WHERE`.

Do not use silly options, "all of the above", "none of the above" or trick words. Make all options about equally long.

## Language

- Short sentences. Everyday words. Call the student "you".
- Explain a new word in the same sentence where it first appears in the course. After that, only use it.
- One idea per paragraph.
- Never write "simply", "just", "obviously" or "as we all know".
