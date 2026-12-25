import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import type { AiProgress } from "../../ipc/bindings/AiProgress";
import type { AiSetup } from "../../ipc/bindings/AiSetup";
import type { AiWork } from "../../ipc/bindings/AiWork";
import type { AppError } from "../../ipc/bindings/AppError";
import type { DraftSummary } from "../../ipc/bindings/DraftSummary";
import type { OutlineView } from "../../ipc/bindings/OutlineView";
import type { UsageView } from "../../ipc/bindings/UsageView";
import {
  connectAi,
  disconnectAi,
  getAiProgress,
  getAiUsage,
  getAiSetup,
  listAiModels,
  openExternalUrl,
  setAiModel,
  startAi,
  stopAi,
} from "../../ipc/commands";
import { Button } from "../../ui/components/Button";
import { CellDoneIcon, CellHalfIcon, CellIcon } from "../../ui/icons";
import { SendButton } from "./AiWriterPanel";
import type { Sender, Task } from "./writer";
import {
  QUIET_MS,
  count,
  duration,
  jobSize,
  limitText,
  liveText,
  ALL_STEPS,
  nextStep,
  partLabel,
  progressText,
  stepName,
  tokens,
} from "./drafts";

const SETUP_KEY = ["ai-setup"] as const;
const PROGRESS_KEY = ["ai-progress"] as const;
const KEY_PAGE = "https://aistudio.google.com/apikey";

export function useAiSetup() {
  return useQuery<AiSetup, AppError>({
    queryKey: SETUP_KEY,
    queryFn: getAiSetup,
    networkMode: "always",
    retry: false,
  });
}

/** The running or last job. `onSaved` runs whenever it wrote something or ended. */
export function useAiProgress(onSaved: () => void) {
  const { data } = useQuery<AiProgress | null, AppError>({
    queryKey: PROGRESS_KEY,
    queryFn: getAiProgress,
    networkMode: "always",
    refetchInterval: (q) => (q.state.data?.state === "running" ? 1000 : false),
  });
  const mark = data ? `${data.draft} ${data.state} ${String(data.saved)}` : "";
  const last = useRef(mark);
  const saved = useRef(onSaved);
  useEffect(() => {
    saved.current = onSaved;
  });
  useEffect(() => {
    if (last.current !== mark) {
      last.current = mark;
      saved.current();
    }
  }, [mark]);
  return data ?? null;
}

/** Starts a job, and shows its progress at once. */
export function useStartAi(id: string, onStarted: () => void) {
  const client = useQueryClient();
  return useMutation<null, AppError, AiWork>({
    mutationFn: (work) => startAi(id, work),
    networkMode: "always",
    onSuccess: () => {
      onStarted();
      return client.invalidateQueries({ queryKey: PROGRESS_KEY });
    },
  });
}

/** Gets and saves a key. It is never shown again after that. Also replaces a key that stopped working. */
function KeyForm({ onConnected }: { onConnected?: () => void }) {
  const client = useQueryClient();
  const field = useId();
  const [key, setKey] = useState("");
  const [noBrowser, setNoBrowser] = useState(false);
  const connect = useMutation<AiSetup, AppError, string>({
    mutationFn: connectAi,
    networkMode: "always",
    // The key must not stay in this window's memory longer than needed.
    gcTime: 0,
    onSuccess: (data) => {
      setKey("");
      connect.reset();
      client.setQueryData(SETUP_KEY, data);
      onConnected?.();
    },
  });
  return (
    <form
      className="ai-key-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (key.trim()) connect.mutate(key);
      }}
    >
      <ol>
        <li>
          Get your own key from Google. A free one works.{" "}
          <button
            type="button"
            className="link-button"
            onClick={() => {
              setNoBrowser(false);
              openExternalUrl(KEY_PAGE).catch(() => setNoBrowser(true));
            }}
          >
            Open Google AI Studio
          </button>
        </li>
        <li>
          <label htmlFor={field}>Paste the key here</label>
          <div className="draft-new-row">
            <input
              id={field}
              type="password"
              value={key}
              maxLength={300}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setKey(e.target.value)}
            />
            <Button variant="primary" type="submit" disabled={!key.trim() || connect.isPending}>
              {connect.isPending ? "Trying the key…" : "Connect"}
            </Button>
          </div>
        </li>
      </ol>
      <p className="muted">
        The key is kept in this computer’s own password store and is only sent to Google. Never
        share it.
      </p>
      {noBrowser && <p role="alert">Open {KEY_PAGE} in your browser.</p>}
      {connect.isError && <p role="alert">{connect.error.message}</p>}
    </form>
  );
}

