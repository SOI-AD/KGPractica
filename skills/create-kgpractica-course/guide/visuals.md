# Visuals

Use a visual when something **changes, moves or is hard to see**. One visual shows one idea. Draw the thing itself with `picture` before you think of cards and arrows. Write its data to `visualizations/<id>.json` and place it with:

```md
:::interactive{type="lab" id="bill"}
:::
```

The examples show the format only. Text fields are plain text, not Markdown.

| To show | Use |
|---|---|
| **The real thing**, and what happens when you change it | `picture` |
| Something travelling between parts, or a system in different situations | `scene` |
| Python variables changing | `python trace` code block in the lesson |
| A query filtering or joining rows | `sql trace` code block in the lesson |
| Lists, stacks, queues, trees, graphs changing | `dsa` |
| Code in another language, line by line | `walkthrough` |
| How a result depends on a number | `lab` |
| The parts of something | `explore` |
| Wrong and right, before and after | `compare` |
| Which kind is this? | `sort` |
| A trend, neighbours or an average on a chart | `points` |
| A pattern finding text | `regex` |
| A quick check in a lesson | `check` |
| A fixed structure | `mermaid` code block in the lesson |

The format of `picture` is in `guide/picture.md`. Every module has 2 or more `picture`s: one in the first section and one for its hardest idea. Use at least 3 different kinds in a module. At most a third of the visuals may be cards, arrows or text (`scene`, `explore`, `compare`, `sort`, `walkthrough`, `check`, `mermaid`). Nothing plays by itself.

## `scene`: parts with things moving between them

```json viz=scene
{
  "description": "How a reading gets from the meter to your phone.",
  "nodes": [
    { "id": "meter", "label": "Meter", "icon": "cpu", "x": 10, "y": 50, "detail": "Counts the units." },
    { "id": "server", "label": "Server", "icon": "server", "x": 50, "y": 50 },
    { "id": "you", "label": "You", "icon": "phone", "x": 90, "y": 50 }
  ],
  "links": [
    { "id": "up", "from": "meter", "to": "server" },
    { "id": "down", "from": "server", "to": "you" }
  ],
  "scenarios": [
    {
      "id": "works",
      "label": "Connected",
      "steps": [
        {
          "caption": "The meter sends 12 units.",
          "flows": [{ "link": "up", "label": "12" }],
          "focus": ["meter", "server"],
          "nodes": { "server": { "status": "busy", "items": ["12"] } },
          "metrics": { "Stored": "1" }
        },
        {
          "caption": "Your phone shows the new reading.",
          "flows": [{ "link": "down", "label": "12", "tone": "success" }],
          "focus": ["you"],
          "nodes": { "server": { "status": "ok" } }
        }
      ]
    },
    {
      "id": "offline",
      "label": "Meter offline",
      "steps": [
        {
          "caption": "Nothing arrives, so you see the old reading.",
          "nodes": { "meter": { "status": "offline" } }
        }
      ]
    }
  ]
}
```

- `x` and `y` are 0 to 100. Keep parts well apart and away from the edges (8 to 92).
- Icons: `person laptop phone browser server database cache cloud load-balancer queue repository branch commit folder file lock key globe cpu memory terminal package`.
- `status`: `idle busy ok warning error offline`. `tone`: `neutral success warning danger`.
- What a step sets stays until a later step changes it.
- Two or three scenarios work well: it works, it fails, it is fixed. Use 3 to 7 steps each.

## `dsa`: data structures step by step

```json viz=dsa
{
  "description": "Finding the largest of three readings.",
  "structures": [{ "id": "a", "kind": "array", "label": "readings" }],
  "steps": [
    {
      "caption": "Start with the first reading as the largest.",
      "state": { "a": { "kind": "array", "items": [4, 9, 6], "pointers": { "max": 0, "i": 1 } } },
      "highlight": ["a/0"]
    },
    {
      "caption": "9 is larger than 4, so max moves.",
      "state": { "a": { "kind": "array", "items": [4, 9, 6], "pointers": { "max": 1, "i": 2 } } },
      "highlight": ["a/1"]
    }
  ]
}
```

Every step gives the complete state. Kinds:

- `array`, `stack`, `queue`: `items`. Only `array` steps normally need `pointers`.
- `linked-list`: `nodes` with `id`, `value`, `next` (`null` at the end), and `head`
- `hash-map`: `entries` with `key`, `value`, optional `bucket`
- `binary-tree`: `nodes` with `id`, `value`, `left`, `right`, and `root`
- `graph`: `nodes` with `id`, `label`; `edges` with `from`, `to`, optional `weight`; optional `directed`

`highlight` is `structure/position` for items and `structure/node-id` for nodes.

## `lab`: sliders with live results

