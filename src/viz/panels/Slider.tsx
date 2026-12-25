import { useId } from "react";
import { show } from "./chart";
import type { Named } from "./data";

export const withUnit = (text: string, unit: string | undefined) =>
  unit ? `${text} ${unit}` : text;

/** One slider with its value, for the panels whose results follow it. */
export function Slider({
  input,
  value,
  onChange,
}: {
  input: Named & { min: number; max: number; step: number; unit: string | undefined };
  value: number;
  onChange: (value: number) => void;
}) {
  const id = useId();
  const text = withUnit(show(value, 6), input.unit);
  return (
    <div className="lab-input">
      <label htmlFor={id}>{input.label}</label>
      <span aria-hidden="true">{text}</span>
      <input
        id={id}
        type="range"
        min={input.min}
        max={input.max}
        step={input.step}
        value={value}
        aria-valuetext={text}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  );
}

/** The results at these values. */
export function Results({
  outputs,
  values,
  quiet = false,
}: {
  outputs: (Named & { unit: string | undefined; decimals: number })[];
  values: ReadonlyMap<string, number>;
  /** Not read aloud, while they change many times a second. */
  quiet?: boolean;
}) {
  return (
    <dl className="lab-results" aria-live={quiet ? "off" : "polite"}>
      {outputs.map((o) => {
        const value = values.get(o.id);
        return (
          <div key={o.id}>
            <dt>{o.label}</dt>
            <dd>
              {value === undefined ? "Not possible" : withUnit(show(value, o.decimals), o.unit)}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
