import { box, WIDTH } from "./model";
import type { Mark } from "./model";

/** Puts the marks on a canvas that is `scale` pixels per picture unit. */
export function draw(
  ctx: CanvasRenderingContext2D,
  marks: readonly Mark[],
  height: number,
  background: string,
  scale: number,
  font: string,
) {
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, WIDTH, height);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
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
    shape(ctx, mark, font);
    if (mark.rotate) ctx.restore();
  }
}

function shape(ctx: CanvasRenderingContext2D, mark: Mark, font: string) {
  const [x = 0, y = 0, a = 0, b = 0] = mark.at;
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
