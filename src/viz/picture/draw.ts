import { box, COLOURS, WIDTH } from "./model";
import type { Mark, PictureData } from "./model";
import type { ObjectArt } from "./art";
import { OBJECTS, SCENES } from "./objects";

/** Puts the marks on a canvas that is `scale` pixels per picture unit. */
export function draw(
  ctx: CanvasRenderingContext2D,
  marks: readonly Mark[],
  picture: Pick<PictureData, "height" | "background" | "scene">,
  scale: number,
  font: string,
) {
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = picture.background;
  ctx.fillRect(0, 0, WIDTH, picture.height);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const { scene, height } = picture;
  if (scene) {
    const key = `${scene.name} ${String(scene.ground)} ${String(height)} ${String(scale)}`;
    const back = stamp(key, WIDTH * scale, height * scale, (on) => {
      on.scale(scale, scale);
      on.lineJoin = on.lineCap = "round";
      backdrop(on, scene, height);
    });
    if (back) ctx.drawImage(back, 0, 0, WIDTH, height);
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const edge = SCENES[picture.scene?.name ?? ""]?.dark === true;
  for (const mark of marks) {
    ctx.globalAlpha = mark.opacity;
    if (mark.rotate) {
      const [left, top, right, bottom] = box(mark);
      const [x, y] = [(left + right) / 2, (top + bottom) / 2];
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate((mark.rotate * Math.PI) / 180);
      ctx.translate(-x, -y);
    }
    shape(ctx, mark, font, edge);
    if (mark.rotate) ctx.restore();
  }
}

/** Drawn once, then copied: an object is many paths, too many for each of 100 cars in a frame. */
const stamps = new Map<string, HTMLCanvasElement>();
const MOST_STAMPS = 120;

function stamp(
  key: string,
  width: number,
  height: number,
  drawOn: (on: CanvasRenderingContext2D) => void,
): HTMLCanvasElement | null {
  const found = stamps.get(key);
  if (found) return found;
  const made = document.createElement("canvas");
  made.width = Math.max(1, Math.ceil(width));
  made.height = Math.max(1, Math.ceil(height));
  const on = made.getContext("2d");
  if (!on) return null;
  drawOn(on);
  if (stamps.size >= MOST_STAMPS) stamps.clear();
  stamps.set(key, made);
  return made;
}

/** Paths are read once and drawn many times. */
const paths = new Map<string, Path2D>();
function path(d: string): Path2D {
  let found = paths.get(d);
  if (!found) paths.set(d, (found = new Path2D(d)));
  return found;
}

const RAYS = 28;

function backdrop(
  ctx: CanvasRenderingContext2D,
  { name, ground }: NonNullable<PictureData["scene"]>,
  height: number,
) {
  const scene = SCENES[name];
  if (!scene) return;
  const [one, other] = scene.sky;
  ctx.fillStyle = one;
  ctx.fillRect(0, 0, WIDTH, ground);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, WIDTH, ground);
  ctx.clip();
  ctx.fillStyle = other;
  ctx.beginPath();
  if (scene.sun === null) for (let x = 0; x < WIDTH; x += 64) ctx.rect(x, 0, 32, ground);
  else {
    const x = scene.sun * WIDTH;
    for (let i = 0; i < RAYS; i += 2) {
      ctx.moveTo(x, ground);
      for (const at of [i, i + 1]) {
        const turn = (at / RAYS) * 2 * Math.PI;
        ctx.lineTo(x + 900 * Math.cos(turn), ground + 900 * Math.sin(turn));
      }
      ctx.closePath();
    }
  }
  ctx.fill();
  ctx.translate(0, ground);
  for (const far of scene.far) {
    ctx.fillStyle = far.ink;
    ctx.fill(path(far.d));
  }
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, ground, WIDTH, height - ground);
  ctx.clip();
  ctx.translate(0, ground);
  ctx.fillStyle = scene.ground;
  ctx.fillRect(0, 0, WIDTH, height - ground);
  ctx.lineWidth = 2;
  for (const near of scene.near) {
    ctx.strokeStyle = near.ink;
    ctx.stroke(path(near.d));
  }
  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, WIDTH, 2);
  ctx.restore();
}

const INK = COLOURS.ink ?? "#000000";
/** Room around an object for its line and pale edge, in units of the object. */
const ROOM = 12;
/** Objects that grow use the next larger stamp, so that not every size needs its own. */
const STEP = 1.12;

