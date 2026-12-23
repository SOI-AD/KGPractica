import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { describeError } from "../../app/errors";
import type { AppError } from "../../ipc/bindings/AppError";
import type { InstalledCourse } from "../../ipc/bindings/InstalledCourse";
import type { PrepareResult } from "../../ipc/bindings/PrepareResult";
import type { UpdateCheck } from "../../ipc/bindings/UpdateCheck";
import type { UpdateDiff } from "../../ipc/bindings/UpdateDiff";
import type { UpdateStage } from "../../ipc/bindings/UpdateStage";
import { Button } from "../../ui/components/Button";
import { StatusBadge } from "../../ui/components/StatusBadge";
import { SourceVerification, useSourceVerification } from "../course/Verification";

/** What the card needs from the app; tests substitute fakes. */
export interface UpdateServices {
  check: (contentId: string) => Promise<UpdateCheck>;
  prepare: (
    contentId: string,
    refName: string,
    onProgress: (s: UpdateStage) => void,
  ) => Promise<PrepareResult>;
  apply: (contentId: string) => Promise<InstalledCourse>;
  cancel: (contentId: string) => Promise<void>;
  rollback: (contentId: string) => Promise<InstalledCourse>;
}

type Ready = Extract<PrepareResult, { status: "ready" }>;
type Invalid = Extract<PrepareResult, { status: "invalid" }>;

type State =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "checked"; check: UpdateCheck }
  | { kind: "downloading"; stage: UpdateStage }
  | { kind: "review"; ready: Ready; check: UpdateCheck }
  | { kind: "invalid"; result: Invalid }
  | { kind: "up_to_date" }
  | { kind: "applying" }
  | { kind: "done"; course: InstalledCourse; rolledBack: boolean };

const STAGES: Record<UpdateStage, string> = {
  downloading: "Downloading the new version…",
  validating: "Checking the new version…",
  comparing: "Comparing it with your current version…",
};

function errorText(e: unknown): string {
  return typeof e === "object" && e !== null && "code" in e && "message" in e
    ? describeError(e as AppError)
    : "Something went wrong. Try again.";
}

function List({ title, items, mono = false }: { title: string; items: string[]; mono?: boolean }) {
  if (items.length === 0) return null;
  return (
    <>
      <h4>{title}</h4>
      <ul>
        {items.map((i) => (
          <li key={i} className={mono ? "mono break" : undefined}>
            {i}
          </li>
        ))}
      </ul>
    </>
  );
}

function DiffSummary({ diff }: { diff: UpdateDiff }) {
  const acts = (list: UpdateDiff["activities_added"]) =>
    list.map((a) => `${a.activity_id} (${a.module_title})`);
  const empty = Object.values(diff).every((v) => Array.isArray(v) && v.length === 0);
  if (empty) return <p>No lessons or activities change; only other course files do.</p>;
  return (
    <div className="update-diff">
      <List title="New modules" items={diff.modules_added} />
      <List title="Removed modules" items={diff.modules_removed} />
      <List title="Updated lessons" items={diff.lessons_changed} />
      <List title="New activities" items={acts(diff.activities_added)} />
      <List title="Updated activities" items={acts(diff.activities_changed)} />
      <List title="Activities no longer in the course" items={acts(diff.activities_retired)} />
      {diff.activities_retired.length > 0 && (
        <p className="muted">
          Your attempts and XP for activities no longer in the course are kept, as work from an
          earlier version.
        </p>
      )}
      <List title="New features this version uses" items={diff.features_added} />
      <List title="Trainer keys added" items={diff.trainer_keys_added} mono />
      {diff.trainer_keys_added.length > 0 && (
        <p>
          After you update, whoever holds an added key can read the encrypted parts of the work you
          send, including earlier answers sent again with it. Ask your trainer if you don&apos;t
          expect this.
        </p>
      )}
      <List title="Trainer keys removed" items={diff.trainer_keys_removed} mono />
      {diff.trainer_keys_removed.length > 0 && (
        <p className="muted">
          Whoever holds a removed key can&apos;t read the encrypted parts of work you send after
          updating. They can still read what you already sent.
        </p>
      )}
    </div>
  );
}

/** Warns before switching to a version SOI-AD has not approved (ADR-0038). Never blocks it. */
function ConfirmUpdate({
  url,
  to,
  onUpdate,
  onCancel,
}: {
  url: string;
  to: Ready["to"];
  onUpdate: () => void;
  onCancel: () => void;
}) {
  const verification = useSourceVerification(url, to.ref_name);
  const verified = verification.data?.status === "verified";
  return (
    <>
      <SourceVerification check={verification} />
      <div className="btn-row">
        <Button variant="primary" disabled={verification.isPending} onClick={onUpdate}>
          {verified || verification.isPending
            ? `Update to ${to.content_version}`
            : `Update to ${to.content_version} anyway`}
        </Button>
        <Button onClick={onCancel}>Not now</Button>
      </div>
    </>
  );
}

