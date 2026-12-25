# `picture`: the real thing, drawn

A picture shows the thing itself: the tank, the trolley, the leaf, the pixels. Not a box with its name in it. The student guesses, then moves something and finds out.

```json viz=picture
{
  "description": "Move the sun. How long is the shadow?",
  "alt": "A tree with the sun to its left. A ray of light passes its top and ends where the shadow ends, on the right.",
  "height": 300,
  "scene": "field",
  "guess": {
    "question": "The sun sinks lower. What happens to the shadow?",
    "options": [{ "text": "It gets shorter" }, { "text": "It gets longer", "correct": true }],
    "after": "Lower the sun. When is the shadow as long as the tree is high?"
  },
  "inputs": [
    { "id": "angle", "label": "Sun above the ground", "min": 20, "max": 80, "step": 5, "value": 60, "unit": "°" }
  ],
  "values": [
    { "id": "shadow", "formula": "100 / tan(angle * 3.1416 / 180)" },
    { "id": "sun_x", "formula": "160 - 95 * cos(angle * 3.1416 / 180)" },
    { "id": "sun_y", "formula": "150 - 95 * sin(angle * 3.1416 / 180)" }
  ],
  "shapes": [
    { "kind": "line", "x1": 160, "y1": 256, "x2": "160 + shadow", "y2": 256, "stroke": "ink", "width": 9, "opacity": 0.45 },
    { "kind": "object", "name": "tree", "x": 160, "y": 256, "h": 106 },
    { "kind": "line", "x1": "sun_x", "y1": "sun_y", "x2": "160 + shadow", "y2": 250, "stroke": "yellow", "width": 2 },
    {
      "kind": "circle",
      "repeat": [{ "id": "k", "count": 8 }],
      "let": [{ "id": "way", "formula": "pulse * 2 - k / 8" }],
      "when": "and(way > 0, way < 1)",
      "x": "sun_x + way * (160 + shadow - sun_x)",
      "y": "sun_y + way * (250 - sun_y)",
      "r": 4,
      "fill": "yellow"
    },
    { "kind": "object", "name": "sun", "x": "sun_x", "y": "sun_y + 22", "h": 44 }
  ],
  "outputs": [{ "id": "long", "label": "Shadow", "formula": "shadow", "unit": "cm", "decimals": 0 }],
  "messages": [
    { "when": "angle == 45", "text": "At 45 degrees the shadow is as long as the tree is high.", "tone": "success" },
    { "when": "1", "text": "A lower sun makes a longer shadow." }
  ]
}
```

**Keep it small.** 5 to 15 shapes and 1 or 2 sliders are enough. Write each shape on one line. Leave out what the student does not need.

**The paper** is 640 wide and `height` (120 to 480) high. `y` grows **downwards**. Later shapes cover earlier ones.

| `kind` | Needs |
|---|---|
| `object` | `name` from `guide/objects.md`, `x` (its middle), `y` (**where it stands**), `h` (its height) |
| `rect` | `x` `y` (top left corner), `w` `h`; optional `round` |
| `circle` | `x` `y` (middle), `r` |
| `line` | `x1` `y1` `x2` `y2` |
| `poly` | `points`: 3 to 24 pairs such as `[["x1", 20], [60, 80], [20, 80]]` |
| `curve` | `along` with `id` and `count`; `x` and `y` for each value of that id. For waves and graphs. |
| `text` | `x` `y` (middle), `text` with `{name}` for a value; optional `size` |

- **Use objects whenever one fits.** `fill` changes their main colour, `"flip": 1` turns them round. At most 120. Draw with other shapes only what is not in the list, or what changes its form: a water level, a bending beam, a signal, a grid.
- **`scene`** is a ready-made backdrop. Its ground begins at `ground`, by default 50 above the lower edge. Objects stand 5 to 25 below that line. For a graph, a circuit or a grid of numbers, use none.
- Every shape may have `fill`, `stroke`, `width` (of the line), `opacity`, `rotate` (degrees), `when` (drawn only if true), `shade` (grey, 0 black to 1 white), `fill_to` with `mix` (0 to 1, from one colour to the other).
- **Colours:** `ink white paper light grey dark navy blue sky teal green yellow orange red pink brown sand`.
- **Formulas:** `+ - * / % ^`, `< <= > >= == !=`, `abs min max round floor ceil sqrt exp ln log10 sin cos tan`, `if(test, a, b)`, `and(a, b)`, `or(a, b)`, `not(a)`, `pick(k, 12, 25, 8)` (a value from a list, from 0), `noise(k)` (looks random, 0 to 1), `smooth(a)` (easy start and end). At most 200 letters: name long parts in `values`, or in a shape's `let`.
- **Copies:** `"repeat": [{ "id": "k", "count": 6 }]` draws the shape for k = 0 to 5. Two entries make a grid. At most 1500.
- **Movement:** everything glides when a slider moves; `"whole": true` on a slider that counts things. `pulse` runs from 0 to 1 once after each change, for things that travel. `"play": 8` on a slider for time adds a Play button of 8 seconds. `"drag": { "x": "cart" }` lets the student pull a shape: the slider `cart` is then a place on the paper.
- IDs use letters, digits and `_`. The first message whose `when` is true is shown, so end with `"1"`.

**Before you finish**

1. Would a student recognise the thing without reading?
2. Does every slider visibly change the drawing, not only a number?
3. Is there a wrong answer that many would choose?
4. Does each shape stay on the paper, and off the others, at both ends of each slider?
5. Is it **true**? Take the formulas from the real rule, as `100 / tan(angle)` here.