/** Gemini writes this course, but there is no key yet. */
export function ConnectGemini() {
  return (
    <section className="ai-connect" aria-labelledby="connect-gemini">
      <h3 id="connect-gemini">Connect Gemini first</h3>
      <KeyForm />
    </section>
  );
}

/** One key for all courses (ADR-0045), and its model. */
export function AiKey() {
  const client = useQueryClient();
  const setup = useAiSetup();
  const [choosing, setChoosing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removed, setRemoved] = useState(false);
  const summary = useRef<HTMLElement>(null);
  const disconnect = useMutation<AiSetup, AppError>({
    mutationFn: disconnectAi,
    networkMode: "always",
    onSuccess: (data) => {
      setRemoving(false);
      setRemoved(true);
      client.setQueryData(SETUP_KEY, data);
    },
  });
  // The button that had the focus is gone, so the keyboard goes on from here.
  useEffect(() => {
    if (removed) summary.current?.focus();
  }, [removed]);
  if (!setup.data) return setup.isError ? <p role="alert">{setup.error.message}</p> : null;

  if (!setup.data.connected)
    return (
      <details className="ai-key">
        <summary ref={summary}>Connect Gemini</summary>
        <KeyForm onConnected={() => setRemoved(false)} />
      </details>
    );
  return (
    <section className="ai-key" aria-label="Gemini">
      <p>
        <strong>Gemini is connected.</strong> Model: {setup.data.model ?? "not chosen"}
      </p>
      {choosing && <ModelChoice onChosen={() => setChoosing(false)} />}
      {removing ? (
        <div role="alertdialog" aria-label="Remove the key">
          <p>
            Remove the Gemini key from this computer? No course can be written with Gemini until you
            paste a key again.
          </p>
          <div className="btn-row">
            <Button disabled={disconnect.isPending} onClick={() => disconnect.mutate()}>
              Remove it
            </Button>
            {/* The safe choice has the focus. */}
            {/* eslint-disable-next-line jsx-a11y/no-autofocus */}
            <Button autoFocus variant="ghost" onClick={() => setRemoving(false)}>
              Keep it
            </Button>
          </div>
        </div>
      ) : (
        <div className="btn-row">
          <Button aria-expanded={choosing} onClick={() => setChoosing((v) => !v)}>
            {choosing ? "Close" : "Change model"}
          </Button>
          <Button variant="ghost" onClick={() => setRemoving(true)}>
            Remove the key…
          </Button>
        </div>
      )}
      {disconnect.isError && <p role="alert">{disconnect.error.message}</p>}
    </section>
  );
}

