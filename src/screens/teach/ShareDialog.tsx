import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import type { AccessEntry } from "../../ipc/bindings/AccessEntry";
import type { AppError } from "../../ipc/bindings/AppError";
import type { CourseSharing } from "../../ipc/bindings/CourseSharing";
import type { SharingChange } from "../../ipc/bindings/SharingChange";
import type { TrainerLookup } from "../../ipc/bindings/TrainerLookup";
import { courseSharing, findTrainer, shareCourse, unshareCourse } from "../../ipc/commands";
import { Dialog } from "../../ui/components/Dialog";

const ROLE: Record<string, string> = {
  you: "You",
  trainer: "Trainer",
  organization: "Organization key",
  unknown: "Other key",
};

const INVITE =
  "I'd like to share a KGPractica course's student work with you. Open KGPractica → Teach and choose “Let course owners find me”, then tell me your GitHub username.";

/** Initials in a coloured circle, like a document-sharing dialog without photos. */
export function Avatar({
  login,
  name,
}: {
  login: string | null;
  name?: string | null | undefined;
}) {
  const label = (name ?? login ?? "?").trim();
  const initials =
    label
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? "")
      .join("") || "?";
  let hue = 0;
  for (const ch of login ?? label) hue = (hue * 31 + ch.charCodeAt(0)) % 360;
  return (
    <span
      className="avatar"
      aria-hidden="true"
      style={{ background: `hsl(${String(hue)} 55% 42%)` }}
    >
      {login ? initials : "🔑"}
    </span>
  );
}

/** Google-Docs-style sharing: add co-trainers by GitHub username (ADR-0034). */
export function ShareDialog({
  repository,
  title,
  onClose,
}: {
  repository: string;
  title: string;
  onClose: () => void;
}) {
  const inputId = useId();
  const client = useQueryClient();
  const [login, setLogin] = useState("");
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const sharing = useQuery<CourseSharing, AppError>({
    queryKey: ["course-sharing", repository],
    queryFn: () => courseSharing(repository),
    retry: false,
    networkMode: "always",
  });
  const lookup = useMutation<TrainerLookup, AppError, string>({ mutationFn: findTrainer });
  const done = (change: SharingChange) => {
    setLogin("");
    lookup.reset();
    setConfirmRemove(null);
    void client.invalidateQueries({ queryKey: ["course-sharing", repository] });
    return change;
  };
  const share = useMutation<SharingChange, AppError, string>({
    mutationFn: (who) => shareCourse(repository, who),
    onSuccess: done,
  });
  const remove = useMutation<SharingChange, AppError, string>({
    mutationFn: (who) => unshareCourse(repository, who),
    onSuccess: done,
  });
  const busy = share.isPending || remove.isPending;
  const data = sharing.data;
  const editable = data !== undefined && data.can_edit && !data.blocked;
  const result = share.data ?? remove.data;
  const found = lookup.data;
  const already = found
    ? data?.entries.some((e) => e.person?.github_id === found.person.github_id)
    : false;

  return (
    <Dialog
      title={`Share “${title}”`}
      onCancel={onClose}
      actions={
        <button className="btn btn-primary" onClick={onClose}>
          Done
        </button>
      }
    >
      <div className="share-dialog">
        {sharing.isPending ? (
          <p role="status">Checking who has access…</p>
        ) : sharing.isError ? (
          <div role="alert" className="teach-banner tone-warning">
            {sharing.error.message}{" "}
            <button className="btn btn-secondary" onClick={() => void sharing.refetch()}>
              Try again
            </button>
          </div>
        ) : (
          <>
            {data?.blocked && (
              <p className="teach-banner tone-warning" role="note">
                {data.blocked}
              </p>
            )}
            <form
              className="share-add"
              onSubmit={(e) => {
                e.preventDefault();
                const who = login.trim().replace(/^@/, "");
                if (who) lookup.mutate(who);
              }}
            >
              <label htmlFor={inputId}>Add a co-trainer by GitHub username</label>
              <div className="share-add-row">
                <input
                  id={inputId}
                  value={login}
                  onChange={(e) => {
                    setLogin(e.target.value);
                    lookup.reset();
                  }}
                  placeholder="e.g. priya-k"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={!editable || busy}
                />
                <button
                  className="btn btn-secondary"
                  type="submit"
                  disabled={!editable || busy || !login.trim() || lookup.isPending}
                >
                  {lookup.isPending ? "Finding…" : "Find"}
                </button>
              </div>
            </form>

            {lookup.isError && (
              <p role="alert" className="share-error">
                {lookup.error.message}
              </p>
            )}
            {found && (
              <div className="share-candidate">
                <Avatar login={found.person.login} name={found.person.name} />
                <div className="share-who">
                  <strong>{found.teacher?.name ?? found.person.name ?? found.person.login}</strong>
                  <span className="muted">
                    {found.teacher?.department ? `${found.teacher.department} · ` : ""}@
                    {found.person.login}
                  </span>
                </div>
                {already ? (
                  <span className="muted">Already has access</span>
                ) : found.recipients.length ? (
                  <button
                    className="btn btn-primary"
                    disabled={busy}
                    onClick={() => share.mutate(found.person.login)}
                  >
                    {share.isPending ? "Sharing…" : "Share"}
                  </button>
                ) : (
                  <div className="share-invite">
                    <span>
                      {found.person.login} hasn’t turned on sharing yet. Ask them to open Teach and
                      choose “Let course owners find me”.
                    </span>
                    <button
                      className="btn btn-secondary"
                      onClick={() =>
                        void navigator.clipboard.writeText(INVITE).then(
                          () => setCopied(true),
                          () => setCopied(false),
                        )
                      }
                    >
                      {copied ? "Copied" : "Copy message"}
                    </button>
                  </div>
                )}
              </div>
            )}

            <h3 className="share-heading">People with access</h3>
            <ul className="share-people">
              {data?.entries.map((e) => (
                <PersonRow
                  key={e.recipients.join(",")}
                  entry={e}
                  removable={editable && e.role === "trainer" && !busy}
                  confirming={confirmRemove === e.person?.login}
                  removing={remove.isPending && remove.variables === e.person?.login}
                  askRemove={() => setConfirmRemove(e.person?.login ?? null)}
                  cancel={() => setConfirmRemove(null)}
                  confirm={() => e.person && remove.mutate(e.person.login)}
                />
              ))}
              {!data?.entries.length && (
                <li className="muted">
                  Nobody yet. Students’ checkpoint interruptions and protected work are only
                  recorded once someone has access.
                </li>
              )}
            </ul>

            <p role="status" className="share-status">
              {result
                ? `Published version ${result.version}${result.tag ? ` (${result.tag})` : ""}. Work students send after they update the course is readable by everyone listed.`
                : ""}
            </p>
            {(share.isError || remove.isError) && (
              <p role="alert" className="share-error">
                {(share.error ?? remove.error)?.message}
              </p>
            )}
            <p className="muted share-note">
              Sharing or removing someone publishes a new version of the course
              {data ? ` (after ${data.version})` : ""}. New access covers work sent after students
              update; someone removed can still read what they could read before.
            </p>
          </>
        )}
      </div>
    </Dialog>
  );
}

