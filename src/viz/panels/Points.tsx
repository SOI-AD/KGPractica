import { useMemo, useRef, useState, useEffect } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import { isObj, optStr, str } from "../../activities/guards";
import type { Obj } from "../../activities/guards";
import { ChartFrame } from "./ChartFrame";
import { clamp, plotX, plotY, show, valueAt } from "./chart";
import type { Axis } from "./chart";
import { each, named, num } from "./data";
import { NotAPanel, Panel } from "./Panel";
import { bestLine, meanPoint, nearest } from "./pointModels";
import type { Point } from "./pointModels";

const PROBE = "probe";

function axis(value: unknown): Axis | null {
  if (!isObj(value)) return null;
  const [label, min, max] = [str(value, "label"), num(value, "min"), num(value, "max")];
  return label === null || min === null || max === null || min >= max ? null : { label, min, max };
}

function parse(data: unknown) {
  if (!isObj(data)) return null;
  const description = str(data, "description");
  const [x, y] = [axis(data.x), axis(data.y)];
  let count = 0;
  const point = (o: Obj): Point | null => {
    const [px, py] = [num(o, "x"), num(o, "y")];
    if (px === null || py === null) return null;
    count += 1;
    const label = optStr(o, "label") ?? `Point ${String(count)}`;
    return { id: `point-${String(count)}`, label, x: px, y: py, group: optStr(o, "group") };
  };
  const points = each(data, "points", point);
  const groups = "groups" in data ? each(data, "groups", named) : [];
  const probe = isObj(data.probe) ? point(data.probe) : null;
  const model = data.model;
  if (description === null || !x || !y || !points?.length || !groups) return null;
  if (model !== "line" && model !== "nearest" && model !== "mean") return null;
  if (model === "nearest" && !probe) return null;
  const all = model === "nearest" && probe ? [...points, { ...probe, id: PROBE }] : points;
  return {
    description,
    x,
    y,
    points: all,
    groups,
    model,
    neighbours: num(data, "neighbours") ?? 1,
  };
}

