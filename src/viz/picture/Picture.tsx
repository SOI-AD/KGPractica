import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { prefersReducedMotion } from "../../app/display";
import { Button } from "../../ui/components/Button";
import { clamp } from "../panels/chart";
import { NotAPanel, Panel } from "../panels/Panel";
import { Results, Slider } from "../panels/Slider";
import { draw } from "./draw";
import { grabbed, paint, parsePicture, WIDTH, workOut } from "./model";
import type { Mark, PictureData, PictureInput } from "./model";

/** How fast the picture follows a slider, and how long the pulse after a change lasts. */
const GLIDE_MS = 110;
const PULSE_MS = 1500;
/** After a pause, such as a hidden window, the picture goes on from where it was. */
const LONGEST_FRAME_MS = 50;
/** With reduced motion, Play becomes this many steps. */
const STEPS = 8;

const onStep = (value: number, i: PictureInput) =>
  clamp(Number((i.min + Math.round((value - i.min) / i.step) * i.step).toPrecision(12)), i);

/** viz:picture@1: the real thing, drawn. The student guesses, then changes it and finds out. */
export function Picture({ data }: { data: unknown }) {
  const picture = useMemo(() => parsePicture(data), [data]);
  return picture ? <Living picture={picture} /> : <NotAPanel />;
}

