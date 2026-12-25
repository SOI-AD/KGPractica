/**
 * Ready-made objects and backdrops for viz:picture@1 (ADR-0056), drawn like a Sivakasi matchbox
 * label: flat ink, a bold line, halftone shade, and colour printed slightly off its line.
 *
 * An object is 100 high. It stands on y = 0, y is negative above it, and x = 0 is its middle.
 */
export interface Layer {
  d: string;
  /** A colour of the picture, or `main`: the one that `fill` changes. */
  ink?: string;
  /** `line`: only a line. `dots`: halftone shade. `flat`: ink without a line. */
  as?: "line" | "dots" | "flat";
}
export interface ObjectArt {
  /** Width for a height of 100. */
  w: number;
  main: string;
  layers: Layer[];
}

export const n = (x: number) => String(Math.round(x * 100) / 100);
export const p = (...xs: number[]) => xs.map(n).join(" ");
export const rect = (x: number, y: number, w: number, h: number, r = 0) =>
  r
    ? `M${p(x + r, y)}h${n(w - 2 * r)}a${p(r, r, 0, 0, 1, r, r)}v${n(h - 2 * r)}a${p(r, r, 0, 0, 1, -r, r)}h${n(2 * r - w)}a${p(r, r, 0, 0, 1, -r, -r)}v${n(2 * r - h)}a${p(r, r, 0, 0, 1, r, -r)}z`
    : `M${p(x, y)}h${n(w)}v${n(h)}h${n(-w)}z`;
export const oval = (x: number, y: number, rx: number, ry = rx) =>
  `M${p(x - rx, y)}a${p(rx, ry, 0, 1, 1, 2 * rx, 0)}a${p(rx, ry, 0, 1, 1, -2 * rx, 0)}z`;
export const many = (count: number, one: (i: number) => string) =>
  Array.from({ length: count }, (_, i) => one(i)).join("");
export const turn = (i: number, of: number, r: number): [number, number] => [
  r * Math.sin((i / of) * 2 * Math.PI),
  -r * Math.cos((i / of) * 2 * Math.PI),
];
export const star = (x: number, y: number, points: number, r: number, inner: number) =>
  many(points * 2, (i) => {
    const [dx, dy] = turn(i, points * 2, i % 2 ? inner : r);
    return `${i ? "L" : "M"}${p(x + dx, y + dy)}`;
  }) + "z";

export const f = (d: string, ink = "main"): Layer => ({ d, ink });
export const flat = (d: string, ink = "main"): Layer => ({ d, ink, as: "flat" });
export const line = (d: string, ink = "ink"): Layer => ({ d, ink, as: "line" });
export const dots = (d: string): Layer => ({ d, as: "dots" });
export const art = (w: number, main: string, ...layers: Layer[]): ObjectArt => ({
  w,
  main,
  layers,
});

export const wheel = (x: number, r: number): Layer[] => [
  f(oval(x, -r, r), "ink"),
  f(oval(x, -r, r * 0.5), "light"),
];
export const smile = (x: number, y: number, s = 1): Layer[] => [
  flat(oval(x - 4 * s, y, 1.2 * s) + oval(x + 4 * s, y, 1.2 * s), "ink"),
  line(`M${p(x - 3.5 * s, y + 4.5 * s)}q${p(3.5 * s, 3.5 * s, 7 * s, 0)}`),
];
