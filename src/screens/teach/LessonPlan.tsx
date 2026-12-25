import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { AiWriter } from "../../ipc/bindings/AiWriter";
import type { AppError } from "../../ipc/bindings/AppError";
import { getBrief, saveBrief } from "../../ipc/commands";
import { Button } from "../../ui/components/Button";
import { StateView } from "../../ui/components/StateView";
import { SendButton } from "./AiWriterPanel";
import { OUTLINE_STEP } from "./drafts";
import {
  FIELD_LIST,
  isBlank,
  readPlan,
  writePlan,
  type FieldId,
  type LessonPlanText,
} from "./planFile";
import { WRITERS, type Sender, type Task } from "./writer";

const briefKey = (id: string) => ["brief", id] as const;
const SAVE_AFTER_MS = 1000;

export function useLessonPlan(id: string) {
  return useQuery<string, AppError>({
    queryKey: briefKey(id),
    queryFn: () => getBrief(id),
    networkMode: "always",
  });
}

type Saving = "idle" | "saving" | "saved" | { failed: string };

/** Saves a moment after the typing stops, before anything reads the file, and on leaving. */
function useAutosave(id: string) {
  const client = useQueryClient();
  const [state, setState] = useState<Saving>("idle");
  const waiting = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const last = useRef<Promise<unknown>>(Promise.resolve());

  const flush = useCallback((): Promise<unknown> => {
    clearTimeout(timer.current);
    const text = waiting.current;
    if (text === null) return last.current;
    waiting.current = null;
    // One after the other, so an older text never replaces a newer one.
    const saved = last.current
      .catch(() => undefined)
      .then(() => saveBrief(id, text))
      .then(
        () => setState((s) => (waiting.current === null ? "saved" : s)),
        (e: AppError) => {
          // Try this text again with the next change or press.
          waiting.current ??= text;
          setState({ failed: e.message });
          throw e;
        },
      );
    last.current = saved;
    return saved;
  }, [id]);

  const save = (text: string) => {
    waiting.current = text;
    // The page shows this text again even when it opens before the file is written.
    client.setQueryData(briefKey(id), text);
    setState("saving");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush().catch(() => undefined), SAVE_AFTER_MS);
  };
  useEffect(() => () => void flush().catch(() => undefined), [flush]);
  return { state, save, flush };
}

const TASK: Task = {
  label: "Write the outline",
  copy: "Copy the instructions",
  say: OUTLINE_STEP,
  work: { kind: "outline" },
};

/** The first stage: paste the plan, answer a few questions, and start. */
export function LessonPlan({
  id,
  writer,
  sender,
}: {
  id: string;
  writer: AiWriter;
  sender: Sender;
}) {
  const file = useLessonPlan(id);
  if (file.data === undefined)
    return file.isError ? (
      <p role="alert">{file.error.message}</p>
    ) : (
      <StateView kind="loading" title="Reading the lesson plan…" />
    );
  return <PlanForm id={id} file={file.data} writer={writer} sender={sender} />;
}

