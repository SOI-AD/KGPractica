# The 14 task types

`activities.json` is one array of these objects. The examples show the **format only** and are much smaller than real tasks. Never reuse their content. Extra or misspelled fields are errors.

Every task has `id`, `type`, `version` (always 1), `title`, `prompt`, 2 to 3 `hints` and an `explanation`. `prompt`, `hints` and `explanation` are Markdown. Start the ID with the module number, such as `m2-count-seats`.

## Common mistakes

| Wrong | Right |
|---|---|
| `"correct_option": "The heater"` | The option's ID: `"correct_option": "heater"` |
| `"version": "1"` | `"version": 1` |
| A blank in `template` that is missing in `blanks` | One entry in `blanks` for every `{{id}}` |
| `items` of an `ordering` already in the right order | Mixed order. The app does not shuffle them. |
| `expected_output` with a guess | Go through the code line by line first |
| `"expected": "60"` in a test | `"expected": { "stdout": "60" }` |
| `check` in a C or SQL task | `expected.stdout` |
| The prompt says "write a function" | "Write `cost(units, rate)`. It returns …" |
| A test for something the prompt does not mention | Say it in the prompt, or remove the test |
| `input("Enter a number: ")` in a tested program | `input()`. The question would become part of the output. |
| The answer is in the starter code, the prompt or hint 1 | Take it out |

## Hands-on

### `code-editor`: write code that passes tests

```json task
{
  "id": "m1-total-cost",
  "type": "code-editor",
  "version": 1,
  "title": "What does it cost?",
  "prompt": "Write `cost(units, rate)`. It returns the price of the units. If `units` is negative, return 0.",
  "language": "python",
  "starter_code": "def cost(units, rate):\n    # Your code here\n    return None\n",
  "tests": [
    {
      "id": "t1",
      "name": "10 units at 6 cost 60",
      "expected": { "exit_code": 0 },
      "check": "got = cost(10, 6)\nassert got == 60, f\"cost(10, 6) should be 60, but it gave {got!r}\"\n"
    },
    {
      "id": "t2",
      "name": "Negative units cost 0",
      "expected": { "exit_code": 0 },
      "check": "got = cost(-1, 6)\nassert got == 0, f\"cost(-1, 6) should be 0, but it gave {got!r}\"\n"
    }
  ],
  "hints": [
    "What should happen before you multiply?",
    "Use an `if` that returns early.",
    "`if units < 0: return 0`, then return the product of the two."
  ],
  "explanation": "The check for a negative number comes first, so the multiplication only sees valid values."
}
```

`language` is `python`, `c` or `sql`. SQL also needs `dataset`.

**Tests** (also for `debugging` and `project-step`):

- `expected` holds any of `stdout`, `stderr`, `exit_code`. With `stdout`, add `"compare": "trimmed"`. Other modes: `exact`, `ignore_whitespace`, `tokens`, `unordered_lines`, `regex`, and `float` with a `tolerance`.
- `stdin` is what the program reads, one line per input. `files` maps a file name to its text.
- `check` is Python only: assertions that run after the student's code and can use its names. Prefer it for functions. Use `stdout` for programs that print.
- C programs are tested with `stdin` and `stdout`.
- `"visible": false` hides a test until it fails. It is not a secret.

### `debugging`: repair code

Same fields as `code-editor`. The starter has **one** realistic bug, and the prompt says what goes wrong, not where.

```json task
{
  "id": "m1-fix-average",
  "type": "debugging",
  "version": 1,
  "title": "The average is too low",
  "prompt": "The program should print the average of 4, 6 and 8, which is 6.0. It prints 4.5. Find the mistake.",
  "language": "python",
  "starter_code": "readings = [4, 6, 8]\ntotal = sum(readings)\nprint(total / (len(readings) + 1))\n",
  "tests": [
    { "id": "t1", "name": "The average is 6.0", "expected": { "stdout": "6.0" }, "compare": "trimmed" }
  ],
  "hints": ["How many readings are there?", "Look at the number you divide by."],
  "explanation": "`len(readings)` is already 3. Adding 1 divides by 4, which makes the average too small."
}
```

### `project-step`: add to the course project

