import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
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
  getBrief,
  listAiModels,
  openExternalUrl,
  saveBrief,
  setAiModel,
  startAi,
  stopAi,
} from "../../ipc/commands";
import { Button } from "../../ui/components/Button";
import { AiPrograms, changeText } from "./AiPrograms";
import { StateView } from "../../ui/components/StateView";
import {
  OUTLINE_STEP,
  QUIET_MS,
  count,
  duration,
  jobSize,
  limitText,
  liveText,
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

/** One key for all courses (ADR-0045). It is never shown again after it is saved. */
export function AiKey() {
  const client = useQueryClient();
  const setup = useAiSetup();
  const [key, setKey] = useState("");
  const [choosing, setChoosing] = useState(false);
  const [noBrowser, setNoBrowser] = useState(false);
  const update = (data: AiSetup) => client.setQueryData(SETUP_KEY, data);
  const connect = useMutation<AiSetup, AppError, string>({
    mutationFn: connectAi,
    networkMode: "always",
    // The key must not stay in this window's memory longer than needed.
    gcTime: 0,
    onSuccess: (data) => {
      setKey("");
      connect.reset();
      update(data);
    },
  });
  const disconnect = useMutation<AiSetup, AppError>({
    mutationFn: disconnectAi,
    networkMode: "always",
    onSuccess: update,
  });
  if (!setup.data) return setup.isError ? <p role="alert">{setup.error.message}</p> : null;

  if (setup.data.connected)
    return (
      <section className="ai-key" aria-label="AI connection">
        <p>
          <strong>Gemini is connected.</strong> Model: {setup.data.model ?? "not chosen"}
        </p>
        {choosing && <ModelChoice onChosen={() => setChoosing(false)} />}
        <div className="btn-row">
          <Button aria-expanded={choosing} onClick={() => setChoosing((v) => !v)}>
            {choosing ? "Close" : "Change model"}
          </Button>
          <Button
            variant="ghost"
            disabled={disconnect.isPending}
            onClick={() => disconnect.mutate()}
          >
            Remove the key
          </Button>
        </div>
        {disconnect.isError && <p role="alert">{disconnect.error.message}</p>}
      </section>
    );

  return (
    <details className="ai-key">
      <summary>Let Gemini write the course here</summary>
      <form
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
            <label htmlFor="ai-key">Paste the key here</label>
            <div className="draft-new-row">
              <input
                id="ai-key"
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
    </details>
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
            {progress.requests > 0 && <span>{count(tokens(progress.usage))} tokens so far</span>}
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
      {!running && progress.requests > 0 && (
        <p className="muted ai-job-more">
          This used {count(tokens(progress.usage))} tokens in {progress.requests}{" "}
          {progress.requests === 1 ? "request" : "requests"}.
        </p>
      )}
      {progress.state === "failed" && (
        <>
          {progress.failure === "day_limit" && <p className="ai-job-more">{limitText(now)}</p>}
          {progress.failure === "key" && (
            <p className="ai-job-more">
              Remove the key above, then connect a new one from Google AI Studio.
            </p>
          )}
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
 * where the job is. `onChange` offers a change of each written module.
 */
export function ModuleList({
  outline,
  progress,
  onChange,
}: {
  outline: OutlineView;
  progress: AiProgress | null;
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
        return (
          <li key={m.id} className={state}>
            <span>{m.title}</span>
            <span className="ai-module-state">{label}</span>
            {onChange && m.written && !running && (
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

/** The lesson plan. Gemini writes the outline from it here, or the teacher's own program does. */
export function Brief({
  id,
  connected,
  busy,
  onWrite,
}: {
  id: string;
  /** Gemini is connected. */
  connected: boolean;
  busy: boolean;
  onWrite: () => void;
}) {
  const brief = useQuery<string, AppError>({
    queryKey: ["brief", id],
    queryFn: () => getBrief(id),
    networkMode: "always",
    gcTime: 0,
  });
  const [text, setText] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const save = useMutation<null, AppError, { text: string; write: boolean }>({
    mutationFn: ({ text }) => saveBrief(id, text),
    networkMode: "always",
    onSuccess: (_, { write }) => {
      if (write) onWrite();
    },
  });
  if (brief.isPending) return <StateView kind="loading" title="Reading the brief…" />;
  if (brief.isError) return <p role="alert">{brief.error.message}</p>;
  const value = text ?? brief.data;
  return (
    <form
      className="ai-brief"
      onSubmit={(e) => {
        e.preventDefault();
        if (connected && agreed && !busy) save.mutate({ text: value, write: true });
      }}
    >
      <label htmlFor={`brief-${id}`}>Describe the course</label>
      <p className="muted" id={`brief-help-${id}`}>
        Write after each question. Leave out what you don’t know, and the AI will choose. Paste your
        lesson plan at the end.
      </p>
      <textarea
        id={`brief-${id}`}
        aria-describedby={`brief-help-${id}`}
        rows={18}
        value={value}
        onChange={(e) => {
          setText(e.target.value);
          save.reset();
        }}
      />
      {connected && (
        <div className="notice">
          <p>
            Gemini: KGPractica sends this text, and later the course itself, to Google. With a free
            key, Google may use what you send to improve its products.
          </p>
        </div>
      )}
      <label className="draft-agree">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        It has no student names or marks, no confidential papers, and nothing I may not share.
      </label>
      <div className="btn-row">
        {connected && (
          <Button variant="primary" type="submit" disabled={!agreed || busy || save.isPending}>
            Write the outline
          </Button>
        )}
        <Button
          disabled={save.isPending}
          onClick={() => save.mutate({ text: value, write: false })}
        >
          Save for later
        </Button>
      </div>
      <p role="status" className="muted">
        {save.isSuccess && "Saved"}
      </p>
      {save.isError && <p role="alert">{save.error.message}</p>}
      <AiPrograms
        id={id}
        text={OUTLINE_STEP}
        disabled={!agreed || save.isPending}
        before={() => saveBrief(id, value)}
      />
    </form>
  );
}

export function Outline({ outline, open }: { outline: OutlineView; open: boolean }) {
  const minutes = outline.modules.reduce((sum, m) => sum + m.minutes, 0);
  return (
    <details className="ai-outline" open={open}>
      <summary>
        Outline: {outline.modules.length} modules, about {Math.max(1, Math.round(minutes / 60))}{" "}
        hours
      </summary>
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
    </details>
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

export function Continue({
  draft,
  outline,
  busy,
  onStart,
  changing = null,
}: {
  draft: DraftSummary;
  outline: OutlineView;
  busy: boolean;
  onStart: (work: AiWork) => void;
  /** A written module the teacher chose to change: the form opens for it. */
  changing?: string | null;
}) {
  const written = outline.modules.filter((m) => m.written);
  const next = outline.modules.find((m) => !m.written);
  const finished = draft.stage === "course";
  return (
    <>
      {!finished && (
        <>
          {draft.stage === "outline" && (
            <p>Read the outline. Ask for changes now: later, only single modules can change.</p>
          )}
          <div className="btn-row">
            {next ? (
              <>
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={() => onStart({ kind: "next_module" })}
                >
                  Write “{next.title}”
                </Button>
                <Button disabled={busy} onClick={() => onStart({ kind: "rest" })}>
                  Write everything that is left
                </Button>
              </>
            ) : (
              <Button variant="primary" disabled={busy} onClick={() => onStart({ kind: "rest" })}>
                Put the course together
              </Button>
            )}
          </div>
          <p className="muted">
            {jobSize(outline.modules.filter((m) => !m.written).length)} If the limit is reached,
            everything written so far is kept and you can go on later.
          </p>
        </>
      )}
      {draft.stage === "outline" ? (
        <Change
          id={draft.id}
          label="What should change in the outline?"
          busy={busy}
          onSend={(request) => onStart({ kind: "change_outline", request })}
        />
      ) : (
        written.length > 0 && (
          <Change
            key={changing ?? ""}
            id={draft.id}
            label="What should change in this module?"
            modules={written}
            initial={changing}
            busy={busy}
            onSend={(request, module) => onStart({ kind: "change_module", module, request })}
          />
        )
      )}
    </>
  );
}

/** Says what should change, in the teacher's own words. */
export function Change({
  id,
  label,
  modules = [],
  initial = null,
  shown = false,
  busy,
  onSend,
}: {
  /** The course. */
  id: string;
  label: string;
  modules?: { id: string; title: string }[];
  /** Opens the form with this module chosen. */
  initial?: string | null;
  /** Starts open, without taking the focus. */
  shown?: boolean;
  busy: boolean;
  onSend: (request: string, module: string) => void;
}) {
  const [request, setRequest] = useState("");
  const [module, setModule] = useState(initial ?? modules[0]?.id ?? "");
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (initial) field.current?.focus();
  }, [initial]);
  return (
    <details className="ai-change" open={initial || shown ? true : undefined}>
      <summary>Ask for a change</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (request.trim()) onSend(request, module);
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
            </select>
          </label>
        )}
        <label>
          {label}
          <textarea
            ref={field}
            rows={3}
            maxLength={2000}
            value={request}
            onChange={(e) => setRequest(e.target.value)}
          />
        </label>
        <Button type="submit" disabled={busy || !request.trim()}>
          Change it
        </Button>
        <p className="muted">
          The earlier version is kept in the course’s folder, under authoring/history.
        </p>
        <AiPrograms id={id} text={changeText(request, module)} disabled={busy || !request.trim()} />
      </form>
    </details>
  );
}
