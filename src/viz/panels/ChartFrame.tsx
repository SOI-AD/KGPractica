import type { ComponentProps, ReactNode } from "react";
import { FRAME, H, W, plotX, plotY, show, ticks } from "./chart";
import type { Axis } from "./chart";

/** Large numbers are shortened ("20K") so they fit beside the axis. */
const tickText = (t: number) =>
  Math.abs(t) < 10000
    ? show(t)
    : new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(t);

/** Axes, grid and labels; the panel draws its marks on top. */
export function ChartFrame({
  x,
  y,
  children,
  ...svg
}: { x: Axis; y: Axis; children: ReactNode } & Omit<ComponentProps<"svg">, "x" | "y">) {
  return (
    <svg viewBox={`0 0 ${String(W)} ${String(H)}`} className="panel-chart" {...svg}>
      <g aria-hidden="true">
        {ticks(y).map((t) => (
          <g key={t}>
            <line
              className="chart-grid"
              x1={FRAME.left}
              x2={W - FRAME.right}
              y1={plotY(y, t)}
              y2={plotY(y, t)}
            />
            <text x={FRAME.left - 8} y={plotY(y, t) + 4} textAnchor="end">
              {tickText(t)}
            </text>
          </g>
        ))}
        {ticks(x).map((t) => (
          <text key={t} x={plotX(x, t)} y={H - FRAME.bottom + 18} textAnchor="middle">
            {tickText(t)}
          </text>
        ))}
        <line
          className="chart-axis"
          x1={FRAME.left}
          x2={W - FRAME.right}
          y1={H - FRAME.bottom}
          y2={H - FRAME.bottom}
        />
        <text
          className="chart-title"
          x={(FRAME.left + W - FRAME.right) / 2}
          y={H - 6}
          textAnchor="middle"
        >
          {x.label}
        </text>
        <text
          className="chart-title"
          transform={`translate(14 ${String((H - FRAME.bottom + FRAME.top) / 2)}) rotate(-90)`}
          textAnchor="middle"
        >
          {y.label}
        </text>
      </g>
      {children}
    </svg>
  );
}
