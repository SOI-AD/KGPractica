import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { describeError } from "../../app/errors";
import type { AppError } from "../../ipc/bindings/AppError";
import type { AvailableUpdate } from "../../ipc/bindings/AvailableUpdate";
import type { DownloadProgress } from "../../ipc/bindings/DownloadProgress";
import type { UpdaterStatus } from "../../ipc/bindings/UpdaterStatus";
import { useLocation } from "react-router";
import { routes } from "../../app/routes";
import { Button } from "../../ui/components/Button";
import { Dialog } from "../../ui/components/Dialog";
import { StatusBadge } from "../../ui/components/StatusBadge";

export interface AppUpdateServices {
  status: () => Promise<UpdaterStatus>;
  setAutoCheck: (on: boolean) => Promise<UpdaterStatus>;
  check: () => Promise<AvailableUpdate | null>;
  install: (onProgress: (p: DownloadProgress) => void) => Promise<void>;
}

export const APP_UPDATE_KEY = ["app-update-status"] as const;

type State =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "up_to_date" }
  | { kind: "available"; update: AvailableUpdate }
  | { kind: "installing"; progress: DownloadProgress | null };

function errorText(e: unknown): string {
  return typeof e === "object" && e !== null && "code" in e && "message" in e
    ? describeError(e as AppError)
    : "Something went wrong. Try again.";
}

function percent(p: DownloadProgress | null): string {
  if (!p) return "Starting the download…";
  if (p.total)
    return `Downloading… ${String(Math.min(100, Math.floor((p.downloaded / p.total) * 100)))}%`;
  return `Downloading… ${String(Math.round(p.downloaded / 1024 / 1024))} MB`;
}

