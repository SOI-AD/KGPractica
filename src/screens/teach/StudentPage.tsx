import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Paged } from "../../ui/components/Pager";
import { useState } from "react";
import { Link } from "react-router";
import { routes } from "../../app/routes";
import type { AppError } from "../../ipc/bindings/AppError";
import type { Gradebook } from "../../ipc/bindings/Gradebook";
import type { StudentDetail } from "../../ipc/bindings/StudentDetail";
import { openExternalUrl, studentDetail } from "../../ipc/commands";
import { ProgressBar } from "../../ui/components/ProgressBar";
import { StateView } from "../../ui/components/StateView";
import { StatusBadge } from "../../ui/components/StatusBadge";
import { Tabs } from "../../ui/components/Tabs";
import { useTeachOrg } from "./useTeachOrg";
import { TeachError } from "./TeachError";
import { practicePatterns, submittedConcepts } from "./learningSupport";
import {
  ACTION_TEXT,
  STATUS_TEXT,
  checkpointAverage,
  checkpointCompletion,
  checkpointSessions,
  displayName,
  duration,
  percentDone,
  relativeDay,
  studentStatus,
} from "./analytics";
import { ArrowLeftIcon, CheckIcon, CircleIcon, DotsIcon } from "../../ui/icons";

function attemptMark(score: number, max: number): string {
  return max === 10_000 ? String(score / 100) + "%" : String(score) + "/" + String(max);
}

type Tab = "results" | "practice" | "log";