function PersonRow({
  entry,
  removable,
  confirming,
  removing,
  askRemove,
  cancel,
  confirm,
}: {
  entry: AccessEntry;
  removable: boolean;
  confirming: boolean;
  removing: boolean;
  askRemove: () => void;
  cancel: () => void;
  confirm: () => void;
}) {
  const p = entry.person;
  const key = entry.recipients[0] ?? "";
  return (
    <li className="share-person">
      <Avatar login={p?.login ?? null} name={p?.name} />
      <div className="share-who">
        <strong>
          {p ? (p.name ?? p.login) : ROLE[entry.role]}
          {entry.role === "you" && <span className="muted"> (you)</span>}
        </strong>
        <span className="muted">
          {p ? `@${p.login}` : `${key.slice(0, 10)}…${key.slice(-6)}`}
          {entry.recipients.length > 1 && ` · ${String(entry.recipients.length)} devices`}
        </span>
      </div>
      {confirming ? (
        <span className="share-confirm">
          <button className="btn btn-danger" disabled={removing} onClick={confirm}>
            {removing ? "Removing…" : "Remove"}
          </button>
          <button className="btn btn-secondary" disabled={removing} onClick={cancel}>
            Cancel
          </button>
        </span>
      ) : removable ? (
        <button
          className="btn btn-ghost"
          aria-label={`Remove ${p?.login ?? "this key"}`}
          onClick={askRemove}
        >
          {ROLE[entry.role]} · Remove
        </button>
      ) : (
        <span className="share-role">{ROLE[entry.role] ?? entry.role}</span>
      )}
    </li>
  );
}