```json viz=lab
{
  "description": "Change the hours. When does the heater pass the limit?",
  "inputs": [
    { "id": "watts", "label": "Power", "min": 100, "max": 2000, "step": 100, "value": 1000, "unit": "W" },
    { "id": "hours", "label": "Hours per day", "min": 0, "max": 12, "step": 1, "value": 2, "unit": "h" }
  ],
  "outputs": [
    { "id": "units", "label": "Units per day", "formula": "watts * hours / 1000", "decimals": 1 },
    { "id": "cost", "label": "Cost per month", "formula": "units * 30 * 6", "unit": "Rs", "decimals": 0 }
  ],
  "messages": [
    { "when": "and(units > 5, hours > 1)", "text": "Above the daily limit.", "tone": "warning" },
    { "when": "1", "text": "Within the limit.", "tone": "success" }
  ],
  "chart": {
    "over": "hours",
    "y_label": "Units",
    "lines": [
      { "label": "Units per day", "formula": "units" },
      { "label": "Limit", "formula": "5" }
    ]
  }
}
```

- 1 to 4 inputs, 1 to 4 outputs. IDs here use letters, digits and `_`.
- A formula may use input IDs, earlier output IDs, numbers, `+ - * / % ^`, `< <= > >= == !=`, and `abs min max round floor ceil sqrt exp ln log10 sin cos tan if and or not`. These are functions: `if(units > 5, 10, 0)`, `and(a, b)`.
- The first message whose `when` is true is shown, so end with `"1"`.
- Avoid dividing by an input that can be 0.

## `explore`: choose a part to learn about it

```json viz=explore
{
  "description": "Press Play or choose a stage to see what it does.",
  "layout": "flow",
  "parts": [
    { "id": "read", "label": "Read", "detail": "Get one line of text from the file." },
    { "id": "split", "label": "Split", "detail": "Cut the line at the comma.", "code": "line.split(',')" },
    { "id": "use", "label": "Use", "detail": "Turn the second part into a number and add it." }
  ]
}
```

`layout` is `flow` for stages in order and `cards` for separate parts. To use a picture that the teacher supplied, leave out `layout`, add `image` with `src` and `alt`, and give each part `x` and `y` from 0 to 100.

## `compare`: two to four versions

```json viz=compare
{
  "description": "Why does the first version print 23?",
  "versions": [
    {
      "id": "text",
      "label": "As text",
      "tone": "danger",
      "language": "python",
      "code": "print(\"2\" + \"3\")",
      "highlight": [1],
      "output": "23",
      "note": "Two texts are joined."
    },
    {
      "id": "number",
      "label": "As numbers",
      "tone": "success",
      "language": "python",
      "code": "print(2 + 3)",
      "highlight": [1],
      "output": "5",
      "note": "Two numbers are added."
    }
  ]
}
```

`code`, `output`, `highlight` and `image` are optional, so it also works for two texts or two pictures.

## `sort`: put items in groups

```json viz=sort
{
  "description": "Text or number?",
  "groups": [
    { "id": "text", "label": "Text" },
    { "id": "number", "label": "Number" }
  ],
  "items": [
    { "id": "a", "text": "\"12\"", "group": "text", "why": "The quotes make it text." },
    { "id": "b", "text": "12", "group": "number", "why": "There are no quotes." }
  ]
}
```

Use 5 to 10 items, and include one that surprises.

## `points`: move points on a chart

```json viz=points
{
  "description": "Move a point. How does the line follow?",
  "model": "line",
  "x": { "label": "Hours", "min": 0, "max": 10 },
  "y": { "label": "Units", "min": 0, "max": 20 },
  "points": [
    { "id": "p1", "x": 1, "y": 3 },
    { "id": "p2", "x": 5, "y": 9 },
    { "id": "p3", "x": 9, "y": 18 }
  ]
}
```

`model` is `line` (best line), `mean` (average) or `nearest`. For `nearest`, add `groups`, a `group` on each point, a `probe` with `label`, `x` and `y`, and `neighbours` (1, 3 or 5).

## `walkthrough`: any language, line by line

You write the values and output, so work them out carefully. Use it for C, JavaScript, HTML and other languages. For Python, use a `python trace` block.

```json viz=walkthrough
{
  "description": "Follow the loop in C.",
  "language": "c",
  "code": "int total = 0;\nfor (int i = 1; i <= 2; i++) {\n    total += i;\n}\nprintf(\"%d\", total);",
  "steps": [
    { "lines": [1], "caption": "total starts at 0.", "values": { "total": "0" } },
    { "lines": [2, 3], "caption": "1 is added.", "values": { "i": "1", "total": "1" } },
    { "lines": [2, 3], "caption": "2 is added.", "values": { "i": "2", "total": "3" } },
    { "lines": [5], "caption": "The total is printed.", "output": "3" }
  ]
}
```

## `regex`: what a pattern finds

```json viz=regex
{
  "flavor": "python",
  "pattern": "[A-Z]{2}[0-9]{3}",
  "samples": ["Meter KG204 is old", "kg204"],
  "description": "Finding meter codes in text."
}
```

## `check`: one quick question

```json viz=check
{
  "question": "What does float(\"1.5\") + 1 give?",
  "options": [
    { "id": "joined", "text": "1.51", "why": "That would join two texts, but float makes a number." },
    { "id": "number", "text": "2.5", "why": "float turns the text into a number first.", "correct": true }
  ]
}
```

Exactly one option is correct. It is not marked, so use it to make the student stop and think.
