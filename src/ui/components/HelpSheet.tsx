import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";
import { routes } from "../../app/routes";
import { HelpIcon } from "../icons";
import { Button } from "./Button";
import { Dialog } from "./Dialog";

/** One shortcut: the keys pressed together, and what they do. */
type Shortcut = { keys: string[]; does: string };

const GROUPS: { title: string; items: Shortcut[] }[] = [
  {
    title: "Anywhere",
    items: [{ keys: ["?"], does: "Open this help" }],
  },
  {
    title: "Lessons",
    items: [
      { keys: ["← Left"], does: "Previous section" },
      { keys: ["→ Right"], does: "Next section" },
    ],
  },
  {
    title: "Practice",
    items: [{ keys: ["Ctrl", "Enter"], does: "Check your answer" }],
  },
  {
    title: "In the code editor",
    items: [
      { keys: ["Ctrl", "Enter"], does: "Run your program" },
      { keys: ["Ctrl", "Shift", "Enter"], does: "Run the tests" },
      { keys: ["Esc"], does: "Leave the editor, so Tab moves on" },
    ],
  },
  {
    title: "Putting things in order",
    items: [
      { keys: ["↑ Up"], does: "Move the item on its handle up" },
      { keys: ["↓ Down"], does: "Move it down" },
      { keys: ["Home"], does: "Move it to the top" },
      { keys: ["End"], does: "Move it to the bottom" },
    ],
  },
];

/** True when a key press belongs to something the learner is typing into. */
function typing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']") !==
      null
  );
}

/**
 * Help in the bar (F44): a sheet with the keyboard shortcuts and a link to "How KGPractica works".
 * The ? key opens it too, except while typing and during a checkpoint, where the bar is hidden.
 */
export function HelpSheet({ className = "mode-switch" }: { className?: string }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "?" || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      if (typing(e.target) || document.documentElement.dataset.checkpoint === "locked") return;
      if (document.querySelector("[role='dialog']")) return;
      e.preventDefault();
      setOpen(true);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <button
        type="button"
        className={`${className} help-button`}
        aria-haspopup="dialog"
        aria-keyshortcuts="?"
        onClick={() => setOpen(true)}
      >
        <HelpIcon />
        Help
      </button>
      {/* Rendered at the root, so it takes nothing (colour, focus ring) from the bar it opens from. */}
      {open &&
        createPortal(
          <Dialog
            title="Help and keyboard shortcuts"
            onCancel={() => setOpen(false)}
            actions={
              <Button variant="secondary" data-autofocus="" onClick={() => setOpen(false)}>
                Close
              </Button>
            }
          >
            <div className="help-sheet">
              {GROUPS.map((group) => (
                <section key={group.title} aria-label={group.title}>
                  <h3>{group.title}</h3>
                  <dl>
                    {group.items.map((item) => (
                      <div key={item.does}>
                        <dt>
                          {item.keys.map((k, i) => (
                            <span key={k}>
                              {i > 0 && <span className="help-plus"> + </span>}
                              <kbd>{k}</kbd>
                            </span>
                          ))}
                        </dt>
                        <dd>{item.does}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ))}
            </div>
            <p className="help-sheet-more">
              <Link to={routes.help} onClick={() => setOpen(false)}>
                How KGPractica works
              </Link>{" "}
              <span className="muted">explains levels, checkpoints, XP and sending your work.</span>
            </p>
          </Dialog>,
          document.body,
        )}
    </>
  );
}
