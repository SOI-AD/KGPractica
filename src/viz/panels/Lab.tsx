import { useId, useMemo, useState } from "react";
import type { PointerEvent } from "react";
import { isObj, optStr, str } from "../../activities/guards";
import { ChartFrame } from "./ChartFrame";
import { FRAME, H, clamp, fit, plotX, plotY, show, valueAt } from "./chart";
import type { Axis } from "./chart";
import { each, named, num, tone } from "./data";
import { parseFormula } from "./formula";
import type { Formula } from "./formula";
import { NotAPanel, Panel } from "./Panel";

const SAMPLES = 80;

interface Chart {
  over: string;
  label: string;
  lines: { label: string; formula: Formula }[];
}

function parse(data: unknown) {
  if (!isObj(data)) return null;
  const description = str(data, "description");
  const known = new Set<string>();
  const inputs = each(data, "inputs", (o) => {
    const base = named(o);
    const [min, max, step, value] = [num(o, "min"), num(o, "max"), num(o, "step"), num(o, "value")];
    if (!base || min === null || max === null || step === null || value === null) return null;
    known.add(base.id);
    return { ...base, min, max, step, value, unit: optStr(o, "unit") };
  });
  // In order: a result may use the ones before it, never itself or a later one.
  const outputs = each(data, "outputs", (o) => {
    const base = named(o);
    const formula = parseFormula(str(o, "formula") ?? "", known);
    if (!base || !formula) return null;
    known.add(base.id);
    return { ...base, formula, unit: optStr(o, "unit"), decimals: num(o, "decimals") ?? 2 };
  });
  const messages = !("messages" in data)
    ? []
    : each(data, "messages", (o) => {
        const when = parseFormula(str(o, "when") ?? "", known);
        const text = str(o, "text");
        return when && text !== null ? { when, text, tone: tone(o) } : null;
      });
  if (description === null || !inputs?.length || !outputs || !messages) return null;
  let chart: Chart | null = null;
  if (isObj(data.chart)) {
    const lines = each(data.chart, "lines", (o) => {
      const formula = parseFormula(str(o, "formula") ?? "", known);
      const label = str(o, "label");
      return formula && label !== null ? { label, formula } : null;
    });
    if (!lines) return null;
    chart = { over: str(data.chart, "over") ?? "", label: str(data.chart, "y_label") ?? "", lines };
  }
  return { description, inputs, outputs, messages, chart };
}

type LabData = NonNullable<ReturnType<typeof parse>>;

/** Every name's value for these slider positions; a result without a value is left out. */
function workOut(lab: LabData, inputs: ReadonlyMap<string, number>) {
  const values = new Map(inputs);
  for (const output of lab.outputs) {
    const value = output.formula(values);
    if (value !== null) values.set(output.id, value);
  }
  return values;
}

const withUnit = (text: string, unit: string | undefined) => (unit ? `${text} ${unit}` : text);

/** viz:lab@1: sliders whose results, message and chart follow at once. */
export function Lab({ data }: { data: unknown }) {
  const lab = useMemo(() => parse(data), [data]);
  const start = useMemo(() => new Map(lab?.inputs.map((i) => [i.id, i.value])), [lab]);
  const [inputs, setInputs] = useState(start);
  const id = useId();
  if (!lab) return <NotAPanel />;
  const values = workOut(lab, inputs);
  const message = lab.messages.find((m) => (m.when(values) ?? 0) !== 0);
  const set = (key: string, value: number) => setInputs((old) => new Map(old).set(key, value));
  const changed = lab.inputs.some((i) => inputs.get(i.id) !== i.value);
  return (
    <Panel
      description={lab.description}
      onReset={changed ? () => setInputs(new Map(start)) : undefined}
    >
      <div className={lab.chart ? "panel-split" : undefined}>
        <div>
          {lab.inputs.map((input) => {
            const value = inputs.get(input.id) ?? input.value;
            const text = withUnit(show(value, 6), input.unit);
            return (
              <div key={input.id} className="lab-input">
                <label htmlFor={`${id}-${input.id}`}>{input.label}</label>
                <span aria-hidden="true">{text}</span>
                <input
                  id={`${id}-${input.id}`}
                  type="range"
                  min={input.min}
                  max={input.max}
                  step={input.step}
                  value={value}
                  aria-valuetext={text}
                  onChange={(e) => set(input.id, Number(e.target.value))}
                />
              </div>
            );
          })}
          <dl className="lab-results" aria-live="polite">
            {lab.outputs.map((o) => {
              const value = values.get(o.id);
              return (
                <div key={o.id}>
                  <dt>{o.label}</dt>
                  <dd>
                    {value === undefined
                      ? "Not possible"
                      : withUnit(show(value, o.decimals), o.unit)}
                  </dd>
                </div>
              );
            })}
          </dl>
        </div>
        {lab.chart && <LabChart lab={lab} chart={lab.chart} inputs={inputs} onMove={set} />}
      </div>
      {message && (
        <p className={`panel-result tone-${message.tone}`} aria-live="polite">
          {message.text}
        </p>
      )}
    </Panel>
  );
}