/** The models the key can use. Choosing one closes it. */
function ModelChoice({ onChosen }: { onChosen: () => void }) {
  const client = useQueryClient();
  const setup = useAiSetup();
  const models = useQuery<string[], AppError>({
    queryKey: ["ai-models"],
    queryFn: listAiModels,
    networkMode: "always",
    retry: false,
  });
  const choose = useMutation<null, AppError, string>({
    mutationFn: setAiModel,
    networkMode: "always",
    onSuccess: (_, model) => {
      client.setQueryData<AiSetup>(SETUP_KEY, { connected: true, model });
      onChosen();
    },
  });
  return (
    <div className="ai-models">
      {models.isPending && <p role="status">Reading the models your key can use…</p>}
      {models.isError && <p role="alert">{models.error.message}</p>}
      {models.data && (
        <label>
          Model{" "}
          <select value={setup.data?.model ?? ""} onChange={(e) => choose.mutate(e.target.value)}>
            {models.data.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
      )}
      <p className="muted">
        Google counts the daily limit for each model separately. Free keys cannot use every model in
        this list.
      </p>
      {choose.isError && <p role="alert">{choose.error.message}</p>}
    </div>
  );
}

/** The time now, once a second while `on`. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

/** What the AI is doing now, or how the last job for this course ended. */
export function AiJob({
  progress,
  busy = false,
  onRetry,
}: {
  progress: AiProgress;
  /** The AI is writing something else. */
  busy?: boolean;
  onRetry?: (work: AiWork) => void;
}) {
  const client = useQueryClient();
  const [stopping, setStopping] = useState(false);
  const [picking, setPicking] = useState(false);
  const [rekeying, setRekeying] = useState(false);
  const running = progress.state === "running";
  const now = useNow(running);
  const stop = (afterPart: boolean) => {
    if (!afterPart) setStopping(true);
    void stopAi(afterPart).finally(() => void client.invalidateQueries({ queryKey: PROGRESS_KEY }));
  };
  const total = progress.parts.length;
  const quiet = running && progress.waiting === null && now - progress.last_heard >= QUIET_MS;
  const minutes = Math.floor((now - progress.job_started) / 60_000);
  return (
    <section className="ai-job" aria-label="AI progress" aria-busy={running}>
      <div className="ai-job-head">
        {running && <span className={quiet ? "ai-pulse ai-pulse-quiet" : "ai-pulse"} />}
        <p role={progress.state === "failed" ? "alert" : "status"}>{progressText(progress)}</p>
        {running && total > 1 && (
          <span className="ai-job-count">
            Part {progress.part + 1} of {total}
          </span>
        )}
      </div>
      {running && (
        <>
          {total > 0 && (
            <ol className="ai-parts" aria-hidden="true">
              {progress.parts.map((part, i) => (
                <li
                  key={i}
                  title={partLabel(part)}
                  className={i < progress.part ? "done" : i === progress.part ? "now" : undefined}
                />
              ))}
            </ol>
          )}
          {/* Changes every second, so it is not announced; the minute line below is. */}
          <p className="ai-live" key={`${String(progress.part)}-${String(progress.attempt)}`}>
            {liveText(progress, now)}
          </p>
          {progress.attempt > 1 && (
            <p className="ai-job-note">
              Try {progress.attempt} of 3: the check found{" "}
              {progress.problems === 1 ? "1 mistake" : `${String(progress.problems)} mistakes`}, and
              the AI is correcting {progress.problems === 1 ? "it" : "them"}.
            </p>
          )}
          <p className="muted ai-times">
            <span>{duration(now - progress.part_started)} on this part</span>
            {total > 1 && <span>{duration(now - progress.job_started)} in all</span>}
          </p>
          <p className="visually-hidden" role="status">
            {minutes > 0 && `Still writing, ${String(minutes)} minutes so far.`}
          </p>
          {quiet && (
            <p className="ai-job-note">
              Nothing has come from Google for {duration(now - progress.last_heard)}. Big parts can
              take this long. Keep waiting, or stop and continue later.
            </p>
          )}
          <p className="muted">
            A part often takes 1 to 5 minutes. You can use other programs meanwhile, but keep
            KGPractica open.
          </p>
          <div className="btn-row">
            {total > 1 && (
              <Button disabled={stopping || progress.stop_after_part} onClick={() => stop(true)}>
                Stop after this part
              </Button>
            )}
            <Button
              variant={total > 1 ? "ghost" : "secondary"}
              disabled={stopping}
              onClick={() => stop(false)}
            >
              {stopping ? "Stopping…" : "Stop now"}
            </Button>
          </div>
          <p className="muted">
            Stop now throws away the part being written. Finished parts stay saved.
          </p>
        </>
      )}
      {progress.state === "failed" && (
        <>
          {progress.failure === "day_limit" && <p className="ai-job-more">{limitText(now)}</p>}
          {progress.failure === "key" && (
            <div className="btn-row">
              <Button aria-expanded={rekeying} onClick={() => setRekeying((v) => !v)}>
                {rekeying ? "Close" : "Use another key"}
              </Button>
            </div>
          )}
          {rekeying && <KeyForm onConnected={() => setRekeying(false)} />}
          {progress.details.length > 0 && (
            <details>
              <summary>What was wrong</summary>
              <ul>
                {progress.details.map((d, i) => (
                  <li key={i}>{d}</li>
                ))}
              </ul>
            </details>
          )}
          {progress.failure !== "key" && (
            <div className="btn-row">
              {onRetry && (
                <Button
                  variant={progress.failure === "day_limit" ? "secondary" : "primary"}
                  disabled={busy}
                  onClick={() => onRetry(progress.work)}
                >
                  Try again
                </Button>
              )}
              <Button aria-expanded={picking} onClick={() => setPicking((v) => !v)}>
                {picking ? "Close" : "Choose another model"}
              </Button>
            </div>
          )}
          {picking && <ModelChoice onChosen={() => setPicking(false)} />}
        </>
      )}
      {progress.requests > 0 && (
        <details className="ai-job-more">
          <summary>Details</summary>
          <p className="muted">
            {running ? "So far this uses" : "This used"} {count(tokens(progress.usage))} tokens in{" "}
            {progress.requests} {progress.requests === 1 ? "request" : "requests"} to Google.
          </p>
        </details>
      )}
      {!running && progress.notes.length > 0 && (
        <details open>
          <summary>
            The AI asks you to check{" "}
            {progress.notes.length === 1 ? "1 thing" : `${String(progress.notes.length)} things`}
          </summary>
          <ul>
            {progress.notes.map((note, i) => (
              <li key={i}>{note}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

/** What the AI has used for this course, read from the course's own record. */
export function AiUsage({ id, refresh }: { id: string; refresh: string }) {
  const used = useQuery<UsageView, AppError>({
    queryKey: ["ai-usage", id, refresh],
    queryFn: () => getAiUsage(id),
    networkMode: "always",
    retry: false,
    placeholderData: (old) => old,
  });
  const u = used.data;
  if (!u || u.requests === 0) return null;
  const all = tokens(u.usage);
  const wasted = tokens(u.wasted);
  return (
    <details className="ai-usage">
      <summary>
        Tokens used for this course: {count(all)} in {u.requests}{" "}
        {u.requests === 1 ? "request" : "requests"}
      </summary>
      <p className="muted">
        Google counts text in tokens, about 4 letters each: what KGPractica sends, what the AI
        thinks, and what it writes. Free keys have a limit per minute and per day.
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">Part</th>
            <th scope="col">Requests</th>
            <th scope="col">Sent</th>
            <th scope="col">Thinking</th>
            <th scope="col">Written</th>
          </tr>
        </thead>
        <tbody>
          {u.by_part.map((p) => (
            <tr key={p.step}>
              <th scope="row">{stepName(p.step)}</th>
              <td>{p.requests}</td>
              <td>{count(p.usage.input)}</td>
              <td>{count(p.usage.thinking)}</td>
              <td>{count(p.usage.output)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        Today: {u.today_requests} {u.today_requests === 1 ? "request" : "requests"},{" "}
        {count(tokens(u.today))} tokens.
      </p>
      {wasted > 0 && (
        <p>
          {count(wasted)} tokens ({Math.round((wasted / all) * 100)}%) went into answers with
          mistakes or answers that were lost. A model that makes fewer mistakes can cost less in the
          end.
        </p>
      )}
      {u.usage.cached > 0 && (
        <p className="muted">
          Google read {count(u.usage.cached)} of the sent tokens from its cache, because requests
          begin with the same instructions.
        </p>
      )}
    </details>
  );
}

/**
 * Each module of the outline and how far it is. While the AI writes (`progress` running), also
 * where the job is. A written module can be read and changed.
 */
export function ModuleList({
  outline,
  progress,
  onRead,
  onChange,
}: {
  outline: OutlineView;
  progress: AiProgress | null;
  onRead: (module: string) => void;
  onChange?: ((module: string) => void) | undefined;
}) {
  const running = progress?.state === "running" ? progress : null;
  return (
    <ol className="ai-modules-now" aria-label="Modules">
      {outline.modules.map((m) => {
        const [state, label] =
          running?.module === m.title
            ? ["now", "Writing now"]
            : m.written
              ? ["done", "Written"]
              : running?.parts.some((p) => p.module === m.title)
                ? ["next", "Later in this job"]
                : ["later", "Not yet"];
        const Cell = state === "now" ? CellHalfIcon : state === "done" ? CellDoneIcon : CellIcon;
        return (
          <li key={m.id} className={state}>
            <Cell />
            <span>{m.title}</span>
            <span className="ai-module-state">{label}</span>
            {m.written && (
              <Button variant="ghost" aria-label={`Read “${m.title}”`} onClick={() => onRead(m.id)}>
                Read
              </Button>
            )}
            {onChange && m.written && (
              <Button
                variant="ghost"
                aria-label={`Change “${m.title}”`}
                onClick={() => onChange(m.id)}
              >
                Change
              </Button>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function Outline({ outline }: { outline: OutlineView }) {
  const minutes = outline.modules.reduce((sum, m) => sum + m.minutes, 0);
  return (
    <div className="ai-outline">
      <h3>
        {outline.modules.length} modules, about {Math.max(1, Math.round(minutes / 60))} hours
      </h3>
      <p>
        <strong>At the end, students can:</strong> {outline.outcome}
      </p>
      {outline.project && (
        <p>
          <strong>Project:</strong> {outline.project}
        </p>
      )}
      <ol>
        {outline.modules.map((m) => (
          <li key={m.id}>
            <strong>{m.title}</strong> ({m.minutes} minutes{m.written ? ", written" : ""})
            <br />
            {m.situation}
            <details>
              <summary>What students read and do</summary>
              <p>Lesson: {m.sections.join(" · ")}</p>
              <ul>
                {m.levels.map((level, i) => (
                  <li key={i}>{level}</li>
                ))}
              </ul>
            </details>
          </li>
        ))}
      </ol>
      <Lines title="Left out of your lesson plan" lines={outline.left_out} />
      <Lines title="What the AI decided itself" lines={outline.assumptions} />
      {outline.packages.length > 0 && (
        <p role="note">
          This course needs extra Python packages ({outline.packages.join(", ")}). KGPractica cannot
          prepare them yet, so tasks that use them will not run. Ask for a course without them, or
          ask your technical team for help.
        </p>
      )}
    </div>
  );
}

function Lines({ title, lines }: { title: string; lines: string[] }) {
  if (!lines.length) return null;
  return (
    <>
      <p>
        <strong>{title}</strong>
      </p>
      <ul>
        {lines.map((line, i) => (
          <li key={i}>{line}</li>
        ))}
      </ul>
    </>
  );
}

/** The next part of the course: one main button, and at the outline the choice to change it first. */
export function NextPart({
  draft,
  outline,
  sender,
  onChangeFirst,
}: {
  draft: DraftSummary;
  outline: OutlineView | null;
  sender: Sender;
  onChangeFirst?: (() => void) | undefined;
}) {
  if (!outline) return null;
  const left = outline.modules.filter((m) => !m.written);
  const next = left[0];
  const say = nextStep(draft);
  const copy = "Copy the instructions";
  const rest: Task = {
    label: !next
      ? "Put the course together"
      : left.length === outline.modules.length
        ? "Write the whole course"
        : "Write everything that is left",
    here: next ? "Write everything that is left" : undefined,
    copy: next ? "Copy the instructions for everything" : copy,
    say: next ? ALL_STEPS : say,
    work: { kind: "rest" },
  };
  const one: Task = next
    ? {
        label: `Write “${next.title}”`,
        copy: "Copy the instructions for one module",
        say,
        work: { kind: "next_module" },
      }
    : rest;
  // Inside KGPractica one module at a time costs a click; in a program it costs a trip there.
  const [first, second] = sender.mode === "here" ? [one, rest] : [rest, one];
  return (
    <>
      {onChangeFirst && (
        <p>
          Read the outline. This is the time to change it: later, only single modules can change.
        </p>
      )}
      <div className="btn-row">
        <SendButton sender={sender} task={first} />
        {next && left.length > 1 && <SendButton sender={sender} task={second} secondary />}
        {onChangeFirst && <Button onClick={onChangeFirst}>Change something first</Button>}
      </div>
      {sender.mode === "program" && next && (
        <p className="muted">
          You can leave it to work, and read each module here as it is finished. A long course can
          reach your plan’s limit; then go on later from where it stopped.
        </p>
      )}
      {sender.mode === "here" && (
        <p className="muted">
          {next && jobSize(left.length)} If the limit is reached, everything written so far is kept
          and you can go on later.
        </p>
      )}
    </>
  );
}

/** Not a possible module ID. */
export const ALL_MODULES = "*";

/** Says what should change, in the teacher's own words. */
export function Change({
  question,
  modules,
  initial = null,
  sender,
  task,
  onCancel,
  onShowEarlier,
}: {
  question?: string | undefined;
  modules: { id: string; title: string }[];
  /** Starts with this module chosen. */
  initial?: string | null;
  sender: Sender;
  task: (request: string, module: string) => Task;
  /** The form was opened by the teacher: it takes the focus and can be closed. */
  onCancel?: (() => void) | undefined;
  onShowEarlier: () => void;
}) {
  const [request, setRequest] = useState("");
  const [module, setModule] = useState(initial ?? modules[0]?.id ?? "");
  const [empty, setEmpty] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const opened = onCancel !== undefined;
  const hint = useId();
  const all = module === ALL_MODULES;
  useEffect(() => {
    if (opened) field.current?.focus();
  }, [opened]);
  const send = () => {
    if (request.trim()) return sender.run(task(request.trim(), module));
    setEmpty(true);
    field.current?.focus();
  };
  return (
    <form
      className="ai-change"
      onSubmit={(e) => {
        e.preventDefault();
        if (!sender.disabled) send();
      }}
    >
      {modules.length > 0 && (
        <label>
          Module{" "}
          <select value={module} onChange={(e) => setModule(e.target.value)}>
            {modules.map((m) => (
              <option key={m.id} value={m.id}>
                {m.title}
              </option>
            ))}
            {modules.length > 1 && <option value={ALL_MODULES}>All modules</option>}
          </select>
        </label>
      )}
      {all && (
        <p className="muted">
          The AI goes through every finished module, so this takes longer and uses more of your AI
          plan. A module that needs no change stays as it is.
        </p>
      )}
      <label>
        {question ??
          (all ? "What should change in all modules?" : "What should change in this module?")}
        <textarea
          ref={field}
          rows={3}
          maxLength={2000}
          value={request}
          aria-describedby={empty ? hint : undefined}
          onChange={(e) => {
            setRequest(e.target.value);
            setEmpty(false);
          }}
        />
      </label>
      {empty && (
        <p role="alert" id={hint}>
          Write what should change first.
        </p>
      )}
      <div className="btn-row">
        <SendButton
          sender={sender}
          task={task(request, module)}
          onSend={send}
          secondary={!opened}
        />
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
      {sender.mode === "here" && (
        <p className="muted">
          The version before the change is kept.{" "}
          <button type="button" className="link-button" onClick={onShowEarlier}>
            Show earlier versions
          </button>
        </p>
      )}
    </form>
  );
}
