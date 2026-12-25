import { useEffect, useRef, useState } from "react";
import type { AiWriter } from "../../ipc/bindings/AiWriter";
import type { DraftSummary } from "../../ipc/bindings/DraftSummary";
import { openExternalUrl, showDraftFolder } from "../../ipc/commands";
import { Button } from "../../ui/components/Button";
import { stageLabel } from "./drafts";
import {
  WRITERS,
  WRITER_IDS,
  copyText,
  hasArrived,
  isProgram,
  useHandOff,
  usePrograms,
  useSetWriter,
  type Sender,
  type Task,
} from "./writer";

/** The one button that gives a task to whoever writes this course. */
export function SendButton({
  sender,
  task,
  secondary = false,
  onSend,
}: {
  sender: Sender;
  task: Task;
  secondary?: boolean;
  /** Runs instead of sending at once, for a form that checks itself first. */
  onSend?: () => void;
}) {
  if (!sender.mode) return null;
  return (
    <Button
      variant={secondary ? "secondary" : "primary"}
      disabled={sender.disabled}
      onClick={onSend ?? (() => sender.run(task))}
    >
      {sender.label(task)}
    </Button>
  );
}

/** Opens a program's own installation page. KGPractica installs nothing. */
export function GetProgram({ writer }: { writer: AiWriter }) {
  const [failed, setFailed] = useState(false);
  const { name, get } = WRITERS[writer];
  if (!get) return null;
  return (
    <>
      <button
        type="button"
        className="link-button"
        onClick={() => {
          setFailed(false);
          openExternalUrl(get).catch(() => setFailed(true));
        }}
      >
        How to get {name}
      </button>
      {failed && <span role="alert"> The page could not be opened. Go to {get}</span>}
    </>
  );
}

/** Asked once per course (ADR-0053). The usual choice is in Settings. */
export function WriterQuestion({
  id,
  chosen,
  connected,
  onDone,
}: {
  id: string;
  chosen: AiWriter | null;
  connected: boolean;
  onDone?: () => void;
}) {
  const programs = usePrograms();
  const save = useSetWriter(id);
  const [picked, setPicked] = useState<AiWriter | null>(null);
  const value = picked ?? chosen ?? (connected ? "gemini" : (programs.data?.[0] ?? "gemini"));
  const state = (w: AiWriter) => {
    if (w === "gemini") return connected ? "Connected" : "Needs a key";
    if (!isProgram(w) || !programs.data) return null;
    return programs.data.includes(w) ? "On this computer" : "Not on this computer";
  };
  return (
    <form
      className="ai-writer"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(value, { onSuccess: () => onDone?.() });
      }}
    >
      <fieldset>
        <legend>Which AI writes this course?</legend>
        {WRITER_IDS.map((w) => {
          const note = state(w);
          return (
            <div key={w} className="ai-writer-option">
              <input
                type="radio"
                id={`writer-${id}-${w}`}
                name={`writer-${id}`}
                checked={value === w}
                aria-describedby={`writer-${id}-${w}-about`}
                onChange={() => setPicked(w)}
              />
              <div>
                <label htmlFor={`writer-${id}-${w}`}>{WRITERS[w].name}</label>
                {note && <span className="muted"> · {note}</span>}
                <p id={`writer-${id}-${w}-about`} className="muted">
                  {WRITERS[w].about}
                </p>
                {note === "Not on this computer" && <GetProgram writer={w} />}
              </div>
            </div>
          );
        })}
      </fieldset>
      <div className="btn-row">
        <Button variant="primary" type="submit" disabled={save.isPending}>
          Use {WRITERS[value].name === "Another AI tool" ? "another tool" : WRITERS[value].name}
        </Button>
      </div>
      <p className="muted">
        You can change this at any time, here or in Settings. Written parts stay.
      </p>
      {save.isError && <p role="alert">{save.error.message}</p>}
    </form>
  );
}

/** The text for the AI, selected and ready to copy. */
function Instructions({ text, start }: { text: string; start: boolean }) {
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (start) field.current?.select();
  }, [start]);
  return (
    <textarea
      ref={field}
      readOnly
      rows={Math.min(8, text.split("\n").length + 1)}
      value={text}
      aria-label="Instructions for the AI"
      onFocus={(e) => e.currentTarget.select()}
    />
  );
}

/** What to do in the program or tool that has the work now, until the teacher closes it. */
export function HandOffPanel({ draft, onLook }: { draft: DraftSummary; onLook: () => void }) {
  const [work, setWork] = useHandOff(draft.id);
  const [again, setAgain] = useState<boolean | null>(null);
  const [looked, setLooked] = useState(false);
  if (!work) return null;
  const { name } = WRITERS[work.writer];
  const tool = work.writer === "other" ? "your AI tool" : name;
  const copied = again ?? work.copied;
  const isNew = hasArrived(work, draft);
  return (
    <section className="ai-job ai-handoff" aria-label={`Work in ${tool}`}>
      <p role="status">
        <strong>
          {isNew
            ? `New from ${tool}: ${stageLabel(draft).toLowerCase()}.`
            : work.given
              ? `${name} is open in its own window, with the instructions.`
              : work.opened
                ? `${name} is open in its own window.`
                : `The instructions for ${tool} are ready.`}
        </strong>{" "}
        {!copied &&
          !work.given &&
          "The instructions could not be copied. Select the text below and copy it."}
      </p>
      {!isNew && (
        <ol>
          {!work.opened && (
            <li>
              Open the course’s folder in {tool}.{" "}
              <button
                type="button"
                className="link-button"
                onClick={() => void showDraftFolder(draft.id).catch(() => undefined)}
              >
                Show the folder
              </button>
            </li>
          )}
          {work.given ? (
            <li>
              Go to its window. The first time, it asks whether you trust this folder, or to sign
              in. Then it starts.
            </li>
          ) : (
            <li>
              {copied ? "The instructions are copied. Paste" : "Paste"} them there: press Ctrl and
              V, or Ctrl, Shift and V on Linux. Then press Enter.
            </li>
          )}
          <li>Answer its questions. It may ask before it changes files.</li>
          <li>
            {work.change
              ? "When it says that it is done, come back and check the course again."
              : "When it says that it is done, come back here."}
          </li>
        </ol>
      )}
      <details open={!copied && !work.given}>
        <summary>Show the instructions</summary>
        {work.given && <p className="muted">If its window is empty, paste them there.</p>}
        <Instructions text={work.text} start={!copied && !work.given} />
      </details>
      <div className="btn-row">
        <Button onClick={() => void copyText(work.text).then(setAgain)}>
          {again ? "Copied" : "Copy the instructions again"}
        </Button>
        {!work.change && !isNew && (
          <Button
            onClick={() => {
              setLooked(true);
              onLook();
            }}
          >
            Look for new files
          </Button>
        )}
        <Button variant="ghost" onClick={() => setWork(null)}>
          {isNew || work.change ? "Done" : "Close"}
        </Button>
      </div>
      <p role="status" className="muted">
        {looked && !isNew && "Nothing finished yet. This page also looks when you come back to it."}
      </p>
    </section>
  );
}
