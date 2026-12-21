import { useId } from "react";
import type { ReactNode } from "react";
import { Unsupported } from "../../markdown/blocks/Unsupported";
import { Button } from "../../ui/components/Button";
import { highlight } from "../../ui/syntax";
import type { Named } from "./data";

/** The frame every "Try it" panel shares (ADR-0040): what to do, the panel, and Reset. */
export function Panel({
  title = "Try it",
  description,
  onReset,
  children,
}: {
  title?: string;
  description: string;
  /** Shown only when there is something to put back. */
  onReset?: (() => void) | undefined;
  children: ReactNode;
}) {
  return (
    <figure className="panel">
      <figcaption className="panel-head">
        <span className="panel-tag">{title}</span>
        <span className="panel-description">{description}</span>
        {onReset && (
          <Button variant="ghost" className="btn-sm" onClick={onReset}>
            Reset
          </Button>
        )}
      </figcaption>
      {children}
    </figure>
  );
}

export function NotAPanel() {
  return <Unsupported what="This panel" detail="Its data is not in the expected format." />;
}

/** One choice out of a few, shown side by side. */
export function Choices({
  legend,
  options,
  value,
  onChange,
}: {
  legend: string;
  options: Named[];
  value: string;
  onChange: (id: string) => void;
}) {
  const name = useId();
  return (
    <fieldset className="scene-scenarios">
      <legend className="visually-hidden">{legend}</legend>
      {options.map((o) => (
        <label key={o.id} className={o.id === value ? "checked" : undefined}>
          <input
            type="radio"
            name={name}
            value={o.id}
            checked={o.id === value}
            onChange={() => onChange(o.id)}
          />
          {o.label}
        </label>
      ))}
    </fieldset>
  );
}

/** Code with line numbers, where some lines are pointed out by a bar and a mark. */
export function CodeLines({
  code,
  language,
  marked,
  markLabel,
}: {
  code: string;
  language: string;
  marked: readonly number[];
  /** What a marked line means, for screen readers: "changed", "running now". */
  markLabel: string;
}) {
  return (
    <ol className="panel-code">
      {code.split("\n").map((line, i) => {
        const on = marked.includes(i + 1);
        return (
          <li key={i} className={on ? "is-marked" : undefined}>
            <code>{line ? highlight(line, language) : " "}</code>
            {on && <span className="visually-hidden"> ({markLabel})</span>}
          </li>
        );
      })}
    </ol>
  );
}