function PlanForm({
  id,
  file,
  writer,
  sender,
}: {
  id: string;
  file: string;
  writer: AiWriter;
  sender: Sender;
}) {
  const [edited, setEdited] = useState<LessonPlanText | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [ask, setAsk] = useState<"agree" | "blank" | null>(null);
  const agree = useRef<HTMLInputElement>(null);
  const base = useId();
  const { state, save, flush } = useAutosave(id);
  const plan = edited ?? readPlan(file);
  const set = (field: FieldId | "plan", value: string) => {
    const next = { ...plan, [field]: value };
    setEdited(next);
    setAsk((a) => (a === "blank" ? null : a));
    save(writePlan(next));
  };
  const send = (evenBlank = false) => {
    if (!agreed) {
      setAsk("agree");
      agree.current?.focus();
    } else if (!evenBlank && isBlank(plan)) setAsk("blank");
    else {
      setAsk(null);
      sender.run(TASK, flush);
    }
  };
  const field = ([key, f]: (typeof FIELD_LIST)[number]) => {
    const name = `${base}-${key}`;
    const shared = { id: name, value: plan[key], placeholder: f.placeholder };
    return (
      <div key={key} className={f.lines ? "plan-field is-wide" : "plan-field"}>
        <label htmlFor={name}>{f.label}</label>
        {f.options ? (
          <select id={name} value={plan[key]} onChange={(e) => set(key, e.target.value)}>
            <option value="">The AI chooses</option>
            {f.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
            {plan[key] && !f.options.some((o) => o.value === plan[key]) && (
              <option value={plan[key]}>{plan[key]}</option>
            )}
          </select>
        ) : f.lines || plan[key].includes("\n") ? (
          <textarea {...shared} rows={2} onChange={(e) => set(key, e.target.value)} />
        ) : (
          <input {...shared} autoComplete="off" onChange={(e) => set(key, e.target.value)} />
        )}
      </div>
    );
  };
  return (
    <form
      className="plan"
      onSubmit={(e) => {
        e.preventDefault();
        if (sender.mode && !sender.disabled) send();
      }}
    >
      <label className="plan-title" htmlFor={`${base}-plan`}>
        Paste your lesson plan or syllabus
      </label>
      <p className="muted" id={`${base}-help`}>
        Any form is fine: weeks, units or a list of topics. No plan yet? Answer the questions below.
      </p>
      <textarea
        id={`${base}-plan`}
        aria-describedby={`${base}-help`}
        rows={9}
        value={plan.plan}
        onChange={(e) => set("plan", e.target.value)}
      />
      <p className="muted">
        Leave out what you don’t know. The AI chooses, and tells you what it chose.
      </p>
      <div className="plan-fields">{FIELD_LIST.filter(([, f]) => !f.more).map(field)}</div>
      <details>
        <summary>More details (optional)</summary>
        <div className="plan-fields">{FIELD_LIST.filter(([, f]) => f.more).map(field)}</div>
      </details>
      <div className="plan-send">
        <p className="muted">{WRITERS[writer].sent}</p>
        <label className="draft-agree">
          <input
            ref={agree}
            type="checkbox"
            checked={agreed}
            aria-describedby={ask === "agree" ? `${base}-agree` : undefined}
            onChange={(e) => {
              setAgreed(e.target.checked);
              setAsk(null);
            }}
          />
          It has no student names or marks, no confidential papers, and nothing I may not share.
        </label>
        {ask === "agree" && (
          <p role="alert" id={`${base}-agree`}>
            Read this and tick the box first.
          </p>
        )}
        {ask === "blank" ? (
          <div role="alert">
            <p>You have not described the course yet. Let the AI choose everything?</p>
            <div className="btn-row">
              <Button onClick={() => send(true)}>Let the AI choose</Button>
              <Button variant="ghost" onClick={() => setAsk(null)}>
                Go back
              </Button>
            </div>
          </div>
        ) : (
          <div className="btn-row">
            <SendButton sender={sender} task={TASK} onSend={() => send()} />
            <span role="status" className="muted">
              {state === "saving" ? "Saving…" : state === "saved" ? "Saved" : ""}
            </span>
          </div>
        )}
        {typeof state === "object" && <p role="alert">Not saved. {state.failed}</p>}
        {sender.error && typeof state !== "object" && <p role="alert">{sender.error}</p>}
      </div>
    </form>
  );
}

/** The lesson plan that the outline was written from. */
export function WrittenPlan({ id, modules }: { id: string; modules: boolean }) {
  const file = useLessonPlan(id);
  if (file.isPending) return <StateView kind="loading" title="Reading the lesson plan…" />;
  if (file.isError) return <p role="alert">{file.error.message}</p>;
  const plan = readPlan(file.data);
  return (
    <>
      <p className="muted">
        The outline was written from this lesson plan.{" "}
        {modules
          ? "To change the course now, ask for a change under Modules."
          : "To change the course now, ask for a change under Outline."}
      </p>
      <dl className="plan-read">
        {FIELD_LIST.filter(([key]) => plan[key]).map(([key, f]) => (
          <div key={key}>
            <dt>{f.label}</dt>
            <dd>{plan[key]}</dd>
          </div>
        ))}
      </dl>
      {plan.plan.trim() && <pre className="draft-brief-text">{plan.plan}</pre>}
    </>
  );
}
