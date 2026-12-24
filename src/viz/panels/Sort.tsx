import { useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { isObj, str } from "../../activities/guards";
import { each, named } from "./data";
import { NotAPanel, Panel } from "./Panel";
import { CheckIcon } from "../../ui/icons";

function parse(data: unknown) {
  if (!isObj(data)) return null;
  const description = str(data, "description");
  const groups = each(data, "groups", named);
  const items = each(data, "items", (o) => {
    const [id, text, group, why] = ["id", "text", "group", "why"].map((k) => str(o, k));
    return id && text && group && why ? { id, text, group, why } : null;
  });
  if (description === null || !groups?.length || !items?.length) return null;
  return { description, groups, items };
}

/**
 * viz:sort@1: put each item into its group by dragging it, or by choosing it and then a group.
 * Pointer events are used because the desktop shell handles native drag and drop itself.
 */
export function Sort({ data }: { data: unknown }) {
  const panel = useMemo(() => parse(data), [data]);
  const [placed, setPlaced] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ right: boolean; text: string } | null>(null);
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number } | null>(null);
  /** Where the drag began and the one pointer moving it; -1 once the drag was called off. */
  const from = useRef<{ x: number; y: number; moved: boolean; pointer: number } | null>(null);
  // The drag ends if the window loses focus. `moved` is kept so the click that follows a drag
  // still doesn't count as a choice.
  const callOff = () => {
    if (from.current) from.current.pointer = -1;
    setDrag(null);
  };
  useEffect(() => {
    const end = () => {
      if (from.current) from.current.pointer = -1;
      setDrag(null);
    };
    window.addEventListener("blur", end);
    return () => window.removeEventListener("blur", end);
  }, []);
  if (!panel) return <NotAPanel />;
  const { groups, items } = panel;
  const waiting = items.filter((i) => !placed.includes(i.id));
  const chosen = waiting.find((i) => i.id === selected);

  const put = (itemId: string, groupId: string) => {
    const item = waiting.find((i) => i.id === itemId);
    const group = groups.find((g) => g.id === groupId);
    if (!item || !group) return;
    if (item.group === groupId) {
      setFeedback({ right: true, text: `${item.text}: ${item.why}` });
      setPlaced((old) => [...old, itemId]);
      setSelected(null);
    } else {
      setFeedback({
        right: false,
        text: `${item.text} does not belong in ${group.label}. Try another group.`,
      });
      setSelected(itemId);
    }
  };
  const reset = () => {
    setPlaced([]);
    setSelected(null);
    setFeedback(null);
  };
  const onPointerMove = (e: PointerEvent, id: string) => {
    const start = from.current;
    if (!start || start.pointer !== e.pointerId) return;
    const [dx, dy] = [e.clientX - start.x, e.clientY - start.y];
    if (!start.moved && Math.hypot(dx, dy) < 6) return;
    start.moved = true;
    setDrag({ id, dx, dy });
  };
  const onPointerUp = (e: PointerEvent, id: string) => {
    setDrag(null);
    if (!from.current?.moved || from.current.pointer !== e.pointerId) return;
    const over = document
      .elementsFromPoint(e.clientX, e.clientY)
      .map((el) => el.closest<HTMLElement>("[data-group]")?.dataset.group)
      .find((g) => g !== undefined);
    if (over !== undefined) put(id, over);
  };

  return (
    <Panel description={panel.description} onReset={feedback ? reset : undefined}>
      {waiting.length > 0 && (
        <ul className="sort-items" aria-label="Items to place">
          {waiting.map((item) => {
            const moving = drag?.id === item.id ? drag : null;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  aria-pressed={item.id === selected}
                  className={moving ? "is-dragging" : undefined}
                  style={
                    moving
                      ? { transform: `translate(${String(moving.dx)}px, ${String(moving.dy)}px)` }
                      : undefined
                  }
                  onPointerDown={(e) => {
                    if (e.button !== 0 || !e.isPrimary || drag) return;
                    from.current = {
                      x: e.clientX,
                      y: e.clientY,
                      moved: false,
                      pointer: e.pointerId,
                    };
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }}
                  onPointerMove={(e) => onPointerMove(e, item.id)}
                  onPointerUp={(e) => onPointerUp(e, item.id)}
                  onPointerCancel={callOff}
                  onLostPointerCapture={callOff}
                  onClick={() => {
                    // A drag also ends in a click; only a real click selects.
                    const moved = from.current?.moved;
                    from.current = null;
                    if (!moved) setSelected(item.id === selected ? null : item.id);
                  }}
                >
                  {item.text}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="sort-groups">
        {groups.map((group) => {
          const inside = items.filter((i) => i.group === group.id && placed.includes(i.id));
          return (
            <section key={group.id} data-group={group.id} aria-label={group.label}>
              <p className="panel-label">{group.label}</p>
              {inside.length > 0 && (
                <ul>
                  {inside.map((i) => (
                    <li key={i.id} className="panel-in">
                      <CheckIcon />
                      {i.text}
                    </li>
                  ))}
                </ul>
              )}
              {waiting.length > 0 && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  aria-disabled={!chosen}
                  onClick={() => chosen && put(chosen.id, group.id)}
                >
                  Put here
                  <span className="visually-hidden">
                    : {chosen ? `${chosen.text} in ` : ""}
                    {group.label}
                  </span>
                </button>
              )}
            </section>
          );
        })}
      </div>
      <p
        className={`panel-result tone-${feedback ? (feedback.right ? "success" : "danger") : "neutral"}`}
        aria-live="polite"
      >
        {feedback
          ? `${feedback.right ? "Correct. " : "Not quite. "}${feedback.text}`
          : "Drag an item to its group, or choose an item and then “Put here”."}
        {waiting.length === 0 && " Everything is in place."}
      </p>
    </Panel>
  );
}