function LabChart({
  lab,
  chart,
  inputs,
  onMove,
}: {
  lab: LabData;
  chart: Chart;
  inputs: ReadonlyMap<string, number>;
  onMove: (id: string, value: number) => void;
}) {
  const over = lab.inputs.find((i) => i.id === chart.over);
  if (!over) return null;
  const x: Axis = {
    label: withUnit(over.label, over.unit && `(${over.unit})`),
    min: over.min,
    max: over.max,
  };
  const at = (value: number) => {
    const values = workOut(lab, new Map(inputs).set(over.id, value));
    return chart.lines.map((l) => l.formula(values));
  };
  const samples = Array.from({ length: SAMPLES + 1 }, (_, i) => {
    const value = over.min + ((over.max - over.min) * i) / SAMPLES;
    return { value, results: at(value) };
  });
  const now = inputs.get(over.id) ?? over.value;
  const current = at(now);
  const y = fit(
    chart.label,
    [...samples.flatMap((s) => s.results), ...current].filter((v) => v !== null),
  );
  // Pointing at the chart moves the slider, so every point of the line can be read.
  const move = (e: PointerEvent<SVGSVGElement>) => {
    if (e.type === "pointermove" && e.buttons === 0) return;
    const value = valueAt(e.currentTarget, e.clientX, e.clientY, x, y).x;
    const stepped = over.min + Math.round((value - over.min) / over.step) * over.step;
    onMove(over.id, clamp(Number(stepped.toPrecision(12)), over));
  };
  return (
    <div>
      <ul className="chart-key">
        {chart.lines.map((line, i) => {
          const v = current[i];
          return (
            <li key={line.label}>
              <svg viewBox="0 0 24 8" aria-hidden="true">
                <line
                  className={`chart-line series-${String(i + 1)}`}
                  x1="1"
                  x2="23"
                  y1="4"
                  y2="4"
                />
              </svg>
              {line.label}: <strong>{v == null ? "none" : show(v)}</strong>
            </li>
          );
        })}
      </ul>
      <ChartFrame
        x={x}
        y={y}
        role="img"
        aria-label={`Chart of ${chart.label} against ${over.label}, now at ${withUnit(show(now, 6), over.unit)}`}
        onPointerDown={move}
        onPointerMove={move}
      >
        <line
          className="chart-now"
          x1={plotX(x, now)}
          x2={plotX(x, now)}
          y1={FRAME.top}
          y2={H - FRAME.bottom}
        />
        {chart.lines.map((line, i) => {
          let pen = "M";
          const path = samples
            .map((s) => {
              const v = s.results[i];
              if (v == null) {
                pen = "M";
                return "";
              }
              const part = `${pen}${plotX(x, s.value).toFixed(1)} ${plotY(y, v).toFixed(1)}`;
              pen = "L";
              return part;
            })
            .join("");
          const v = current[i];
          return (
            <g key={line.label}>
              <path className={`chart-line series-${String(i + 1)}`} d={path} />
              {v != null && (
                <circle
                  className={`chart-mark series-${String(i + 1)}`}
                  cx={plotX(x, now)}
                  cy={plotY(y, v)}
                  r="5.5"
                />
              )}
            </g>
          );
        })}
      </ChartFrame>
    </div>
  );
}
