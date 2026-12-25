import { isObj, optStr, str } from "../../activities/guards";
import type { Obj } from "../../activities/guards";
import { show } from "../panels/chart";
import { each, named, num, tone } from "../panels/data";
import type { Named, Tone } from "../panels/data";
import { parseFormula } from "../panels/formula";
import type { Formula } from "../panels/formula";
import { OBJECTS, SCENES } from "./objects";

/**
 * viz:picture@1 (ADR-0055): a drawing described as data. Every place, size and colour may be a
 * formula of the sliders. `paint` turns a moment into plain marks; `draw.ts` puts them on a canvas.
 */
export const WIDTH = 640;
/** Runs from 0 to 1 once after every change of a slider. */
export const PULSE = "pulse";

/** The same in the light and the dark theme: a picture looks as its author checked it. */
export const COLOURS: Readonly<Record<string, string>> = {
  ink: "#14112e",
  white: "#ffffff",
  paper: "#f6f5fa",
  light: "#d3d0e3",
  grey: "#9aa3b5",
  dark: "#4a4764",
  navy: "#2e276c",
  blue: "#2f6fde",
  sky: "#a8d4f5",
  teal: "#0b8f86",
  green: "#2e9e4f",
  yellow: "#f2a900",
  orange: "#e2711d",
  red: "#da2a28",
  pink: "#f0a3b5",
  brown: "#8a5a2b",
  sand: "#d9a766",
};

export interface PictureInput extends Named {
  min: number;
  max: number;
  step: number;
  value: number;
  unit: string | undefined;
  /** Counts whole things, so the picture jumps to the new number. */
  whole: boolean;
  /** Seconds that Play takes from the start to the end. */
  play: number | null;
}

type Kind = "rect" | "circle" | "line" | "poly" | "curve" | "text" | "object";
const KINDS: readonly string[] = ["rect", "circle", "line", "poly", "curve", "text", "object"];
const FIELDS = [
  "when",
  "opacity",
  "rotate",
  "width",
  "mix",
  "shade",
  "x",
  "y",
  "w",
  "h",
  "r",
  "x1",
  "y1",
  "x2",
  "y2",
  "round",
  "size",
  "flip",
] as const;
type Field = (typeof FIELDS)[number];

interface Count {
  id: string;
  count: number;
}
/** A named formula. */
interface Calculation {
  id: string;
  formula: Formula;
}

interface Shape {
  kind: Kind;
  repeat: Count[];
  along: Count | null;
  lets: Calculation[];
  fields: Partial<Record<Field, Formula>>;
  points: [Formula, Formula][];
  text: string;
  /** Which ready-made object. */
  name: string;
  fill: string | null;
  fillTo: string | null;
  stroke: string | null;
  drag: { x: string | undefined; y: string | undefined } | null;
}

export interface PictureData {
  description: string;
  alt: string;
  height: number;
  background: string;
  /** A ready-made backdrop, and where its ground begins. */
  scene: { name: string; ground: number } | null;
  guess: { question: string; options: { text: string; correct: boolean }[]; after: string };
  inputs: PictureInput[];
  values: Calculation[];
  shapes: Shape[];
  outputs: (Calculation & { label: string; unit: string | undefined; decimals: number })[];
  messages: { when: Formula; text: string; tone: Tone }[];
}

/** One thing to draw. Places are in the picture's own units. */
export interface Mark {
  kind: Kind;
  /** `x`, `y`, `w`, `h` for a rect; `x`, `y`, `r` for a circle; for an
   *  object its middle, the ground below it and its height; pairs for the others. */
  at: number[];
  fill: string | null;
  stroke: string | null;
  width: number;
  opacity: number;
  /** Degrees, around the middle of the shape. */
  rotate: number;
  round: number;
  text: string;
  name: string;
  /** Drawn as in a mirror. */
  flip: boolean;
  drag: Shape["drag"];
}

/** Lists that may be missing; `null` when one entry is not as expected. */
const optional = <T>(o: Obj, key: string, read: (entry: Obj) => T | null): T[] | null =>
  key in o ? each(o, key, read) : [];

const colour = (o: Obj, key: string) => COLOURS[str(o, key) ?? ""] ?? null;