export function StudentPage({ repository, fork }: { repository: string; fork: string }) {
  const org = useTeachOrg();
  const detail = useQuery<StudentDetail, AppError>({
    queryKey: ["student", repository, fork],
    queryFn: () => studentDetail(repository, fork),
    retry: false,
    networkMode: "always",
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
  // The gradebook is usually cached from the previous page: use it for titles.
  const book = useQueryClient().getQueryData<Gradebook>(["gradebook", repository]);
  return (
    <>
      <Link className="back-link" to={routes.teachCourse(repository, org)}>
        <ArrowLeftIcon /> {book?.title ?? "Gradebook"}
      </Link>
      {detail.isPending ? (
        <StateView kind="loading" title="Loading this student’s work…" />
      ) : detail.isError ? (
        <TeachError
          title="This student’s work could not be loaded"
          error={detail.error}
          retry={() => void detail.refetch()}
        />
      ) : (
        <StudentView key={fork} detail={detail.data} book={book} now={detail.dataUpdatedAt} />
      )}
    </>
  );
}

export function StudentView({
  detail,
  book,
  now,
  open = openExternalUrl,
}: {
  detail: StudentDetail;
  book?: Gradebook | undefined;
  /** When the data was loaded; the reference time for "days ago". */
  now: number;
  open?: (url: string) => Promise<void>;
}) {
  const [tab, setTab] = useState<Tab>("results");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [review, setReview] = useState(false);
  const s = detail.row;
  const status = studentStatus(s, book?.version ?? "", now);
  const cp = checkpointAverage(s);
  const titles = new Map(book?.modules.map((m) => [m.id, m.title]) ?? []);
  const activityLabels = new Map(
    book?.modules.flatMap((m) => m.activities.map((a) => [`${m.id}/${a.id}`, a.label])) ?? [],
  );
  const moduleTitle = (id: string | null) => (id ? (titles.get(id) ?? id) : "—");
  const sessions = checkpointSessions(detail.events);
  const interruptions = sessions.reduce((n, x) => n + x.awayCount + x.blocked, 0);

  return (
    <>
      <header className="gradebook-head">
        <div>
          <h1>{displayName(s)}</h1>
          <p className="muted">
            {[
              s.teacher && "Teacher",
              s.register_number && (s.teacher ? "Employee ID " : "") + s.register_number,
              s.name && "@" + s.login,
              s.last_sent && "Last submission · " + relativeDay(s.last_sent, now),
            ]
              .filter(Boolean)
              .join("  ·  ")}
          </p>
        </div>
        <StatusBadge tone={STATUS_TEXT[status].tone}>{STATUS_TEXT[status].text}</StatusBadge>
      </header>
      {s.data === "missing" ? (
        <StateView kind="empty" title="No work submitted yet" />
      ) : (
        <>
          {s.data === "locked" && (
            <p role="note" className="teach-banner tone-warning">
              This device has no key for this course. Only public progress is available.
            </p>
          )}
          <dl className="stat-tiles">
            <div>
              <dt>Assessment average</dt>
              <dd>{cp === null ? "—" : String(cp) + "%"}</dd>
            </div>
            <div>
              <dt>Checkpoints passed</dt>
              <dd>{checkpointCompletion(s)}</dd>
            </div>
            <div>
              <dt>Practice progress</dt>
              <dd>{s.activities_total ? String(percentDone(s)) + "%" : "—"}</dd>
            </div>
          </dl>
          <Tabs
            label="Student details"
            tabs={[
              { key: "results", label: "Results" },
              { key: "practice", label: "Practice" },
              {
                key: "log",
                label:
                  detail.events_readable && interruptions
                    ? "Checkpoint log (" + String(interruptions) + ")"
                    : "Checkpoint log",
              },
            ]}
            selected={tab}
            onSelect={setTab}
          >
            {tab === "results" &&
              (s.data === "locked" ? (
                <p>Hidden without the course key.</p>
              ) : (
                <Results detail={detail} moduleTitle={moduleTitle} book={book} />
              ))}
            {tab === "practice" && (
              <>
                <ol className="module-timeline">
                  {s.modules.map((m) => (
                    <li key={m.module_id}>
                      <details>
                        <summary>
                          <span className="module-line">
                            <strong>{moduleTitle(m.module_id)}</strong>
                            <span className="muted">
                              {m.passed}/{m.total} activities
                            </span>
                          </span>
                        </summary>
                        {m.activities.length > 0 && (
                          <ul className="activity-list">
                            {m.activities.map((a) => (
                              <li key={a.activity_id}>
                                <span aria-hidden="true">
                                  {a.passed ? (
                                    <CheckIcon />
                                  ) : a.attempts ? (
                                    <DotsIcon />
                                  ) : (
                                    <CircleIcon />
                                  )}
                                </span>
                                <span>
                                  {activityLabels.get(`${m.module_id}/${a.activity_id}`) ??
                                    a.activity_id}
                                </span>
                                <span className="muted">
                                  {a.passed
                                    ? "Passed"
                                    : a.attempts
                                      ? "Not passed yet"
                                      : "Not tried"}{" "}
                                  · {a.attempts} {a.attempts === 1 ? "attempt" : "attempts"}
                                  {a.best_percent !== null && ` · best ${String(a.best_percent)}%`}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </details>
                    </li>
                  ))}
                  {!s.modules.length && <li className="muted">No progress sent yet.</li>}
                </ol>
              </>
            )}
            {tab === "log" && <CheckpointLog detail={detail} moduleTitle={moduleTitle} />}
          </Tabs>
          {s.data === "full" && (
            <section className="record-review">
              <button
                type="button"
                aria-expanded={review}
                onClick={() => {
                  setHistoryOpen(false);
                  setReview(!review);
                }}
              >
                <span aria-hidden="true">{review ? "▾" : "▸"}</span> Review submitted work
              </button>
              {review && (
                <>
                  {detail.files.length > 0 && (
                    <details>
                      <summary>Code files ({detail.files.length})</summary>
                      <CodeFiles detail={detail} />
                    </details>
                  )}
                  {detail.attempts.length > 0 && (
                    <details onToggle={(e) => setHistoryOpen(e.currentTarget.open)}>
                      <summary>Attempt history ({detail.attempts.length})</summary>
                      {historyOpen && (
                        <Paged
                          items={detail.attempts.slice(0, 500)}
                          perPage={25}
                          name="Attempt history"
                        >
                          {(page) => (
                            <div className="table-scroll">
                              <table className="gradebook">
                                <thead>
                                  <tr>
                                    <th scope="col">When</th>
                                    <th scope="col">Task</th>
                                    <th scope="col">Result</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {page.map((a, i) => (
                                    <tr key={`${a.at}-${String(i)}`}>
                                      <td>{new Date(a.at).toLocaleString()}</td>
                                      <td>
                                        {a.activity_id
                                          ? (activityLabels.get(
                                              `${a.module_id ?? ""}/${a.activity_id}`,
                                            ) ?? a.activity_id)
                                          : a.kind.replace(/_/g, " ")}
                                        <small className="muted">{moduleTitle(a.module_id)}</small>
                                      </td>
                                      <td>
                                        {a.passed === null ? (
                                          a.score !== null && a.max_score ? (
                                            attemptMark(a.score, a.max_score)
                                          ) : (
                                            "—"
                                          )
                                        ) : (
                                          <StatusBadge tone={a.passed ? "success" : "danger"}>
                                            {a.passed
                                              ? "Passed"
                                              : a.score !== null && a.max_score
                                                ? `Failed ${attemptMark(a.score, a.max_score)}`
                                                : "Failed"}
                                          </StatusBadge>
                                        )}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                              {detail.attempts.length > 500 && (
                                <p className="muted">
                                  Showing the latest 500 of {detail.attempts.length}.
                                </p>
                              )}
                            </div>
                          )}
                        </Paged>
                      )}
                    </details>
                  )}
                  <button className="btn btn-secondary" onClick={() => void open(detail.fork_url)}>
                    Open their copy on GitHub
                  </button>
                </>
              )}
            </section>
          )}
        </>
      )}
    </>
  );
}

function Results({
  detail,
  moduleTitle,
  book,
}: {
  detail: StudentDetail;
  moduleTitle: (id: string) => string;
  book?: Gradebook | undefined;
}) {
  const { row, checkpoints, skills } = detail;
  const remaining = checkpoints.filter((c) => !c.passed && c.best_percent !== null);
  const pending = checkpoints.filter((c) => c.best_percent === null);
  const passed = checkpoints.filter((c) => c.passed && c.best_percent !== null);
  const practising = (state: string) => state === "practising" || state === "learning";
  const groups = [
    { label: "Needs practice", items: skills.filter((k) => practising(k.state)) },
    { label: "Demonstrated", items: skills.filter((k) => k.state === "can_do") },
    {
      label: "Not started",
      items: skills.filter((k) => !practising(k.state) && k.state !== "can_do"),
    },
  ];
  return (
    <div className="student-results">
      <h2>Assessment results</h2>
      {checkpoints.length ? (
        <ul className="mark-list">
          {[...remaining, ...pending, ...passed].map((c) => (
            <li key={c.module_id}>
              <div>
                <strong>{c.title}</strong>
                <small className="muted">Pass mark {c.needed_percent}%</small>
              </div>
              <strong className="mark-value">
                {c.best_percent === null ? "—" : String(c.best_percent) + "%"}
              </strong>
              <StatusBadge
                tone={c.best_percent === null ? "neutral" : c.passed ? "success" : "warning"}
              >
                {c.best_percent === null ? "Not taken" : c.passed ? "Passed" : "Below pass mark"}
              </StatusBadge>
            </li>
          ))}
        </ul>
      ) : row.modules.some((m) => m.checkpoint_percent !== null) ? (
        <ul className="mark-list">
          {row.modules
            .filter((m) => m.checkpoint_percent !== null)
            .map((m) => (
              <li key={m.module_id}>
                <strong>{moduleTitle(m.module_id)}</strong>
                <strong className="mark-value">{m.checkpoint_percent}%</strong>
              </li>
            ))}
        </ul>
      ) : (
        <p className="muted">No assessment results yet.</p>
      )}
      <TeachingFocus detail={detail} book={book} moduleTitle={moduleTitle} />
      {row.project && (
        <section className="project-result">
          <h3>Project · {row.project.title}</h3>
          <ProgressBar
            label="Project progress"
            percent={
              row.project.steps_total
                ? (100 * row.project.steps_passed) / row.project.steps_total
                : 0
            }
            text={
              String(row.project.steps_passed) +
              " of " +
              String(row.project.steps_total) +
              " steps" +
              (row.project.finished ? " · Finished" : "")
            }
          />
        </section>
      )}
      {skills.length > 0 && (
        <details className="skill-review">
          <summary>
            Skills · {groups[1]?.items.length} of {skills.length} demonstrated
          </summary>
          {groups.map(
            (g) =>
              g.items.length > 0 && (
                <section key={g.label}>
                  <h3>{g.label}</h3>
                  <ul>
                    {g.items.map((k, i) => (
                      <li key={i}>{k.title}</li>
                    ))}
                  </ul>
                </section>
              ),
          )}
        </details>
      )}
    </div>
  );
}

function TeachingFocus({
  detail,
  book,
  moduleTitle,
}: {
  detail: StudentDetail;
  book?: Gradebook | undefined;
  moduleTitle: (id: string) => string;
}) {
  const { needsPractice, persisted } = practicePatterns(detail.row, book);
  const concepts = submittedConcepts(detail.row, book);
  const weak = concepts.filter((c) => c.unpassed >= 2).slice(0, 3);
  const strong = concepts.filter((c) => c.passed >= 2 && c.unpassed === 0).slice(0, 3);
  const label = (moduleId: string, activityId: string) =>
    book?.modules.find((m) => m.id === moduleId)?.activities.find((a) => a.id === activityId)
      ?.label ?? activityId;
  if (!needsPractice.length && !persisted.length && !weak.length && !strong.length) return null;
  return (
    <section className="teaching-focus" aria-labelledby="teaching-focus-title">
      <h2 id="teaching-focus-title">Practice observations</h2>
      {(weak.length > 0 || strong.length > 0) && (
        <div className="focus-observation concept-observations">
          {weak.length > 0 && (
            <div>
              <strong>Concepts needing practice</strong>
              <ul>
                {weak.map((c) => (
                  <li key={c.id}>
                    <span>{c.title}</span>
                    <small>
                      {c.unpassed} unpassed of {c.passed + c.unpassed} attempted
                    </small>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {strong.length > 0 && (
            <div>
              <strong>Concepts with passing evidence</strong>
              <ul>
                {strong.map((c) => (
                  <li key={c.id}>
                    <span>{c.title}</span>
                    <small>{c.passed} distinct tasks passed</small>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      {needsPractice.length > 0 && (
        <div className="focus-observation">
          <div>
            <strong>
              {needsPractice.length} {needsPractice.length === 1 ? "task needs" : "tasks need"}{" "}
              support
            </strong>
            <p className="muted">Attempted more than once, with no recorded pass.</p>
          </div>
          <ul>
            {needsPractice.slice(0, 3).map((p) => (
              <li key={p.moduleId + "/" + p.activityId}>
                <div>
                  {label(p.moduleId, p.activityId)}
                  <small className="muted">{moduleTitle(p.moduleId)}</small>
                </div>
                <strong>{p.attempts} tries</strong>
              </li>
            ))}
          </ul>
        </div>
      )}
      {persisted.length > 0 && (
        <div className="focus-observation">
          <div>
            <strong>
              {persisted.length} {persisted.length === 1 ? "task passed" : "tasks passed"} after
              multiple tries
            </strong>
          </div>
          <ul>
            {persisted.slice(0, 3).map((p) => (
              <li key={p.moduleId + "/" + p.activityId}>
                <div>
                  {label(p.moduleId, p.activityId)}
                  <small className="muted">{moduleTitle(p.moduleId)}</small>
                </div>
                <strong>{p.attempts} tries</strong>
              </li>
            ))}
          </ul>
        </div>
      )}
      <small className="muted">Based on the latest submitted work.</small>
    </section>
  );
}

function CheckpointLog({
  detail,
  moduleTitle,
}: {
  detail: StudentDetail;
  moduleTitle: (id: string | null) => string;
}) {
  const sessions = checkpointSessions(detail.events);
  return (
    <>
      {!detail.recording ? (
        <div className="teach-banner tone-warning" role="note">
          <strong>Interruptions are not recorded for this course.</strong>
        </div>
      ) : !detail.events_readable ? (
        <div className="teach-banner tone-warning" role="note">
          This student has {detail.sealed_records} checkpoint log{" "}
          {detail.sealed_records === 1 ? "record" : "records"}. This device needs the course key.
        </div>
      ) : (
        !detail.events_intact && (
          <div className="teach-banner tone-warning" role="note">
            <strong>Some log records are missing or out of order.</strong> Records may have been
            deleted or changed in the student’s copy on GitHub. Talk to the student before drawing
            conclusions.
          </div>
        )
      )}
      {detail.events_truncated && (
        <p className="muted">Showing the first {detail.events.length} records.</p>
      )}

      {detail.flags.length > 0 && (
        <section>
          <h2>Integrity flags</h2>
          <ul className="flag-list">
            {detail.flags.map((f) => (
              <li key={`${f.kind}-${f.detected_at}`}>
                <StatusBadge tone="danger">{f.kind.replace(/_/g, " ")}</StatusBadge>
                <span>
                  {new Date(f.detected_at).toLocaleString()}
                  {f.voided_assessments > 0 &&
                    ` · ${String(f.voided_assessments)} checkpoint ${f.voided_assessments === 1 ? "attempt" : "attempts"} voided`}
                  {f.frozen_xp && " · XP frozen"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {detail.events_readable && (
        <>
          <h2>Per checkpoint attempt</h2>
          {sessions.length ? (
            <div className="table-scroll">
              <table className="gradebook">
                <thead>
                  <tr>
                    <th scope="col">Checkpoint</th>
                    <th scope="col">Started</th>
                    <th scope="col">Left the window</th>
                    <th scope="col">Time away</th>
                    <th scope="col">Blocked actions</th>
                    <th scope="col">Full screen</th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.map((x) => (
                    <tr key={x.key}>
                      <th scope="row">{moduleTitle(x.moduleId)}</th>
                      <td>{x.started ? new Date(x.started).toLocaleString() : "—"}</td>
                      <td>
                        {x.awayCount ? (
                          <StatusBadge tone="warning">{`${String(x.awayCount)} ${x.awayCount === 1 ? "time" : "times"}`}</StatusBadge>
                        ) : (
                          "Never"
                        )}
                      </td>
                      <td>{x.awayCount ? duration(x.awaySeconds) : "—"}</td>
                      <td>{x.blocked || "None"}</td>
                      <td>{x.lockUnavailable ? "Not available" : "Yes"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">No checkpoint attempts recorded yet.</p>
          )}

          {detail.events.length > 0 && (
            <>
              <h2>Timeline</h2>
              <Paged items={detail.events} perPage={25} name="Timeline">
                {(page) => (
                  <ol className="event-timeline">
                    {page.map((e) => (
                      <li
                        key={e.seq}
                        className={
                          e.action === "away" || e.kind !== "checkpoint_focus"
                            ? "is-notable"
                            : undefined
                        }
                      >
                        <time dateTime={e.at}>{new Date(e.at).toLocaleString()}</time>
                        <span>
                          {e.kind === "checkpoint_focus"
                            ? (ACTION_TEXT[e.action ?? ""] ?? e.action ?? "Checkpoint event")
                            : e.kind.replace(/_/g, " ")}
                          {e.module_id && (
                            <span className="muted"> · {moduleTitle(e.module_id)}</span>
                          )}
                          {e.detail && <small className="muted">{e.detail}</small>}
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
              </Paged>
            </>
          )}
        </>
      )}
    </>
  );
}

function CodeFiles({ detail }: { detail: StudentDetail }) {
  const [selected, setSelected] = useState(detail.files[0]?.path ?? "");
  const file = detail.files.find((f) => f.path === selected);
  if (!detail.files.length)
    return (
      <p className="muted">
        {detail.row.data === "locked" ? "Hidden without the course key." : "No code sent yet."}
      </p>
    );
  return (
    <div className="code-browser">
      <ul aria-label="Files">
        {detail.files.map((f) => (
          <li key={f.path}>
            <button
              className={f.path === selected ? "file-button selected" : "file-button"}
              aria-current={f.path === selected ? "true" : undefined}
              onClick={() => setSelected(f.path)}
            >
              {f.path}
            </button>
          </li>
        ))}
      </ul>
      <div>
        {file?.text !== null && file?.text !== undefined ? (
          <pre className="code-view" aria-label={file.path}>
            {file.text}
          </pre>
        ) : (
          <p className="muted">This file cannot be shown (binary, or no key for it).</p>
        )}
      </div>
    </div>
  );
}