/** Course content updates (Phase 9): every step is the learner's choice. */
export function ContentUpdates({
  course,
  services,
  autoCheck = false,
}: {
  course: InstalledCourse;
  services: UpdateServices;
  /** Check at once: the learner already asked, e.g. with "Check for updates" on the course page. */
  autoCheck?: boolean;
}) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<State>({ kind: "idle" });
  const [error, setError] = useState<string | null>(null);
  const id = course.content_id;

  async function run(f: () => Promise<void>) {
    setError(null);
    try {
      await f();
    } catch (e: unknown) {
      setError(errorText(e));
      setState({ kind: "idle" });
    }
  }

  const check = () =>
    run(async () => {
      setState({ kind: "checking" });
      setState({ kind: "checked", check: await services.check(id) });
    });

  const prepare = (refName: string, c: UpdateCheck) =>
    run(async () => {
      setState({ kind: "downloading", stage: "downloading" });
      const result = await services.prepare(id, refName, (stage) =>
        setState({ kind: "downloading", stage }),
      );
      if (result.status === "ready") setState({ kind: "review", ready: result, check: c });
      else if (result.status === "invalid") setState({ kind: "invalid", result });
      else setState({ kind: "up_to_date" });
    });

  const finish = (f: () => Promise<InstalledCourse>, rolledBack: boolean) =>
    run(async () => {
      setState({ kind: "applying" });
      const updated = await f();
      setState({ kind: "done", course: updated, rolledBack });
      // Lessons, activities and the course list all change.
      void queryClient.invalidateQueries();
    });

  const cancel = () =>
    run(async () => {
      await services.cancel(id);
      setState({ kind: "idle" });
    });

  const started = useRef(false);
  useEffect(() => {
    if (autoCheck && !started.current) {
      started.current = true;
      void check();
    }
    // `check` is recreated each render; this runs once, when the panel opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoCheck]);

  const busy =
    state.kind === "checking" || state.kind === "downloading" || state.kind === "applying";
  const c = state.kind === "checked" ? state.check : null;

  return (
    <section className="card" aria-labelledby="content-title">
      <h2 id="content-title">Course content</h2>
      <p>
        <strong>{course.title}</strong>, version {course.content_version}
        {/* The release name is said only when it adds something, not "1.2.0 (v1.2.0)". */}
        {course.ref_name.replace(/^v/, "") !== course.content_version && ` (${course.ref_name})`}.
      </p>
      <p className="muted">
        Updating never changes your progress, answers or submissions. The version you have now is
        kept, so you can go back to it.
      </p>

      {state.kind === "idle" && (
        <div className="btn-row">
          <Button onClick={() => void check()}>Check for updates</Button>
        </div>
      )}
      {busy && (
        <p role="status">
          {state.kind === "downloading"
            ? STAGES[state.stage]
            : state.kind === "applying"
              ? "Switching versions…"
              : "Checking for updates…"}
        </p>
      )}

      {c && (
        <>
          {c.follows_release ? (
            c.newer_releases.length > 0 ? (
              <>
                <p role="status">
                  <StatusBadge tone="info">Update available</StatusBadge>{" "}
                  {c.newer_releases.length === 1 ? "A newer release is" : "Newer releases are"}{" "}
                  available.
                </p>
                <div className="btn-row">
                  {c.newer_releases.slice(0, 5).map((tag) => (
                    <Button key={tag} variant="primary" onClick={() => void prepare(tag, c)}>
                      Review {tag}
                    </Button>
                  ))}
                </div>
              </>
            ) : (
              <p role="status">
                <StatusBadge tone="success">Up to date</StatusBadge> You have the newest release.
              </p>
            )
          ) : c.branch_moved ? (
            <>
              <p role="status">
                <StatusBadge tone="info">Update available</StatusBadge> The course has changed since
                you installed it.
              </p>
              <div className="btn-row">
                <Button variant="primary" onClick={() => void prepare(c.current.ref_name, c)}>
                  Review the changes
                </Button>
              </div>
            </>
          ) : (
            <p role="status">
              <StatusBadge tone="success">Up to date</StatusBadge> There are no changes to the
              course.
            </p>
          )}
          {c.previous && (
            <div className="btn-row">
              <Button onClick={() => void finish(() => services.rollback(id), true)}>
                Go back to version {c.previous.content_version}
              </Button>
            </div>
          )}
        </>
      )}

      {state.kind === "review" && (
        <>
          <h3>
            Version {state.ready.from.content_version} → {state.ready.to.content_version}
          </h3>
          <DiffSummary diff={state.ready.diff} />
          <ConfirmUpdate
            url={course.source_url}
            to={state.ready.to}
            onUpdate={() => void finish(() => services.apply(id), false)}
            onCancel={() => void cancel()}
          />
        </>
      )}

      {state.kind === "invalid" && (
        <div role="alert">
          <p>
            This version can&apos;t be used by this version of KGPractica, so nothing was changed:
          </p>
          <ul>
            {state.result.diagnostics.diagnostics
              .filter((d) => d.severity === "error")
              .slice(0, 10)
              .map((d, i) => (
                <li key={i}>{d.message}</li>
              ))}
          </ul>
          <p>An app update may add what it needs.</p>
        </div>
      )}
      {state.kind === "up_to_date" && <p role="status">You already have that version.</p>}
      {state.kind === "done" && (
        <p role="status">
          <StatusBadge tone="success">{state.rolledBack ? "Switched back" : "Updated"}</StatusBadge>{" "}
          You now have version {state.course.content_version}.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