/** viz:points@1: move points by dragging or with the arrow keys; the result follows. */
export function Points({ data }: { data: unknown }) {
  const panel = useMemo(() => parse(data), [data]);
  const [moved, setMoved] = useState<Record<string, { x: number; y: number }>>({});
  const svg = useRef<SVGSVGElement>(null);
  /** The point being dragged and the one pointer moving it; a second finger is ignored. */
  const dragging = useRef<{ id: string; pointer: number } | null>(null);
  // Switching windows mid-drag ends the drag, so the next drag starts clean.
  useEffect(() => {
    const end = () => {
      dragging.current = null;
    };
    window.addEventListener("blur", end);
    return () => window.removeEventListener("blur", end);
  }, []);
  if (!panel) return <NotAPanel />;
  const { x, y, model, groups } = panel;
  const points = panel.points.map((p) => ({ ...p, ...moved[p.id] }));
  const examples = points.filter((p) => p.id !== PROBE);
  const probe = points.find((p) => p.id === PROBE);
  const place = (id: string, to: { x: number; y: number }) =>
    setMoved((old) => ({ ...old, [id]: { x: clamp(to.x, x), y: clamp(to.y, y) } }));

  const onPointerMove = (e: PointerEvent) => {
    const d = dragging.current;
    if (d && d.pointer === e.pointerId && svg.current)
      place(d.id, valueAt(svg.current, e.clientX, e.clientY, x, y));
  };
  const drop = (e: PointerEvent) => {
    if (dragging.current?.pointer === e.pointerId) dragging.current = null;
  };
  const onKeyDown = (e: KeyboardEvent, p: Point) => {
    const part = e.shiftKey ? 100 : 20;
    const [dx, dy] = [(x.max - x.min) / part, (y.max - y.min) / part];
    const by: Record<string, [number, number]> = {
      ArrowLeft: [-dx, 0],
      ArrowRight: [dx, 0],
      ArrowUp: [0, dy],
      ArrowDown: [0, -dy],
    };
    const step = by[e.key];
    if (!step) return;
    e.preventDefault();
    place(p.id, { x: p.x + step[0], y: p.y + step[1] });
  };

  const line = model === "line" ? bestLine(examples) : null;
  const mean = model === "mean" ? meanPoint(examples) : null;
  const vote =
    model === "nearest" && probe ? nearest(probe, examples, panel.neighbours, x, y) : null;
  const groupName = (id: string | null | undefined) => groups.find((g) => g.id === id)?.label ?? "";
  const series = (p: Point) =>
    Math.max(
      0,
      groups.findIndex((g) => g.id === p.group),
    ) + 1;

  let result = "";
  if (line) {
    const sign = line.intercept < 0 ? "−" : "+";
    result = `Best line: ${y.label} = ${show(line.slope)} × ${x.label} ${sign} ${show(Math.abs(line.intercept))}. Average squared error: ${show(line.error)}.`;
  } else if (model === "line") {
    result = "All the points are above each other, so there is no best line.";
  } else if (mean) {
    result = `Average: ${x.label} ${show(mean.x)}, ${y.label} ${show(mean.y)}.`;
  } else if (vote && probe) {
    result = vote.group
      ? `${probe.label} looks like ${groupName(vote.group)}. Votes: ${String(vote.votes)} of the ${String(vote.closest.length)} nearest.`
      : `${probe.label} is a tie between groups.`;
  }

  return (
    <Panel
      description={panel.description}
      onReset={Object.keys(moved).length ? () => setMoved({}) : undefined}
    >
      {groups.length > 0 && (
        <ul className="chart-key">
          {groups.map((g, i) => (
            <li key={g.id}>
              <svg viewBox="-12 -9 24 18" aria-hidden="true">
                <Mark series={i + 1} />
              </svg>
              {g.label}
            </li>
          ))}
        </ul>
      )}
      <ChartFrame
        ref={svg}
        x={x}
        y={y}
        role="group"
        aria-label={`${y.label} against ${x.label}`}
        onPointerMove={onPointerMove}
        onPointerUp={drop}
        onPointerCancel={drop}
        onLostPointerCapture={drop}
      >
        {line && <BestLine line={line} x={x} y={y} />}
        {line &&
          examples.map((p) => (
            <line
              key={p.id}
              className="chart-link"
              x1={plotX(x, p.x)}
              x2={plotX(x, p.x)}
              y1={plotY(y, p.y)}
              y2={plotY(y, clamp(line.slope * p.x + line.intercept, y))}
            />
          ))}
        {probe &&
          vote?.closest.map((p) => (
            <line
              key={p.id}
              className="chart-link"
              x1={plotX(x, probe.x)}
              y1={plotY(y, probe.y)}
              x2={plotX(x, p.x)}
              y2={plotY(y, p.y)}
            />
          ))}
        {mean && (
          <path
            className="chart-mean"
            d="M-11 0H11M0 -11V11"
            transform={`translate(${String(plotX(x, mean.x))} ${String(plotY(y, mean.y))})`}
          />
        )}
        {points.map((p) => (
          <g
            key={p.id}
            className="chart-point"
            role="button"
            tabIndex={0}
            aria-roledescription="movable point"
            aria-label={`${p.label}${p.group ? `, ${groupName(p.group)}` : ""}: ${x.label} ${show(p.x)}, ${y.label} ${show(p.y)}`}
            transform={`translate(${String(plotX(x, p.x))} ${String(plotY(y, p.y))})`}
            onKeyDown={(e) => onKeyDown(e, p)}
            onPointerDown={(e) => {
              if (e.button !== 0 || !e.isPrimary || dragging.current) return;
              dragging.current = { id: p.id, pointer: e.pointerId };
              svg.current?.setPointerCapture(e.pointerId);
            }}
          >
            <circle className="chart-hit" r="16" />
            {p.id === PROBE ? (
              <path className="chart-probe" d="M0 -10L10 0L0 10L-10 0Z" />
            ) : (
              <Mark series={series(p)} />
            )}
          </g>
        ))}
      </ChartFrame>
      <p className="muted panel-hint">
        Drag a point, or press Tab to choose one and move it with the arrow keys.
      </p>
      <p className="panel-result" aria-live="polite">
        {result}
      </p>
    </Panel>
  );
}

/** Each group has its own shape as well as its own colour. */
function Mark({ series }: { series: number }) {
  const className = `chart-mark series-${String(series)}`;
  if (series === 2) return <rect className={className} x="-6.5" y="-6.5" width="13" height="13" />;
  if (series === 3) return <path className={className} d="M0 -8L8 6H-8Z" />;
  return <circle className={className} r="7" />;
}

/** The part of the line that is inside the chart. */
function BestLine({
  line,
  x,
  y,
}: {
  line: { slope: number; intercept: number };
  x: Axis;
  y: Axis;
}) {
  const inside = (px: number) => {
    const py = line.slope * px + line.intercept;
    const edge = clamp(py, y);
    return edge === py ? { x: px, y: py } : { x: (edge - line.intercept) / line.slope, y: edge };
  };
  const [a, b] = [inside(x.min), inside(x.max)];
  return (
    <line
      className="chart-line series-1"
      x1={plotX(x, a.x)}
      y1={plotY(y, a.y)}
      x2={plotX(x, b.x)}
      y2={plotY(y, b.y)}
    />
  );
}
