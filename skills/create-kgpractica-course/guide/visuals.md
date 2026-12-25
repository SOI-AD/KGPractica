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

Every module has 2 or more `picture`s: one in the first section and one for its hardest idea. Use at least 3 different kinds in a module. At most a third of the visuals may be cards, arrows or text (`scene`, `explore`, `compare`, `sort`, `walkthrough`, `check`, `mermaid`). Nothing plays by itself.

## `picture`: the real thing, drawn

**Use it first.** A picture shows the thing itself: the tank, the trolley, the leaf, the coin, the pixels. Not a box with its name in it. The student guesses, then moves something and finds out.

```json viz=picture
{
  "description": "Move the sun. How long is the shadow?",
  "alt": "A tree on flat ground with the sun to its left. A ray of light passes the top of the tree and ends where the shadow ends, on the right.",
  "height": 300,
  "scene": "field",
  "guess": {
    "question": "The sun sinks lower. What happens to the shadow of the tree?",
    "options": [
      {
        "text": "It gets shorter"
      },
      {
        "text": "It gets longer",
        "correct": true
      },
      {
        "text": "It only gets darker"
      }
    ],
    "after": "Lower the sun slowly. Then find the angle where the shadow is as long as the tree is high."
  },
  "inputs": [
    {
      "id": "angle",
      "label": "Sun above the ground",
      "min": 20,
      "max": 80,
      "step": 5,
      "value": 60,
      "unit": "°"
    },
    {
      "id": "tall",
      "label": "Height of the tree",
      "min": 60,
      "max": 140,
      "step": 10,
      "value": 100,
      "unit": "cm"
    }
  ],
  "values": [
    {
      "id": "a",
      "formula": "angle * 3.1416 / 180"
    },
    {
      "id": "shadow",
      "formula": "tall / tan(a)"
    },
    {
      "id": "top",
      "formula": "250 - tall"
    },
    {
      "id": "sun_x",
      "formula": "160 - 95 * cos(a)"
    },
    {
      "id": "sun_y",
      "formula": "top - 95 * sin(a)"
    }
  ],
  "shapes": [
    {
      "kind": "line",
      "x1": 160,
      "y1": 256,
      "x2": "160 + shadow",
      "y2": 256,
      "stroke": "ink",
      "width": 9,
      "opacity": 0.45
    },
    {
      "kind": "object",
      "name": "tree",
      "x": 160,
      "y": 256,
      "h": "tall + 6"
    },
    {
      "kind": "line",
      "x1": "sun_x",
      "y1": "sun_y",
      "x2": "160 + shadow",
      "y2": 250,
      "stroke": "yellow",
      "width": 2
    },
    {
      "kind": "circle",
      "repeat": [
        {
          "id": "k",
          "count": 8
        }
      ],
      "let": [
        {
          "id": "way",
          "formula": "pulse * 2 - k / 8"
        }
      ],
      "when": "and(way > 0, way < 1)",
      "x": "sun_x + way * (160 + shadow - sun_x)",
      "y": "sun_y + way * (250 - sun_y)",
      "r": 4,
      "fill": "yellow"
    },
    {
      "kind": "object",
      "name": "sun",
      "x": "sun_x",
      "y": "sun_y + 22",
      "h": 44
    },
    {
      "kind": "object",
      "name": "person",
      "x": 560,
      "y": 282,
      "h": 70,
      "fill": "teal"
    }
  ],
  "outputs": [
    {
      "id": "long",
      "label": "Shadow",
      "formula": "shadow",
      "unit": "cm",
      "decimals": 0
    }
  ],
  "messages": [
    {
      "when": "angle == 45",
      "text": "At 45 degrees the shadow is exactly as long as the tree is high.",
      "tone": "success"
    },
    {
      "when": "shadow > tall",
      "text": "A low sun: the shadow is longer than the tree."
    },
    {
      "when": "1",
      "text": "A high sun: the shadow is shorter than the tree."
    }
  ]
}
```

**The paper** is 640 wide and `height` high. `x` grows to the right, `y` grows **downwards**. Later shapes cover earlier ones, so draw the background first.