function Living({ picture }: { picture: PictureData }) {
  const start = useMemo(() => new Map(picture.inputs.map((i) => [i.id, i.value])), [picture]);
  const [inputs, setInputs] = useState<ReadonlyMap<string, number>>(start);
  const [guess, setGuess] = useState<number | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const canvas = useCanvas(picture, inputs, playing);
  const player = picture.inputs.find((i) => i.play !== null);
  const values = workOut(picture, inputs);
  const message = picture.messages.find((m) => (m.when(values) ?? 0) !== 0);
  const changed = picture.inputs.some((i) => inputs.get(i.id) !== i.value);
  const chosen = guess === null ? undefined : picture.guess.options[guess];

  const set = (id: string, value: number) => {
    setPlaying(null);
    setInputs((old) => new Map(old).set(id, value));
  };

  useEffect(() => {
    const input = picture.inputs.find((i) => i.id === playing);
    if (!input?.play) return;
    const speed = (input.max - input.min) / (input.play * 1000);
    let last: number | null = null;
    let at = input.min;
    let frame = requestAnimationFrame(function next(now) {
      at += speed * Math.min(LONGEST_FRAME_MS, last === null ? 0 : now - last);
      last = now;
      setInputs((old) => new Map(old).set(input.id, Math.min(at, input.max)));
      if (at < input.max) frame = requestAnimationFrame(next);
      else setPlaying(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [picture, playing]);

  const play = (input: PictureInput) => {
    if (playing) return setPlaying(null);
    if (!prefersReducedMotion()) return setPlaying(input.id);
    const now = inputs.get(input.id) ?? input.min;
    const next = now + (input.max - input.min) / STEPS;
    set(input.id, now >= input.max ? input.min : Math.min(next, input.max));
  };

  return (
    <Panel
      title="See it"
      description={picture.description}
      onReset={
        changed
          ? () => {
              setPlaying(null);
              setInputs(start);
            }
          : undefined
      }
    >
      <canvas
        ref={canvas.ref}
        className={`picture${chosen && canvas.canDrag ? " can-drag" : ""}`}
        style={{ aspectRatio: `${String(WIDTH)} / ${String(picture.height)}` }}
        role="img"
        aria-label={picture.alt}
        {...(chosen ? canvas.dragging(set) : {})}
      />
      <div className="picture-guess">
        <p>
          <strong>{chosen ? "Your guess: " : "Guess first. "}</strong>
          {chosen ? chosen.text : picture.guess.question}
        </p>
        {!chosen && (
          <div className="btn-row">
            {picture.guess.options.map((o, i) => (
              <Button key={o.text} onClick={() => setGuess(i)}>
                {o.text}
              </Button>
            ))}
          </div>
        )}
        <p role="status">{chosen && picture.guess.after}</p>
      </div>
      {chosen && (
        <>
          <div className="picture-inputs">
            {picture.inputs.map((input) => (
              <Slider
                key={input.id}
                input={input}
                value={onStep(inputs.get(input.id) ?? input.value, input)}
                onChange={(value) => set(input.id, value)}
              />
            ))}
          </div>
          {player && (
            <div className="btn-row">
              <Button variant="primary" onClick={() => play(player)}>
                {playing ? "Stop" : prefersReducedMotion() ? "Next step" : "Play"}
              </Button>
            </div>
          )}
          {picture.outputs.length > 0 && (
            <Results outputs={picture.outputs} values={values} quiet={playing !== null} />
          )}
          {message && (
            <p
              className={`panel-result tone-${message.tone}`}
              aria-live={playing ? "off" : "polite"}
            >
              {message.text}
            </p>
          )}
          <p className="picture-answer">
            <Answer picture={picture} right={chosen.correct} />
          </p>
        </>
      )}
    </Panel>
  );
}

/** The answer waits until the student has tried, or asks for it. */
function Answer({ picture, right }: { picture: PictureData; right: boolean }) {
  const [shown, setShown] = useState(false);
  if (!shown)
    return (
      <button type="button" className="link-button" onClick={() => setShown(true)}>
        Was my guess right?
      </button>
    );
  return (
    <span role="status">
      {right ? "Yes: " : "Not quite. The answer is: "}
      <strong>{picture.guess.options.find((o) => o.correct)?.text}</strong>
    </span>
  );
}

/** Draws the picture whenever something changes, and only then. */
function useCanvas(
  picture: PictureData,
  inputs: ReadonlyMap<string, number>,
  playing: string | null,
) {
  const [node, ref] = useState<HTMLCanvasElement | null>(null);
  const seen = useRef(new Map(inputs));
  const target = useRef(inputs);
  const pulse = useRef(1);
  const frame = useRef(0);
  const marks = useRef<Mark[]>([]);
  const held = useRef<{ pointer: number; drag: NonNullable<Mark["drag"]> } | null>(null);

  const show = useCallback(() => {
    marks.current = paint(picture, workOut(picture, seen.current, pulse.current));
    const ctx = node?.getContext("2d");
    if (!node || !ctx) return;
    draw(
      ctx,
      marks.current,
      picture.height,
      picture.background,
      node.width / WIDTH,
      getComputedStyle(node).fontFamily,
    );
  }, [node, picture]);

  // One pixel of the canvas for each pixel of the screen.
  useEffect(() => {
    if (!node) return;
    const fit = () => {
      const width = Math.round((node.clientWidth || WIDTH) * (window.devicePixelRatio || 1));
      node.width = width;
      node.height = Math.round((width * picture.height) / WIDTH);
      show();
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node, picture, show]);

  useEffect(() => {
    const moved = picture.inputs.some((i) => target.current.get(i.id) !== inputs.get(i.id));
    target.current = inputs;
    if (!moved) return;
    if (prefersReducedMotion()) {
      seen.current = new Map(inputs);
      show();
      return;
    }
    // A new pulse waits for the last one, so dragging does not restart it all the time.
    if (pulse.current >= 1 && !playing) pulse.current = 0;
    if (frame.current) return;
    let last = performance.now();
    frame.current = requestAnimationFrame(function next(now) {
      const passed = Math.max(0, Math.min(LONGEST_FRAME_MS, now - last));
      last = now;
      pulse.current = Math.min(1, pulse.current + passed / PULSE_MS);
      let gliding = false;
      for (const i of picture.inputs) {
        const to = target.current.get(i.id) ?? i.value;
        const from = seen.current.get(i.id) ?? to;
        const there = i.whole || i.play !== null || Math.abs(to - from) < (i.max - i.min) / 2000;
        gliding ||= !there;
        seen.current.set(
          i.id,
          there ? to : from + (to - from) * (1 - Math.exp(-passed / GLIDE_MS)),
        );
      }
      show();
      frame.current = gliding || pulse.current < 1 ? requestAnimationFrame(next) : 0;
    });
  }, [inputs, picture, playing, show]);
  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    },
    [],
  );

  const place = (e: PointerEvent<HTMLCanvasElement>): [number, number] => {
    const area = e.currentTarget.getBoundingClientRect();
    const scale = area.width ? WIDTH / area.width : 1;
    return [(e.clientX - area.left) * scale, (e.clientY - area.top) * scale];
  };
  const drop = (e: PointerEvent) => {
    if (held.current?.pointer === e.pointerId) held.current = null;
  };
  return {
    ref,
    canDrag: picture.shapes.some((s) => s.drag),
    dragging: (set: (id: string, value: number) => void) => {
      const move = (drag: NonNullable<Mark["drag"]>, [x, y]: [number, number]) => {
        for (const i of picture.inputs) {
          if (i.id === drag.x) set(i.id, onStep(x, i));
          if (i.id === drag.y) set(i.id, onStep(y, i));
        }
      };
      return {
        onPointerDown: (e: PointerEvent<HTMLCanvasElement>) => {
          if (e.button !== 0 || !e.isPrimary || held.current) return;
          const drag = grabbed(marks.current, ...place(e));
          if (!drag) return;
          held.current = { pointer: e.pointerId, drag };
          e.currentTarget.setPointerCapture(e.pointerId);
        },
        onPointerMove: (e: PointerEvent<HTMLCanvasElement>) => {
          if (held.current?.pointer === e.pointerId) move(held.current.drag, place(e));
          else if (e.pointerType === "mouse")
            e.currentTarget.style.cursor = grabbed(marks.current, ...place(e)) ? "grab" : "";
        },
        onPointerUp: drop,
        onPointerCancel: drop,
        onLostPointerCapture: drop,
      };
    },
  };
}