/** The data was checked by Rust; this narrows it again at the IPC boundary. */
export function parsePicture(data: unknown): PictureData | null {
  if (!isObj(data) || !isObj(data.guess)) return null;
  const known = new Set<string>([PULSE]);
  const formula = (v: unknown, names: ReadonlySet<string>) =>
    typeof v === "number" || typeof v === "string" ? parseFormula(String(v), names) : null;
  const calculation = (names: Set<string>) => (o: Obj) => {
    const id = str(o, "id");
    const f = formula(o.formula, names);
    if (id === null || !f) return null;
    names.add(id);
    return { id, formula: f };
  };

  const description = str(data, "description");
  const alt = str(data, "alt");
  const question = str(data.guess, "question");
  const after = str(data.guess, "after");
  const options = each(data.guess, "options", (o) => {
    const text = str(o, "text");
    return text === null ? null : { text, correct: o.correct === true };
  });
  const inputs = each(data, "inputs", (o) => {
    const base = named(o);
    const [min, max, step, value] = [num(o, "min"), num(o, "max"), num(o, "step"), num(o, "value")];
    if (!base || min === null || max === null || step === null || value === null) return null;
    known.add(base.id);
    const [unit, whole, play] = [optStr(o, "unit"), o.whole === true, num(o, "play")];
    return { ...base, min, max, step, value, unit, whole, play };
  });
  const values = optional(data, "values", calculation(known));

  const shapes = each(data, "shapes", (o): Shape | null => {
    const kind = str(o, "kind");
    if (kind === null || !KINDS.includes(kind)) return null;
    const name = str(o, "name") ?? "";
    if (kind === "object" && !Object.hasOwn(OBJECTS, name)) return null;
    const own = new Set(known);
    const count = (c: Obj): Count | null => {
      const id = str(c, "id");
      const n = num(c, "count");
      if (id === null || n === null) return null;
      own.add(id);
      return { id, count: n };
    };
    const repeat = optional(o, "repeat", count);
    const along = isObj(o.along) ? count(o.along) : null;
    const lets = optional(o, "let", calculation(own));
    const fields: Shape["fields"] = {};
    for (const key of FIELDS) {
      if (!(key in o)) continue;
      const f = formula(o[key], own);
      if (!f) return null;
      fields[key] = f;
    }
    const points: Shape["points"] = [];
    for (const p of Array.isArray(o.points) ? (o.points as unknown[]) : []) {
      const [x, y] = Array.isArray(p) ? [formula(p[0], own), formula(p[1], own)] : [];
      if (!x || !y) return null;
      points.push([x, y]);
    }
    if (!repeat || !lets) return null;
    const stroke = colour(o, "stroke");
    const open = kind === "line" || kind === "curve";
    const fill = colour(o, "fill");
    const drag = isObj(o.drag) ? { x: optStr(o.drag, "x"), y: optStr(o.drag, "y") } : null;
    return {
      kind: kind as Kind,
      repeat,
      along,
      lets,
      fields,
      points,
      text: str(o, "text") ?? "",
      name,
      // Something without a colour is drawn in ink, never left out.
      fill: fill ?? (open || stroke || kind === "object" ? null : (COLOURS.ink ?? null)),
      fillTo: colour(o, "fill_to"),
      stroke: stroke ?? (open && !fill ? (COLOURS.ink ?? null) : null),
      drag,
    };
  });

  const outputs = optional(data, "outputs", (o) => {
    const base = named(o);
    const f = formula(o.formula, known);
    if (!base || !f) return null;
    known.add(base.id);
    return { ...base, formula: f, unit: optStr(o, "unit"), decimals: num(o, "decimals") ?? 2 };
  });
  const messages = optional(data, "messages", (o) => {
    const when = formula(o.when, known);
    const text = str(o, "text");
    return when && text !== null ? { when, text, tone: tone(o) } : null;
  });
  if (description === null || alt === null || question === null || after === null) return null;
  if (!options || !inputs || !values || !shapes || !outputs || !messages) return null;
  const height = num(data, "height") ?? 300;
  const scene = str(data, "scene");
  return {
    description,
    alt,
    height,
    scene:
      scene !== null && Object.hasOwn(SCENES, scene)
        ? { name: scene, ground: num(data, "ground") ?? height - 50 }
        : null,
    background: colour(data, "background") ?? "#f6f5fa",
    guess: { question, options, after },
    inputs,
    values,
    shapes,
    outputs,
    messages,
  };
}

function put(values: Map<string, number>, list: readonly Calculation[]) {
  for (const { id, formula } of list) {
    const v = formula(values);
    if (v === null) values.delete(id);
    else values.set(id, v);
  }
}

/** Every shared name's value at these slider positions, with the results. */
export function workOut(
  picture: PictureData,
  inputs: ReadonlyMap<string, number>,
  pulse = 1,
): Map<string, number> {
  const values = new Map(inputs).set(PULSE, pulse);
  put(values, picture.values);
  put(values, picture.outputs);
  return values;
}