| `kind` | Needs |
|---|---|
| `rect` | `x` `y` (top left corner), `w` `h`; optional `round` |
| `circle` | `x` `y` (middle), `r` |
| `line` | `x1` `y1` `x2` `y2` |
| `poly` | `points`: 3 to 24 pairs such as `[["x1", 20], [60, 80], [20, 80]]` |
| `curve` | `along` with `id` and `count`; `x` and `y` for each value of that id. For waves, paths and graphs. |
| `text` | `x` `y` (middle), `text` with `{name}` for a value; optional `size` |

Every shape may also have `fill`, `stroke`, `width` (of the line), `opacity` (0 to 1), `rotate` (degrees), `when` (drawn only if true), `shade` (grey from 0 black to 1 white), `fill_to` with `mix` (0 to 1, from one colour to the other) and `drag`.

**Ready-made objects** look much better than your own circles and boxes, so use them whenever one fits:

```json
{ "kind": "object", "name": "car", "x": "80 + t * 60", "y": 262, "h": 60, "fill": "blue" }
```

`x` is its middle, `y` is **where it stands** (its lowest point), `h` is its height. `fill` changes its main colour. `"flip": 1` turns it round: vehicles, `drill`, `fish`, `bird` and `cctv` look to the left without it. `rotate`, `opacity`, `when`, `repeat` and `drag` work as for every shape. At most 120 objects in a picture. The number is the width for a height of 1, so a `car` that is 60 high is 126 wide.

- People: `person` 0.4, `student` 0.5, `hand` 0.8, `robot` 0.7
- Living things: `tree` 0.8, `palm` 0.8, `plant` 0.7, `flower` 0.6, `leaf` 0.6, `fish` 1.7, `bird` 1.2
- On the move: `car` 2.1, `auto` 1.2, `bus` 1.9, `truck` 1.8, `bicycle` 1.6, `boat` 1.2, `rocket` 0.6
- Places: `house` 1.1, `shop` 1.2, `factory` 1.3
- Technology: `phone` 0.5, `laptop` 1.7, `server` 0.7, `camera` 1.4, `chip` 1.0, `bulb` 0.7, `battery` 0.5
- Things: `crate` 1.1, `box` 1.2, `book` 0.8, `cup` 1.2, `coin` 1.0, `ball` 1.0, `clock` 1.0, `bottle` 0.4, `flask` 0.8, `magnet` 0.9, `lock` 0.8, `key` 0.4, `letter` 1.4, `bag` 0.9
- Sky and weather: `sun` 1.0, `moon` 0.8, `cloud` 1.8, `drop` 0.7, `flame` 0.7, `mountain` 1.7, `star` 1.0
- Electronics: `resistor` 2.5, `capacitor` 0.5, `led` 0.5, `transistor` 0.6, `circuit_board` 1.5, `breadboard` 1.8, `oscilloscope` 1.5, `multimeter` 0.6, `antenna` 0.9, `dish` 1.0, `satellite` 2.0, `speaker` 0.6, `microphone` 0.5, `switch` 0.7, `plug` 0.7, `solar_panel` 1.4
- Mechanical: `gear` 1.0, `gears` 1.5, `spring` 0.6, `bolt` 0.5, `nut` 0.9, `bearing` 1.0, `wrench` 0.5, `hammer` 0.8, `screwdriver` 0.3, `motor` 1.5, `piston` 0.7, `pulley` 0.7, `weight` 0.9, `gauge` 1.0, `valve` 1.3, `wind_turbine` 0.8, `crane` 1.7, `robot_arm` 1.1, `conveyor` 2.3, `helmet` 1.4
- Computing: `desktop` 1.3, `keyboard` 2.6, `mouse` 0.7, `tablet` 0.8, `database` 0.9, `router` 1.3, `hard_disk` 0.7, `graphics_card` 1.8, `usb_stick` 0.4, `printer` 1.3, `folder` 1.2, `file` 0.8, `browser` 1.5, `terminal` 1.5, `chat` 1.2, `shield` 0.8, `bug` 1.0, `globe` 1.0, `brain` 1.2, `game_controller` 1.5, `smartwatch` 0.5, `bank_card` 1.6
- Seeing and sensing: `eye` 1.7, `face` 0.8, `cat` 0.9, `dog` 1.0, `drone` 1.9, `cctv` 1.2, `sensor` 1.2, `traffic_light` 0.4, `road_sign` 0.6
- For any subject: `board` 1.5, `table` 1.7, `shelf` 1.1, `scales` 1.3, `thermometer` 0.3, `microscope` 0.8, `cart` 1.1, `trolley` 1.3, `trophy` 0.9, `flag` 0.7, `pencil` 0.3, `magnifier` 0.8, `calculator` 0.7, `hourglass` 0.7
- Circuits: `and_gate` 1.6, `or_gate` 1.6, `not_gate` 1.6, `nand_gate` 1.6, `nor_gate` 1.6, `xor_gate` 1.6, `diode` 2.0, `coil` 1.8, `transformer` 1.3, `potentiometer` 0.8, `seven_segment` 0.7
- Machines: `engine` 1.4, `lathe` 2.0, `printer_3d` 1.0, `drill` 1.4, `caliper` 2.0, `pump` 1.3, `fan` 0.8, `tank` 0.8, `pipe` 2.2, `propeller` 1.0, `toolbox` 1.3, `ladder` 0.5
- Travel: `train` 2.3, `plane` 2.4, `helicopter` 1.9, `motorbike` 1.7, `ship` 2.0, `ambulance` 1.9
- Buildings: `school` 1.7, `hospital` 1.2, `bank` 1.3, `tower_block` 0.7, `bridge` 2.7
- Devices and home: `headphones` 0.9, `vr_headset` 1.5, `television` 1.6, `fridge` 0.6, `washing_machine` 0.8, `lamp` 0.6, `water_tap` 1.1, `door` 0.6, `chair` 0.6, `bin` 0.7
- Data and codes: `qr_code` 1.0, `barcode` 1.5, `container` 2.1, `firewall` 1.2
- Health: `heart` 1.1, `stethoscope` 0.8, `pill` 2.0
- Food and prizes: `apple` 0.9, `banana` 1.2, `gift` 1.0, `medal` 0.6