function object(ctx: CanvasRenderingContext2D, mark: Mark, edge: boolean) {
  const art = OBJECTS[mark.name];
  const [x = 0, y = 0, h = 0] = mark.at;
  if (!art || h <= 0) return;
  // Pixels per picture unit; the picture itself is never turned here.
  const scale = ctx.canvas.width / WIDTH;
  const high = STEP ** Math.ceil(Math.log(Math.min(h, 1000)) / Math.log(STEP));
  const size = high / 100;
  const [w, tall] = [art.w + 2 * ROOM, 100 + 2 * ROOM];
  const key = `${mark.name} ${mark.fill ?? ""} ${String(edge)} ${high.toFixed(2)} ${String(scale)}`;
  const made = stamp(key, w * size * scale, tall * size * scale, (on) => {
    on.lineJoin = on.lineCap = "round";
    on.scale(size * scale, size * scale);
    on.translate(w / 2, 100 + ROOM);
    layers(on, art, mark.fill, size, edge);
  });
  if (!made) return;
  const unit = h / 100;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(mark.flip ? -unit : unit, unit);
  ctx.drawImage(made, -w / 2, -100 - ROOM, w, tall);
  ctx.restore();
}

/** How far colour is printed off its line, in units of the object. */
const OFF = 1.6;

let halftone: CanvasPattern | null = null;
function dots(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (halftone) return halftone;
  const tile = document.createElement("canvas");
  tile.width = tile.height = 16;
  const t = tile.getContext("2d");
  if (!t) return null;
  t.fillStyle = INK;
  for (const [x, y] of [
    [4, 4],
    [12, 12],
  ] as const) {
    t.beginPath();
    t.arc(x, y, 2.6, 0, Math.PI * 2);
    t.fill();
  }
  halftone = ctx.createPattern(tile, "repeat");
  halftone?.setTransform(new DOMMatrix().scale(0.32));
  return halftone;
}

/** Draws an object where the context stands, in units of the object. */
function layers(
  ctx: CanvasRenderingContext2D,
  art: ObjectArt,
  fill: string | null,
  size: number,
  edge: boolean,
) {
  // Bold on small objects, never heavy on large ones.
  ctx.lineWidth = Math.min(3.2, Math.max(1.3, 2.6 * size)) / size;
  const colour = (ink: string | undefined) =>
    ink === "main" ? (fill ?? COLOURS[art.main] ?? INK) : (COLOURS[ink ?? "ink"] ?? INK);
  const opacity = ctx.globalAlpha;
  if (edge) {
    const width = ctx.lineWidth;
    ctx.lineWidth = width + 3 / size;
    ctx.strokeStyle = COLOURS.paper ?? INK;
    for (const layer of art.layers) if (layer.as !== "dots") ctx.stroke(path(layer.d));
    ctx.lineWidth = width;
  }
  for (const layer of art.layers) {
    const p = path(layer.d);
    if (layer.as === "line") {
      ctx.strokeStyle = colour(layer.ink);
      ctx.stroke(p);
    } else if (layer.as === "flat") {
      ctx.fillStyle = colour(layer.ink);
      ctx.fill(p);
    } else if (layer.as === "dots") {
      const pattern = dots(ctx);
      if (!pattern) continue;
      ctx.fillStyle = pattern;
      ctx.globalAlpha = opacity * 0.34;
      ctx.fill(p);
      ctx.globalAlpha = opacity;
    } else {
      // White stock shows where the colour misses its line.
      ctx.fillStyle = COLOURS.white ?? INK;
      ctx.fill(p);
      ctx.fillStyle = colour(layer.ink);
      ctx.translate(OFF, OFF);
      ctx.fill(p);
      ctx.translate(-OFF, -OFF);
      ctx.strokeStyle = INK;
      ctx.stroke(p);
    }
  }
}

function shape(ctx: CanvasRenderingContext2D, mark: Mark, font: string, edge: boolean) {
  const [x = 0, y = 0, a = 0, b = 0] = mark.at;
  if (mark.kind === "object") return object(ctx, mark, edge);
  if (mark.kind === "text") {
    if (!mark.fill) return;
    ctx.fillStyle = mark.fill;
    ctx.font = `600 ${String(Math.max(1, a))}px ${font}`;
    ctx.fillText(mark.text, x, y);
    return;
  }
  // The usual case, thousands of times a second: a plain box.
  if (mark.kind === "rect" && !mark.stroke && !mark.round) {
    if (!mark.fill || a <= 0 || b <= 0) return;
    ctx.fillStyle = mark.fill;
    ctx.fillRect(x, y, a, b);
    return;
  }
  ctx.beginPath();
  if (mark.kind === "rect") {
    if (a <= 0 || b <= 0) return;
    ctx.roundRect(x, y, a, b, Math.max(0, mark.round));
  } else if (mark.kind === "circle") {
    if (a <= 0) return;
    ctx.arc(x, y, a, 0, Math.PI * 2);
  } else {
    ctx.moveTo(x, y);
    for (let i = 2; i < mark.at.length; i += 2) ctx.lineTo(mark.at[i] ?? 0, mark.at[i + 1] ?? 0);
    if (mark.kind === "poly") ctx.closePath();
  }
  if (mark.fill) {
    ctx.fillStyle = mark.fill;
    ctx.fill();
  }
  if (mark.stroke && mark.width > 0) {
    ctx.strokeStyle = mark.stroke;
    ctx.lineWidth = mark.width;
    ctx.stroke();
  }
}