/** Settings → App updates: a check at every start unless turned off; installing is always the learner's choice. */
export function AppUpdates({
  services,
  version,
}: {
  services: AppUpdateServices;
  version: string | null;
}) {
  const id = useId();
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: APP_UPDATE_KEY, queryFn: services.status });
  const [state, setState] = useState<State>({ kind: "idle" });
  const [error, setError] = useState<string | null>(null);

  async function check() {
    setError(null);
    setState({ kind: "checking" });
    try {
      const found = await services.check();
      setState(found ? { kind: "available", update: found } : { kind: "up_to_date" });
      void queryClient.invalidateQueries({ queryKey: APP_UPDATE_KEY });
    } catch (e: unknown) {
      setError(errorText(e));
      setState({ kind: "idle" });
    }
  }

  async function install() {
    setError(null);
    setState({ kind: "installing", progress: null });
    try {
      await services.install((progress) => setState({ kind: "installing", progress }));
    } catch (e: unknown) {
      setError(errorText(e));
      setState({ kind: "idle" });
    }
  }

  async function toggle(on: boolean) {
    try {
      queryClient.setQueryData(APP_UPDATE_KEY, await services.setAutoCheck(on));
    } catch (e: unknown) {
      setError(errorText(e));
    }
  }

  const s = status.data;
  return (
    <section className="card" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>App updates</h2>
      {s && !s.configured ? (
        <p>
          This build of KGPractica doesn&apos;t check for updates. Your trainer or IT team provides
          new versions.
        </p>
      ) : (
        <>
          <p>
            You have KGPractica {version ?? "…"}. Updates are signed and checked before they are
            installed. They never change your progress or your courses.
          </p>
          {s?.last_checked && (
            <p className="muted">Last checked {new Date(s.last_checked).toLocaleString()}.</p>
          )}
          {state.kind === "idle" && (
            <div className="btn-row">
              <Button onClick={() => void check()} disabled={!s}>
                Check for an app update
              </Button>
            </div>
          )}
          {state.kind === "checking" && <p role="status">Checking for an app update…</p>}
          {state.kind === "up_to_date" && (
            <p role="status">
              <StatusBadge tone="success">Up to date</StatusBadge> You have the newest version.
            </p>
          )}
          {state.kind === "available" && (
            <>
              <p role="status">
                <StatusBadge tone="info">Update available</StatusBadge> Version{" "}
                {state.update.version} is ready to install.
              </p>
              {state.update.notes && (
                <>
                  <h3>What&apos;s new</h3>
                  <p className="release-notes">{state.update.notes}</p>
                </>
              )}
              <p className="muted">
                KGPractica restarts to finish. Your progress is saved first. Finish any open
                assessment before updating.
              </p>
              <div className="btn-row">
                <Button variant="primary" onClick={() => void install()}>
                  Install and restart
                </Button>
                <Button onClick={() => setState({ kind: "idle" })}>Not now</Button>
              </div>
            </>
          )}
          {state.kind === "installing" && <p role="status">{percent(state.progress)}</p>}
          <div className="choice">
            <input
              type="checkbox"
              id={`${id}-auto`}
              disabled={!s}
              checked={s?.auto_check ?? false}
              onChange={(e) => void toggle(e.target.checked)}
            />
            <label htmlFor={`${id}-auto`}>
              Check for app updates when KGPractica starts (it never installs by itself)
            </label>
          </div>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

/**
 * Checks once at start and returns a newer signed version if there is one (ADR-0050). On unless
 * the learner turned it off in Settings. A failed check (offline) stays quiet.
 */
export function useStartupUpdateCheck(services: AppUpdateServices): AvailableUpdate | null {
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: APP_UPDATE_KEY, queryFn: services.status });
  const done = useRef(false);
  const [found, setFound] = useState<AvailableUpdate | null>(null);
  useEffect(() => {
    const s = status.data;
    if (done.current || !s?.configured || !s.auto_check) return;
    done.current = true;
    services
      .check()
      .then((update) => {
        setFound(update);
        return queryClient.invalidateQueries({ queryKey: APP_UPDATE_KEY });
      })
      .catch(() => undefined);
  }, [status.data, services, queryClient]);
  return found;
}

/** True while a checkpoint or the placement test is open: nothing may interrupt it. */
function inTest(pathname: string): boolean {
  return (
    document.documentElement.dataset.checkpoint === "locked" ||
    /^\/learn\/[^/]+\/quiz/.test(pathname) ||
    pathname.startsWith(routes.placement)
  );
}

/**
 * Asks to install a newer version when the app starts (ADR-0050), so nobody stays on an old one
 * without knowing. It waits until any checkpoint is over. "Later" asks again at the next start;
 * installing is always the learner's choice, and nothing installs by itself.
 */
export function UpdatePrompt({ services }: { services: AppUpdateServices }) {
  const found = useStartupUpdateCheck(services);
  const location = useLocation();
  const [later, setLater] = useState(false);
  const [progress, setProgress] = useState<DownloadProgress | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  if (!found || later || inTest(location.pathname)) return null;
  const installing = progress !== undefined;

  async function install() {
    setError(null);
    setProgress(null);
    try {
      // KGPractica restarts when this finishes.
      await services.install(setProgress);
    } catch (e: unknown) {
      setError(errorText(e));
      setProgress(undefined);
    }
  }

  return (
    <Dialog
      title="A new version of KGPractica is ready"
      onCancel={() => {
        if (!installing) setLater(true);
      }}
      actions={
        <>
          <Button variant="primary" disabled={installing} onClick={() => void install()}>
            {installing ? "Installing…" : "Install and restart"}
          </Button>
          <Button disabled={installing} onClick={() => setLater(true)}>
            Later
          </Button>
        </>
      }
    >
      <p>
        Version {found.version} is ready. You have {found.current_version}. Please install it so you
        have the latest fixes and course features.
      </p>
      {found.notes && (
        <>
          <h3>What&apos;s new</h3>
          <p className="release-notes">{found.notes}</p>
        </>
      )}
      <p className="muted">
        It takes a minute. KGPractica saves your progress and restarts. Your courses and answers
        stay as they are.
      </p>
      {installing && <p role="status">{percent(progress)}</p>}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </Dialog>
  );
}
