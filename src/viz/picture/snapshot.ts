import { show } from "../panels/chart";
import { draw } from "./draw";
import { paint, parsePicture, PULSE, WIDTH, workOut } from "./model";
import type { PictureData } from "./model";

/** One picture at one moment, with a line that says which. */
export interface Frame {
  title: string;
  inputs: Map<string, number>;
  pulse: number;
}

const MOST = 8;

/** The moments that show best whether a picture works: the start, and each slider's ends. */
export function frames(picture: PictureData): Frame[] {
  const start = new Map(picture.inputs.map((i) => [i.id, i.value]));
  const all = picture.inputs.map((i) => `${i.id} = ${show(i.value, 2)}`).join(", ");
  const out: Frame[] = [{ title: `Start: ${all}`, inputs: start, pulse: 1 }];
  for (const i of picture.inputs) {
    const shares = i.play === null ? [0, 1] : [1 / 3, 2 / 3, 1];
    for (const share of shares) {
      const value = i.min + (i.max - i.min) * share;
      if (value === i.value) continue;
      out.push({
        title: `${i.id} = ${show(value, 2)}, the rest as at the start`,
        inputs: new Map(start).set(i.id, value),
        pulse: 1,
      });
    }
  }
  return out.slice(0, MOST - 1).concat({
    title: `Start, in the middle of a change (${PULSE} = 0.5)`,
    inputs: start,
    pulse: 0.5,
  });
}

const FRAME = 480;
const TITLE = 26;
const GAP = 8;

/** All moments on one sheet, as a PNG in base64, for the course's AI to look at (ADR-0056). */
export function sheet(data: unknown): string | null {
  const picture = parsePicture(data);
  if (!picture) return null;
  const all = frames(picture);
  const scale = FRAME / WIDTH;
  const high = Math.round(picture.height * scale);
  const page = document.createElement("canvas");
  page.width = 2 * FRAME + 3 * GAP;
  page.height = Math.ceil(all.length / 2) * (high + TITLE + GAP) + GAP;
  const one = document.createElement("canvas");
  one.width = FRAME;
  one.height = high;
  const [on, ctx] = [page.getContext("2d"), one.getContext("2d")];
  if (!on || !ctx) return null;
  on.fillStyle = "#ffffff";
  on.fillRect(0, 0, page.width, page.height);
  on.font = "14px sans-serif";
  on.textBaseline = "middle";
  all.forEach((frame, i) => {
    const x = GAP + (i % 2) * (FRAME + GAP);
    const y = GAP + Math.floor(i / 2) * (high + TITLE + GAP);
    const marks = paint(picture, workOut(picture, frame.inputs, frame.pulse));
    draw(ctx, marks, picture, scale, "sans-serif");
    on.fillStyle = "#14112e";
    on.fillText(frame.title, x, y + TITLE / 2, FRAME);
    on.drawImage(one, x, y + TITLE);
    on.strokeStyle = "#9aa3b5";
    on.strokeRect(x - 0.5, y + TITLE - 0.5, FRAME + 1, high + 1);
  });
  return page.toDataURL("image/png").replace(/^data:image\/png;base64,/, "");
}
