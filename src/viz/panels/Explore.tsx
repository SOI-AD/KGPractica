import { useEffect, useMemo, useState } from "react";
import { isObj, optStr, str } from "../../activities/guards";
import { LessonImage } from "../../markdown/blocks/LessonImage";
import { Button } from "../../ui/components/Button";
import { each, named, num, picture } from "./data";
import { NotAPanel, Panel } from "./Panel";

const STEP_MS = 1600;

function parse(data: unknown) {
  if (!isObj(data)) return null;
  const description = str(data, "description");
  const parts = each(data, "parts", (o) => {
    const base = named(o);
    const detail = str(o, "detail");
    if (!base || detail === null) return null;
    return { ...base, detail, code: optStr(o, "code"), x: num(o, "x") ?? 0, y: num(o, "y") ?? 0 };
  });
  if (description === null || !parts?.length) return null;
  return { description, parts, image: picture(data), flow: data.layout === "flow" };
}

/** viz:explore@1: choose a card, a stage of a flow, or a place on a picture to read about it. */
export function Explore({ data }: { data: unknown }) {
  const panel = useMemo(() => parse(data), [data]);
  const [selected, setSelected] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const count = panel?.parts.length ?? 0;

  // Runs once, only after Play, and stops at the last stage (DESIGN §11).
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => {
      const next = (selected ?? -1) + 1;
      setSelected(Math.min(next, count - 1));
      if (next >= count - 1) setPlaying(false);
    }, STEP_MS);
    return () => clearTimeout(timer);
  }, [count, playing, selected]);

  if (!panel) return <NotAPanel />;
  const { flow, image, parts } = panel;
  const current = selected === null ? undefined : parts[selected];
  const choose = (i: number) => {
    setPlaying(false);
    setSelected(i);
  };
  const play = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (selected === null || selected >= count - 1) setSelected(0);
    setPlaying(true);
  };
  return (
    <Panel description={panel.description}>
      {flow && (
        <p className="panel-actions">
          <Button variant="primary" onClick={play}>
            {playing ? "Pause" : "Play"}
          </Button>
        </p>
      )}
      <div
        className={`explore ${image ? "explore-picture" : flow ? "explore-flow" : "explore-cards"}`}
      >
        {image && <LessonImage src={image.src} alt={image.alt} />}
        <ol>
          {parts.map((part, i) => (
            <li
              key={part.id}
              style={image ? { left: `${String(part.x)}%`, top: `${String(part.y)}%` } : undefined}
              className={flow && selected !== null && i <= selected ? "is-reached" : undefined}
            >
              <button type="button" aria-pressed={i === selected} onClick={() => choose(i)}>
                <span className="explore-number" aria-hidden="true">
                  {i + 1}
                </span>
                {part.label}
              </button>
            </li>
          ))}
        </ol>
      </div>
      <div className="panel-result" aria-live="polite">
        {current ? (
          <div key={current.id} className="panel-in">
            <strong>{current.label}</strong>
            <p>{current.detail}</p>
            {current.code && <pre className="console">{current.code}</pre>}
          </div>
        ) : (
          <p className="muted">Choose a part to read about it.</p>
        )}
      </div>
    </Panel>
  );
}