**A backdrop** saves many shapes: `"scene": "street"` at the top level of the file. There are `field`, `street`, `room`, `lab`, `workshop`, `data_centre`, `sea`, `night` and `space`. Its ground begins at `ground`, by default 50 above the lower edge. Let objects stand 5 to 25 below that line. The ones nearer to the student are lower and larger. For a graph, a circuit or a grid of numbers, use no backdrop.

Draw with your own shapes only what is not in the list, and what has to change its form: a water level, a beam that bends, a signal, a grid.

**Colours:** `ink white paper light grey dark navy blue sky teal green yellow orange red pink brown sand`. No others.

**Formulas** are the ones of `lab`, and also `pick(k, 12, 25, 8)` (a value from a list, counted from 0), `noise(k)` (looks random, 0 to 1) and `smooth(a)` (an easy start and end between 0 and 1). At most 200 letters: give long parts a name in `values`, or in the shape's own `let`.

**Many copies:** `"repeat": [{ "id": "k", "count": 6 }]` draws the shape for k = 0 to 5. Two entries make a grid. At most 1500 copies in a picture.

**Movement**

- Everything glides when a slider moves. Add `"whole": true` to a slider that counts things.
- `pulse` runs from 0 to 1 once after each change. Use it for things that travel: `"way", "pulse * 2 - noise(k)"` lets them start one after another. Hide them with `when` before 0 and after 1.
- `"play": 8` on a slider adds a Play button that takes 8 seconds. Use it for time, with `"step": 0.05`. Falling is `way ^ 2`.
- `"drag": { "x": "cart" }` on a shape lets the student pull it. The slider `cart` is then a place on the paper, so give it `min` and `max` in paper units.

**Before you finish, check each picture**

1. Would a student recognise the thing with all text removed? If not, use ready-made objects or draw more of it.
2. Does every slider visibly change the drawing, not only a number?
3. Is the guess about what the student will see, with a wrong answer that many would choose?
4. Work out `x`, `y` and the size of each shape at the start and at both ends of each slider. Does it stay on the paper and off the other things?
5. Is it **true**? Take the formulas from the real rule, as `tall / tan(a)` here. A picture that looks nice and shows something false is worse than none.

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
