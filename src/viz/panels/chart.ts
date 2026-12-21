/** Shared chart frame for the lab and points panels: one x axis, one y axis, a light grid. */
export const W = 560;
export const H = 340;
export const FRAME = { left: 56, right: 22, top: 14, bottom: 46 };

export interface Axis {
  label: string;
  min: number;
  max: number;
}

export const plotX = (a: Axis, v: number) =>
  FRAME.left + ((v - a.min) / (a.max - a.min)) * (W - FRAME.left - FRAME.right);
export const plotY = (a: Axis, v: number) =>
  H - FRAME.bottom - ((v - a.min) / (a.max - a.min)) * (H - FRAME.top - FRAME.bottom);

export const clamp = (v: number, a: { min: number; max: number }) =>
  Math.min(a.max, Math.max(a.min, v));

/** The value under a pointer, kept inside the axis. */
export function valueAt(svg: SVGSVGElement, clientX: number, clientY: number, x: Axis, y: Axis) {
  const box = svg.getBoundingClientRect();
  const px = ((clientX - box.left) / (box.width || 1)) * W;
  const py = ((clientY - box.top) / (box.height || 1)) * H;
  return {
    x: clamp(x.min + ((px - FRAME.left) / (W - FRAME.left - FRAME.right)) * (x.max - x.min), x),
    y: clamp(
      y.min + ((H - FRAME.bottom - py) / (H - FRAME.top - FRAME.bottom)) * (y.max - y.min),
      y,
    ),
  };
}

function tickStep({ min, max }: { min: number; max: number }): number {
  const rough = (max - min) / 5;
  const power = 10 ** Math.floor(Math.log10(rough));
  return ([1, 2, 5, 10].find((m) => m * power >= rough) ?? 10) * power;
}

/** Round tick values (1, 2 or 5 times a power of ten), about five of them. */
export function ticks(range: { min: number; max: number }): number[] {
  const step = tickStep(range);
  const out: number[] = [];
  for (let i = Math.ceil(range.min / step - 1e-9); i * step <= range.max + step * 1e-9; i++) {
    out.push(Number((i * step).toPrecision(12)));
  }
  return out;
}

/** An axis that starts at zero, fits the values, and ends on a round number. */
export function fit(label: string, values: number[]): Axis {
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  if (min === max) return { label, min, max: min + 1 };
  const step = tickStep({ min, max });
  return {
    label,
    min: Math.floor(min / step + 1e-9) * step,
    max: Math.ceil(max / step - 1e-9) * step,
  };
}

export const show = (v: number, decimals = 2) =>
  new Intl.NumberFormat("en", { maximumFractionDigits: decimals }).format(v);
