# Lessons and learn cards

## `lesson.md`

The app shows one section at a time. Every line that starts with `## ` begins a new section.

- First line: `# ` and the module's title. Use it only once.
- 5 to 7 sections, with **one idea** each and 80 to 150 words. More than 250 fails the check.
- Every section has something to do: an `:::interactive` block, a `python trace` or `sql trace` block, or Python code to run.
- First section: the situation as a `picture`, and what the student will be able to do. From module 2 on, start from what the student can already do: "You can find the paint. Now measure how far away it is."
- Write a word in **bold** only where you explain it, and explain it only if no earlier module did. The check finds words that are explained twice.
- Last section: a summary in 3 short points, with a `sort` or `check` panel.

### Pattern for a section

1. One sentence that connects to the situation.
2. Two to four sentences that explain the idea and its new words.
3. One very small example.
4. A question to guess: "What will happen when you move the slider to 10?" A `picture` asks its own, so do not repeat it.
5. The thing to do.
6. One sentence that says what the student just saw.

## Learn cards

Each card is a file such as `learn/01-text-or-number.md`. The student reads it right before the level's task.

- About 100 words. Start with `## ` and a short title.
- One idea, one tiny example, and one visual if it helps.
- **Never show the answer to the task that follows.** Use other names and numbers.

## What you may use

Headings, lists, tables, bold, `code` and code blocks. **No HTML**, so no `<br>` and no `<div>`. Besides that, only the blocks in this example and the table below:

````md lesson
# Reading the meter

## Look before you count

The warden wrote each reading as text. Before you add anything, decide which parts are numbers.

:::callout{type="tip" title="A quick test"}
If you can add 1 to it, it is a number.
:::

:::interactive{type="sort" id="text-or-number"}
:::

## Follow the program

Which value will `total` have after the second line? Guess first, then press **Visualize**.

```python trace
total = 5
total = total + 3
print(total)
```

## The path of a reading

```mermaid
flowchart LR
    M["Meter"] --> T["Text file"] --> P["Your program"]
```

The meter writes a text file, and your program reads that file.
````

| Block | Rules |
|---|---|
| `:::callout{type="tip" title="…"}` | `type` is `info`, `tip`, `important` or `warning`. At most one per section. |
| `:::interactive{type="…" id="…"}` | `type` is a visual from `guide/visuals.md`. Its data is in `visualizations/<id>.json`. |
| Code block `python trace` | Runs step by step and shows every variable. At most 15 lines, no `input()`. |
| Code block `sql trace dataset="name"` | Shows how a query works on `datasets/name.sql`. |
| Code block `python` | The student can run it, so it must work alone. For a part that cannot, write `python no-run`. |
| Code block `mermaid` | Put every label in double quotes. Write `#lt;` and `#gt;` for angle brackets. The next paragraph describes the diagram. |
| `:::image{src="…" alt="…"}` | Only for a picture that the teacher supplied. `src` starts at the course folder: `assets/images/x.png`. |

Every `:::` block ends with a line that has only `:::`. Leave an empty line before and after each block.

**Common mistakes**

| Wrong | Right |
|---|---|
| `:::interactive{type=lab id=bill}` | `:::interactive{type="lab" id="bill"}` |
| No closing `:::` line | A line with `:::` after every block |
| `id="visualizations/bill.json"` | `id="bill"` |
| A `mermaid` block at the end of a section | Add a sentence after it that says what it shows |
| `<b>word</b>` | `**word**` |
