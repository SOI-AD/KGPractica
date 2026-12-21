import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { AiProgress } from "../../ipc/bindings/AiProgress";
import type { AiSetup } from "../../ipc/bindings/AiSetup";
import type { AiWork } from "../../ipc/bindings/AiWork";
import type { AppError } from "../../ipc/bindings/AppError";
import type { DraftSummary } from "../../ipc/bindings/DraftSummary";
import type { OutlineView } from "../../ipc/bindings/OutlineView";
import {
  connectAi,
  disconnectAi,
  getAiProgress,
  getAiSetup,
  getBrief,
  getOutline,
  listAiModels,
  openExternalUrl,
  saveBrief,
  setAiModel,
  startAi,
  stopAi,
} from "../../ipc/commands";
import { Button } from "../../ui/components/Button";
import { StateView } from "../../ui/components/StateView";
import { progressText } from "./drafts";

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
  const models = useQuery<string[], AppError>({
    queryKey: ["ai-models"],
    queryFn: listAiModels,
    enabled: choosing,
    networkMode: "always",
    retry: false,
  });
  const choose = useMutation<null, AppError, string>({
    mutationFn: setAiModel,
    networkMode: "always",
    onSuccess: (_, model) => {
      update({ connected: true, model });
      setChoosing(false);
    },
  });
  if (!setup.data) return setup.isError ? <p role="alert">{setup.error.message}</p> : null;

  if (setup.data.connected)
    return (
      <section className="ai-key" aria-label="AI connection">
        <p>
          <strong>Gemini is connected.</strong> Model: {setup.data.model ?? "not chosen"}
        </p>
        {choosing && (
          <>
            {models.isPending && <p role="status">Reading the models your key can use…</p>}
            {models.isError && <p role="alert">{models.error.message}</p>}
            {models.data && (
              <label>
                Model{" "}
                <select
                  value={setup.data.model ?? ""}
                  onChange={(e) => choose.mutate(e.target.value)}
                >
                  {models.data.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </label>
            )}
            <p className="muted">
              Google counts the daily limit for each model separately. Free keys cannot use every
              model in this list.
            </p>
          </>
        )}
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
        {(disconnect.error ?? choose.error) && (
          <p role="alert">{(disconnect.error ?? choose.error)?.message}</p>
        )}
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

/** What the AI is doing now, or how the last job for this course ended. */
export function AiJob({ progress }: { progress: AiProgress }) {
  const client = useQueryClient();
  const [stopping, setStopping] = useState(false);
  const running = progress.state === "running";
  return (
    <section className="ai-job" aria-label="AI progress">
      {/* The changing letter count is not announced, or a screen reader would never stop. */}
      <p role={progress.state === "failed" ? "alert" : "status"}>{progressText(progress)}</p>
      {running && (
        <>
          <progress aria-label="The AI is writing" />
          <p className="muted">
            {progress.waiting !== null
              ? `Goes on in ${String(progress.waiting)} seconds.`
              : progress.received > 0
                ? `${progress.received.toLocaleString("en")} letters received`
                : "The AI thinks first. This can take a few minutes."}
          </p>
          <div className="btn-row">
            <Button
              disabled={stopping}
              onClick={() => {
                setStopping(true);
                void stopAi().finally(
                  () => void client.invalidateQueries({ queryKey: PROGRESS_KEY }),
                );
              }}
            >
              {stopping ? "Stopping…" : "Stop"}
            </Button>
          </div>
        </>
      )}
      {!running && progress.notes.length > 0 && (
        <details>
          <summary>What the AI asks you to check</summary>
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

/** The next thing the AI can do for this course. */
export function WriteWithAi({
  draft,
  busy,
  progress,
  onStarted,
}: {
  draft: DraftSummary;
  /** The AI is writing, for this or another course. */
  busy: boolean;
  progress: AiProgress | null;
  onStarted: () => void;
}) {
  const mine = progress?.draft === draft.id ? progress : null;
  const outline = useQuery<OutlineView | null, AppError>({
    queryKey: ["outline", draft.id, draft.stage, draft.modules_written, mine?.saved, mine?.state],
    queryFn: () => getOutline(draft.id),
    networkMode: "always",
    enabled: draft.stage !== "brief",
    retry: false,
    placeholderData: (old) => old,
  });
  const start = useStartAi(draft.id, onStarted);
  const running = mine?.state === "running";
  const begin = (work: AiWork) => start.mutate(work);

  return (
    <div className="ai-write">
      {running ? null : draft.stage === "brief" ? (
        <Brief id={draft.id} busy={busy} onWrite={() => begin({ kind: "outline" })} />
      ) : outline.isError ? (
        <p role="alert">{outline.error.message}</p>
      ) : outline.data ? (
        <>
          <Outline outline={outline.data} open={draft.stage === "outline"} />
          <Continue draft={draft} outline={outline.data} busy={busy} onStart={begin} />
        </>
      ) : null}
      {start.isError && <p role="alert">{start.error.message}</p>}
      {mine && <AiJob key={running ? "running" : "ended"} progress={mine} />}
      {busy && !mine && <p className="muted">The AI is writing another course now.</p>}
    </div>
  );
}

function Brief({ id, busy, onWrite }: { id: string; busy: boolean; onWrite: () => void }) {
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
        save.mutate({ text: value, write: true });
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
      <div className="notice">
        <p>
          KGPractica sends this text, and later the course itself, to Google. With a free key,
          Google may use what you send to improve its products.
        </p>
      </div>
      <label className="draft-agree">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        It has no student names or marks, no confidential papers, and nothing I may not share.
      </label>
      <div className="btn-row">
        <Button variant="primary" type="submit" disabled={!agreed || busy || save.isPending}>
          Write the outline
        </Button>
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
    </form>
  );
}

function Outline({ outline, open }: { outline: OutlineView; open: boolean }) {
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

function Continue({
  draft,
  outline,
  busy,
  onStart,
}: {
  draft: DraftSummary;
  outline: OutlineView;
  busy: boolean;
  onStart: (work: AiWork) => void;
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
            Each module takes at least 3 requests of your daily limit. If the limit is reached,
            everything written so far is kept and you can go on later.
          </p>
        </>
      )}
      {draft.stage === "outline" ? (
        <Change
          label="What should change in the outline?"
          busy={busy}
          onSend={(request) => onStart({ kind: "change_outline", request })}
        />
      ) : (
        written.length > 0 && (
          <Change
            label="What should change in this module?"
            modules={written}
            busy={busy}
            onSend={(request, module) => onStart({ kind: "change_module", module, request })}
          />
        )
      )}
    </>
  );
}

function Change({
  label,
  modules = [],
  busy,
  onSend,
}: {
  label: string;
  modules?: { id: string; title: string }[];
  busy: boolean;
  onSend: (request: string, module: string) => void;
}) {
  const [request, setRequest] = useState("");
  const [module, setModule] = useState(modules[0]?.id ?? "");
  return (
    <details className="ai-change">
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
      </form>
    </details>
  );
}
