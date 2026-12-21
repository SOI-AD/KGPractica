export interface Point {
  id: string;
  label: string;
  x: number;
  y: number;
  group: string | undefined;
}

export function meanPoint(points: Point[]) {
  const n = points.length || 1;
  return {
    x: points.reduce((s, p) => s + p.x, 0) / n,
    y: points.reduce((s, p) => s + p.y, 0) / n,
  };
}

/** The least-squares line and its average squared error; `null` when every x is the same. */
export function bestLine(points: Point[]) {
  const mean = meanPoint(points);
  const spread = points.reduce((s, p) => s + (p.x - mean.x) ** 2, 0);
  if (spread < 1e-12) return null;
  const slope = points.reduce((s, p) => s + (p.x - mean.x) * (p.y - mean.y), 0) / spread;
  const intercept = mean.y - slope * mean.x;
  const error =
    points.reduce((s, p) => s + (p.y - slope * p.x - intercept) ** 2, 0) / points.length;
  return { slope, intercept, error };
}

interface Range {
  min: number;
  max: number;
}

/**
 * The closest points and the group most of them belong to. Distances use each axis's own range,
 * as they look on the chart, so an axis with large numbers does not decide everything.
 */
export function nearest(probe: Point, points: Point[], count: number, x: Range, y: Range) {
  const distance = (p: Point) =>
    Math.hypot((p.x - probe.x) / (x.max - x.min), (p.y - probe.y) / (y.max - y.min));
  const closest = [...points].sort((a, b) => distance(a) - distance(b)).slice(0, count);
  const votes = new Map<string, number>();
  for (const p of closest) if (p.group) votes.set(p.group, (votes.get(p.group) ?? 0) + 1);
  const ranked = [...votes].sort((a, b) => b[1] - a[1]);
  const [first, second] = ranked;
  const tie = !first || first[1] === second?.[1];
  return { closest, group: tie ? null : first[0], votes: first?.[1] ?? 0 };
}