type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];
const css = (c: Rgb) => `rgb(${c.map((n) => String(Math.round(n))).join(" ")})`;
const share = (x: number) => Math.max(0, Math.min(1, x));

/** What to draw at this moment, from back to front. A shape without a value is left out. */
export function paint(picture: PictureData, shared: ReadonlyMap<string, number>): Mark[] {
  const marks: Mark[] = [];
  // One map for everything: a shape can only use names that it has set itself, or shared ones.
  const v = new Map(shared);
  for (const shape of picture.shapes) {
    const [outer, inner] = shape.repeat;
    for (let i = 0; i < (outer?.count ?? 1); i++) {
      if (outer) v.set(outer.id, i);
      for (let j = 0; j < (inner?.count ?? 1); j++) {
        if (inner) v.set(inner.id, j);
        const mark = one(shape, v);
        if (mark) marks.push(mark);
      }
    }
  }
  return marks;
}

function one(shape: Shape, v: Map<string, number>): Mark | null {
  const { fields } = shape;
  let broken = false;
  const get = (key: Field, otherwise = 0) => {
    const f = fields[key];
    if (!f) return otherwise;
    const x = f(v);
    if (x === null) broken = true;
    return x ?? 0;
  };
  const at: number[] = [];
  if (shape.along) {
    // `x` and `y` are worked out along the line.
    for (let k = 0; k < shape.along.count; k++) {
      v.set(shape.along.id, k);
      put(v, shape.lets);
      if (k === 0 && fields.when && !fields.when(v)) return null;
      at.push(get("x"), get("y"));
    }
  } else {
    put(v, shape.lets);
    if (fields.when && !fields.when(v)) return null;
    if (shape.kind === "rect") at.push(get("x"), get("y"), get("w"), get("h"));
    else if (shape.kind === "circle") at.push(get("x"), get("y"), get("r"));
    else if (shape.kind === "line") at.push(get("x1"), get("y1"), get("x2"), get("y2"));
    else if (shape.kind === "text") at.push(get("x"), get("y"), get("size", 16));
    else if (shape.kind === "object") at.push(get("x"), get("y"), get("h"));
    for (const [x, y] of shape.points) at.push(x(v) ?? NaN, y(v) ?? NaN);
  }
  const opacity = Math.max(0, Math.min(1, get("opacity", 1)));
  let fill = shape.fill;
  if (fields.shade || fields.mix) {
    const grey = 255 * share(get("shade"));
    let from: Rgb = fields.shade
      ? [grey, grey, grey]
      : rgb(fill ?? COLOURS[OBJECTS[shape.name]?.main ?? ""] ?? "#000000");
    if (shape.fillTo && fields.mix) {
      const [to, s] = [rgb(shape.fillTo), share(get("mix"))];
      from = from.map((c, n) => c + ((to[n] ?? 0) - c) * s) as Rgb;
    }
    fill = css(from);
  }
  const mark: Mark = {
    kind: shape.kind,
    at,
    fill,
    stroke: shape.stroke,
    width: get("width", 2),
    opacity,
    rotate: get("rotate"),
    round: get("round"),
    text: shape.text.replace(/\{\s*(\w+)\s*\}/g, (_, name: string) => {
      const x = v.get(name);
      return x === undefined ? "" : show(x, 1);
    }),
    name: shape.name,
    flip: get("flip") !== 0,
    drag: shape.drag,
  };
  return broken || opacity === 0 || at.some((n) => !Number.isFinite(n)) ? null : mark;
}

/** The box around a mark: left, top, right, bottom. */
export function box(mark: Mark): [number, number, number, number] {
  const [x = 0, y = 0, a = 0, b = 0] = mark.at;
  if (mark.kind === "rect") return [x, y, x + a, y + b];
  if (mark.kind === "circle") return [x - a, y - a, x + a, y + a];
  if (mark.kind === "object") {
    const half = (a * (OBJECTS[mark.name]?.w ?? 100)) / 200;
    return [x - half, y - a, x + half, y];
  }
  if (mark.kind === "text") return [x - a * 2, y - a, x + a * 2, y + a];
  const xs = mark.at.filter((_, i) => i % 2 === 0);
  const ys = mark.at.filter((_, i) => i % 2 === 1);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Small things are still easy to take hold of. */
const REACH = 10;

/** The front mark at this place that can be dragged. */
export function grabbed(marks: readonly Mark[], x: number, y: number): Mark["drag"] {
  return (
    marks.findLast((m) => {
      if (!m.drag) return false;
      const [left, top, right, bottom] = box(m);
      return x >= left - REACH && x <= right + REACH && y >= top - REACH && y <= bottom + REACH;
    })?.drag ?? null
  );
}
