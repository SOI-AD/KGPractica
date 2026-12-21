# Lessons and learn cards

## `lesson.md`

The app shows one section at a time. A section starts with `## `.

- 5 to 9 sections, each with **one idea** and 80 to 150 words. More than 250 fails the check.
- **Every section has something to do**: a panel, a trace, an animated scene, or Python code to run. A picture or static diagram alone is not enough, so follow it with a `check` panel.
- Ask for a guess before showing a result: "Which one is bigger? Move the slider to see."
- The first section gives the situation, the goal and what the student will be able to do.
- The last section is a short summary with a `sort` or `check` panel.
- Start the file with one `# ` title. Use `###` inside a section only if you need it.

## Learn cards

`learn/01-short-name.md`, one for each level that needs a new idea. About 100 words: one idea, one tiny example, one visual if it helps. The task comes right after it, so never show the task's answer.

## What you can use

Plain CommonMark: headings, lists, tables, bold, `code`, fenced code. **No HTML.** Besides that, only these:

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

| Block | Notes |
|---|---|
| `:::callout{type title}` | `info`, `tip`, `important` or `warning`. At most one per section. |
| `:::interactive{type id}` | A visual from `guide/visuals.md`. Data in `visualizations/<id>.json`. |
| ` ```python trace ` | Runs step by step and shows each variable. Keep it under 15 lines and 40 steps. |
| ` ```sql trace dataset="name" ` | Shows how a query filters and joins rows of `datasets/name.sql`. |
| ` ```python ` | Example that the student can run. Use ` ```python no-run ` for a fragment that cannot run alone. |
| ` ```mermaid ` | A diagram. Put labels in double quotes, write `#lt;` and `#gt;` for angle brackets, and describe it in the next paragraph. |
| `:::image{src alt}` | Only a file that the teacher supplied, with its path from the course root. |
| `:::video-link{url title transcript}` | Only a link that the teacher gave, with a transcript file. |

Every `:::` block ends with its own `:::` line. Leave an empty line before and after it.
