import { ArrowRightIcon } from "../../ui/icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Paged } from "../../ui/components/Pager";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { routes } from "../../app/routes";
import type { AppError } from "../../ipc/bindings/AppError";
import type { TeachingRecipient } from "../../ipc/bindings/TeachingRecipient";
import type { TeachingView } from "../../ipc/bindings/TeachingView";
import type { KeyPublication } from "../../ipc/bindings/KeyPublication";
import {
  githubSignInStart,
  publishTeachingKey,
  syncTeaching,
  teachingKeyStatus,
  teachingRecipient,
} from "../../ipc/commands";
import { StatusBadge } from "../../ui/components/StatusBadge";
import { StateView } from "../../ui/components/StateView";
import { GitHubConnect } from "../github/GitHubConnect";
import { useGitHubServices } from "../github/services";
import { useReviews } from "./ApprovalsPage";
import { PublicKey } from "./PublicKey";
import { useTeachOrg } from "./useTeachOrg";
import { TeachError } from "./TeachError";
import { DRAFTS_KEY, useDrafts } from "./DraftPage";
import { DraftRow } from "./DraftsPage";
import { useAiProgress } from "./WriteWithAi";
import { Select } from "../../ui/components/Select";

/** Teach start page: the trainer's key and the courses they can open a gradebook for. */
export function TeachHome({ login, id }: { login: string; id: number }) {
  const services = useGitHubServices();
  const navigate = useNavigate();
  const org = useTeachOrg();
  const setOrg = (next: string | null) => void navigate(routes.teachHome(next), { replace: true });
  const [search, setSearch] = useState("");
  // Local and instant: the key must not wait for, or depend on, the GitHub course list.
  const key = useQuery<TeachingRecipient, AppError>({
    queryKey: ["teach-recipient", id],
    queryFn: teachingRecipient,
    retry: false,
    networkMode: "always",
  });
  const live = useQuery<TeachingView, AppError>({
    queryKey: ["teach-live", id, org],
    queryFn: () => syncTeaching(org),
    retry: false,
    networkMode: "always",
    staleTime: 5 * 60_000,
    // Coming back to the window refreshes the list once it is five minutes old (F25).
    refetchOnWindowFocus: true,
  });
  const client = useQueryClient();
  const publication = useQuery<KeyPublication, AppError>({
    queryKey: ["teach-key-published", id],
    queryFn: teachingKeyStatus,
    retry: false,
    networkMode: "always",
    staleTime: 10 * 60_000,
    refetchOnWindowFocus: false,
  });
  const publish = useMutation<KeyPublication, AppError>({
    mutationFn: publishTeachingKey,
    onSuccess: (status) => client.setQueryData(["teach-key-published", id], status),
  });
  const reviews = useReviews().data;
  const waiting = reviews?.courses.filter((c) => !c.mine).length ?? 0;
  const [shared, setShared] = useState("");
  const sharedCourse = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(shared.trim());
  const view = live.data;
  const recipient = key.data?.recipient ?? view?.recipient ?? null;
  const drafts = useDrafts();
  const ai = useAiProgress(() => void client.invalidateQueries({ queryKey: DRAFTS_KEY }));
  const manyOwners = (view?.organizations.length ?? 0) > 0 || org !== null;
  const manyCourses = (view?.courses.length ?? 0) >= 12;
  const courses = (view?.courses ?? []).filter((c) =>
    `${c.title} ${c.repository}`.toLowerCase().includes(search.trim().toLowerCase()),
  );

  return (
    <>
      {/* One title row: the page name, then what you can do here (F26). */}
      <div className="teach-title">
        <h1>Your courses</h1>
        <div className="teach-title-actions">
          {reviews?.owner && (
            <Link className="btn btn-secondary" to={routes.teachApprovals}>
              Approvals
              {waiting > 0 && (
                <>
                  {" "}
                  <span className="count-pill">{waiting} waiting</span>
                </>
              )}
            </Link>
          )}
          <Link className="btn btn-primary" to={routes.teachCreate}>
            Create a course
          </Link>
        </div>
      </div>

      {/* Courses being written come first: they are where a teacher picks up (F24). */}
      {drafts.data && drafts.data.length > 0 && (
        <section className="teach-section" aria-labelledby="teach-drafts-title">
          <div className="teach-section-head">
            <h2 id="teach-drafts-title">In progress</h2>
            {drafts.data.length > 3 && (
              <Link to={routes.teachCreate}>All {drafts.data.length} in progress</Link>
            )}
          </div>
          <ul className="draft-list" aria-label="Courses in progress">
            {drafts.data.slice(0, 3).map((draft) => (
              <li key={draft.id}>
                <DraftRow draft={draft} ai={ai} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="teach-section" aria-labelledby="teach-live-title">
        <div className="teach-section-head">
          <h2 id="teach-live-title">On GitHub</h2>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={live.isFetching}
            onClick={() => void live.refetch()}
          >
            {live.isFetching ? "Loading…" : "Refresh"}
          </button>
        </div>
        {(manyOwners || manyCourses) && (
          <div className="teach-toolbar">
            {manyOwners && (
              <div className="toolbar-field">
                <label htmlFor="teach-owner">Courses from</label>
                <Select
                  id="teach-owner"
                  value={org ?? ""}
                  onChange={(next) => setOrg(next || null)}
                  options={[
                    { value: "", label: `My courses · @${login}` },
                    ...(view?.organizations ?? (org ? [org] : [])).map((name) => ({
                      value: name,
                      label: `Organization · ${name}`,
                    })),
                  ]}
                />
              </div>
            )}
            {manyCourses && (
              <input
                type="search"
                aria-label="Find a course"
                placeholder="Find a course"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            )}
          </div>
        )}

        {live.isPending ? (
          <StateView kind="loading" title="Finding your courses on GitHub…" />
        ) : live.isError ? (
          <TeachError
            title="Your courses could not be loaded"
            error={live.error}
            retry={() => void live.refetch()}
          />
        ) : !view?.courses.length ? (
          <StateView kind="empty" title="No courses found">
            <p>
              Courses you created on GitHub, or that belong to an organization you own, appear here.
              Choose an organization above to see its courses.
            </p>
          </StateView>
        ) : (
          <Paged items={courses} perPage={12} name="Courses" reset={org ?? ""}>
            {(page) => (
              <ul className="course-grid" aria-label="Courses">
                {page.map((c) => {
                  const protectedCourse = view.encrypted[c.repository];
                  return (
                    <li key={c.repository}>
                      <Link className="course-tile" to={routes.teachCourse(c.repository, org)}>
                        <strong>{c.title}</strong>
                        <span className="muted">
                          {c.repository} · version {c.version}
                        </span>
                        <span className="course-tile-foot">
                          {protectedCourse ? (
                            protectedCourse.locked ? (
                              <StatusBadge tone="warning">Key needed</StatusBadge>
                            ) : (
                              <StatusBadge tone="success">Protected</StatusBadge>
                            )
                          ) : (
                            <StatusBadge tone="neutral">Not protected</StatusBadge>
                          )}
                          <span className="course-tile-cta">
                            Open gradebook <ArrowRightIcon />
                          </span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
                {!courses.length && <li className="muted">No course matches “{search}”.</li>}
              </ul>
            )}
          </Paged>
        )}
        {/* What the protection tags mean, said once under the list (F23, ADR-0030, ADR-0033). */}
        {view?.courses.some((c) => !view.encrypted[c.repository]) && (
          <p className="teach-protect-note muted">
            <strong>Not protected:</strong> what students send, including their names, attempts and
            code, can be read by anyone on GitHub. A <strong>protected</strong> course locks those
            so only people holding the course key can read them; a progress summary stays public.
            The course turns it on with <code>protect_submissions</code> and{" "}
            <code>trainer_recipients</code> in its <code>manifest.json</code>.
          </p>
        )}

        <details className="shared-entry">
          <summary>Open a shared course</summary>
          <form
            className="open-shared"
            onSubmit={(e) => {
              e.preventDefault();
              if (sharedCourse) void navigate(routes.teachCourse(shared.trim(), org));
            }}
          >
            <label htmlFor="open-shared">Open a course shared with you</label>
            <input
              id="open-shared"
              value={shared}
              onChange={(e) => setShared(e.target.value)}
              placeholder="owner/course"
              spellCheck={false}
              autoComplete="off"
            />
            <button className="btn btn-secondary" type="submit" disabled={!sharedCourse}>
              Open
            </button>
          </form>
        </details>
      </section>

      {view?.check_membership && (
        <section className="teach-note">
          <h2>Missing an organization?</h2>
          <p>
            Allow KGPractica to read your organization memberships with the same GitHub account.
          </p>
          <GitHubConnect
            services={{ ...services, start: () => githubSignInStart(true) }}
            onConnected={() => void live.refetch()}
          />
        </section>
      )}
      <section className="teach-section teach-access">
        <details className="access-tools">
          <summary>Course access settings</summary>
          <PublicKey
            id={id}
            recipient={recipient}
            pending={key.isPending}
            retry={() => void key.refetch()}
            publication={{
              status: publish.data ?? publication.data,
              publishing: publish.isPending,
              error: publish.error?.message ?? null,
              publish: () => publish.mutate(),
            }}
          />
        </details>
      </section>
    </>
  );
}