```json task
{
  "id": "m1-step1-first-line",
  "type": "project-step",
  "version": 1,
  "title": "Step 1: Print the heading",
  "prompt": "Make `main.py` print **Energy Report** on the first line. Run it to see your report begin.",
  "learn": "`print(\"text\")` shows a line on the screen.",
  "project": "energy-report",
  "step": 1,
  "files": { "main.py": "# Your energy report starts here.\n" },
  "tests": [
    {
      "id": "t1",
      "name": "The first line is Energy Report",
      "expected": { "stdout": "Energy Report" },
      "compare": "trimmed"
    }
  ],
  "hints": ["The text goes inside quotes.", "`print(\"Energy …\")`"],
  "explanation": "The program runs from top to bottom, so the first `print` makes the first line."
}
```

- `project` is the project's ID in `course.json`. Steps are numbered 1, 2, 3… across the whole course.
- `files` adds new files in this step. Step 1 must add the entry file. The student keeps their own version of every file, so list only new files and tell the student how to change the old ones.
- Tests must accept any correct solution, not only yours. Test what the program does, not how it is written.
- Tell the student what they will see when it works.

### `sql-query`: write a query

```json task
{
  "id": "m1-costly-devices",
  "type": "sql-query",
  "version": 1,
  "title": "Find the costly devices",
  "prompt": "The `devices` table has `name` and `units`. List the `name` of every device that used more than 5 units.",
  "dataset": "meter",
  "starter_code": "SELECT ",
  "expected": { "columns": ["name"], "rows": [["Heater"]] },
  "order_matters": false,
  "hints": ["Which clause keeps only some rows?", "`WHERE units > …`"],
  "explanation": "`WHERE` keeps the rows with more than 5 units, and `SELECT name` shows one column of them."
}
```

Column names must match exactly, so tell the student which names to use. Set `order_matters` to `true` only when the prompt asks for an order.

`dataset` names the file `datasets/meter.sql`, with `CREATE TABLE` and `INSERT` statements for SQLite. Use 6 to 30 rows, including rows that a wrong query would wrongly return:

```sql dataset=meter
CREATE TABLE devices (id INTEGER PRIMARY KEY, name TEXT NOT NULL, units REAL);
INSERT INTO devices (id, name, units) VALUES (1, 'Heater', 9.5), (2, 'Fan', 5), (3, 'Lamp', NULL);
```

### `regex`: write a pattern

```json task
{
  "id": "m1-meter-code",
  "type": "regex",
  "version": 1,
  "title": "Recognise a meter code",
  "prompt": "A meter code is two capital letters and three digits, such as `KG204`. Write a pattern that matches the whole code.",
  "flavor": "python",
  "must_match": ["KG204", "AB000"],
  "must_not_match": ["kg204", "KG20", "KG2045"],
  "hints": ["`[A-Z]` is one capital letter.", "`{3}` repeats the part before it three times."],
  "explanation": "`[A-Z]{2}[0-9]{3}` describes the letters and then the digits. The whole text must fit."
}
```

### `tdd`: write tests, then code

Python `unittest` only. Tests use `from solution import …`. Each mutant is a wrong version that a good test must catch.

```json task
{
  "id": "m1-test-is-high",
  "type": "tdd",
  "version": 1,
  "title": "Test the warning",
  "prompt": "Write tests for `is_high(units)`, then write the function.",
  "language": "python",
  "specification": "`is_high(units)` returns `True` when `units` is 100 or more, otherwise `False`.",
  "starter_tests": "import unittest\nfrom solution import is_high\n\n\nclass TestIsHigh(unittest.TestCase):\n    def test_large_value(self):\n        self.assertTrue(is_high(150))\n\n    # Add a test for exactly 100, and one for a small value.\n",
  "starter_code": "def is_high(units):\n    pass\n",
  "reference_solution": "def is_high(units):\n    return units >= 100\n",
  "mutants": [
    {
      "id": "strict",
      "code": "def is_high(units):\n    return units > 100\n",
      "description": "Leaves out 100 itself"
    },
    { "id": "always", "code": "def is_high(units):\n    return True\n", "description": "Always warns" }
  ],
  "hidden_tests": "import unittest\nfrom solution import is_high\n\n\nclass TestHidden(unittest.TestCase):\n    def test_edges(self):\n        self.assertTrue(is_high(100))\n        self.assertFalse(is_high(99))\n",
  "hints": ["Which value is right on the edge?", "Test 100 and 99. One is high, the other is not."],
  "explanation": "Most mistakes hide at the edge, so test the exact limit and the value next to it."
}
```

### `practical-task`: real work with a marking guide

For work that cannot be marked automatically. The student marks it with the rubric. This is the main hands-on type for subjects without code.

```json task
{
  "id": "m1-audit-room",
  "type": "practical-task",
  "version": 1,
  "title": "Audit one room",
  "prompt": "Find out what one room uses in a day.",
  "instructions": "1. List every device in a room.\n2. Estimate its hours per day.\n3. Work out the units for each.\n4. Name the one change that saves most, and say why.",
  "deliverable": { "kind": "text", "description": "A table and two sentences." },
  "rubric": [
    { "id": "r1", "criterion": "At least four devices with watts and hours", "points": 2 },
    { "id": "r2", "criterion": "The units are watts × hours ÷ 1000", "points": 2 },
    { "id": "r3", "criterion": "The advice follows from the numbers", "points": 1 }
  ],
  "hints": ["The label on a device shows its watts.", "Units = watts × hours ÷ 1000."],
  "explanation": "A strong answer compares devices with numbers. The largest device is not always the costliest, because hours matter too."
}
```

`deliverable.kind` is `text` or `code`. With `code`, add `language`. Each criterion must be something the student can see is there or not.

## Quick

### `predict-output`

```json task
{
  "id": "m1-predict-join",
  "type": "predict-output",
  "version": 1,
  "title": "Predict: text or number?",
  "prompt": "What does this program print?",
  "language": "python",
  "code": "a = \"2\"\nb = \"3\"\nprint(a + b)\n",
  "expected_output": "23",
  "hints": ["Look at the quotes.", "`+` joins two texts."],
  "explanation": "Both values are text, so `+` puts them side by side. With numbers it would be 5."
}
```

### `fill-blanks`

`{{id}}` marks each blank in `template`. Accept every correct answer.

```json task
{
  "id": "m1-fill-loop",
  "type": "fill-blanks",
  "version": 1,
  "title": "Complete the loop",
  "prompt": "Fill the gaps so that every reading is printed.",
  "template": "{{word}} r {{link}} readings:\n    print(r)",
  "blanks": [
    {
      "id": "word",
      "accepted": ["for"],
      "case_sensitive": true,
      "explanation": "`for` starts the loop."
    },
    { "id": "link", "accepted": ["in"], "case_sensitive": true, "explanation": "`in` names the list." }
  ],
  "hints": ["The loop takes the readings one by one.", "It begins with `for`."],
  "explanation": "`for r in readings:` gives `r` each reading in turn."
}
```

### `ordering`

List `items` in a mixed order, never in the correct one. `language` is optional and shows the items as code. Only one order may be correct.

```json task
{
  "id": "m1-order-read",
  "type": "ordering",
  "version": 1,
  "title": "Put the program in order",
  "prompt": "Order the lines so that the program prints the total.",
  "language": "python",
  "items": [
    { "id": "show", "text": "print(total)" },
    { "id": "list", "text": "readings = [4, 6]" },
    { "id": "add", "text": "total = sum(readings)" }
  ],
  "correct_order": ["list", "add", "show"],
  "hints": ["A name must exist before you use it.", "Start with the list."],
  "explanation": "`readings` must exist before `sum` uses it, and `total` before `print` shows it."
}
```

### `matching`

```json task
{
  "id": "m1-match-units",
  "type": "matching",
  "version": 1,
  "title": "Match the units",
  "prompt": "What does each unit measure?",
  "left": [
    { "id": "watt", "text": "Watt" },
    { "id": "kwh", "text": "Kilowatt-hour" }
  ],
  "right": [
    { "id": "energy", "text": "Energy used over time" },
    { "id": "power", "text": "Power at this moment" }
  ],
  "pairs": [
    { "left": "watt", "right": "power" },
    { "left": "kwh", "right": "energy" }
  ],
  "hints": ["Which one has time in its name?", "A bill counts energy, not power."],
  "explanation": "A watt says how fast energy is used now. A kilowatt-hour adds it up over time."
}
```

### `multiple-choice`

Put the correct option in a different place each time.

```json task
{
  "id": "m1-which-costs-more",
  "type": "multiple-choice",
  "version": 1,
  "title": "Which costs more?",
  "prompt": "A 1000 W heater runs for 1 hour. A 50 W fan runs for 10 hours. Which one uses more energy?",
  "options": [
    { "id": "fan", "text": "The fan", "explanation": "It runs longer, but it only uses 0.5 units." },
    { "id": "heater", "text": "The heater", "explanation": "Yes. 1 unit against 0.5." },
    { "id": "same", "text": "Both the same", "explanation": "Work out watts × hours for each." }
  ],
  "correct_option": "heater",
  "hints": ["Multiply watts by hours.", "The heater gives 1000. What does the fan give?"],
  "explanation": "1000 × 1 is 1000 watt-hours, and 50 × 10 is only 500."
}
```

### `multi-select`

Say in the prompt that several answers can be right.

```json task
{
  "id": "m1-valid-readings",
  "type": "multi-select",
  "version": 1,
  "title": "Which readings are numbers?",
  "prompt": "Select every value that `float()` can turn into a number.",
  "options": [
    { "id": "whole", "text": "`\"12\"`", "explanation": "Becomes 12.0." },
    { "id": "unit", "text": "`\"12 kWh\"`", "explanation": "The letters cause a ValueError." },
    { "id": "decimal", "text": "`\"1.5\"`", "explanation": "Becomes 1.5." }
  ],
  "correct_options": ["whole", "decimal"],
  "partial_credit": true,
  "hints": ["`float()` cannot skip letters.", "One of them has a unit."],
  "explanation": "`float()` reads the whole text as one number, so the letters in `12 kWh` stop it."
}
```

### `short-answer`

The student marks it with the rubric, so use it for reasons and opinions, not for facts.

```json task
{
  "id": "m1-explain-bill",
  "type": "short-answer",
  "version": 1,
  "title": "Explain it to the warden",
  "prompt": "In two sentences, explain why the bill doubled although nobody bought a new device.",
  "response_guidance": "Name what changed and how it affects the units.",
  "rubric": [
    { "id": "r1", "criterion": "Says that a device ran for longer" },
    { "id": "r2", "criterion": "Connects hours to units" }
  ],
  "hints": ["Units depend on two things.", "What besides watts can change?"],
  "explanation": "Units are watts × hours. The same heater running twice as long uses twice the units."
}
```
