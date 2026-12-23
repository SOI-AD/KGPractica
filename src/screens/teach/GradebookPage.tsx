import { useMutation, useQuery } from "@tanstack/react-query";
import { Pager, usePages } from "../../ui/components/Pager";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { routes } from "../../app/routes";
import type { AppError } from "../../ipc/bindings/AppError";
import type { Gradebook } from "../../ipc/bindings/Gradebook";
import type { SavedFile } from "../../ipc/bindings/SavedFile";
import { courseGradebook, saveGradebook } from "../../ipc/commands";
import { ProgressBar } from "../../ui/components/ProgressBar";
import { StateView } from "../../ui/components/StateView";
import { StatusBadge } from "../../ui/components/StatusBadge";
import { Tabs } from "../../ui/components/Tabs";
import { useTeachOrg } from "./useTeachOrg";
import { TeachError } from "./TeachError";
import {
  STATUS_TEXT,
  checkpointAverage,
  checkpointCompletion,
  courseStats,
  displayName,
  gradebookCsv,
  hardestActivities,
  moduleStats,
  needsAttention,
  percentDone,
  studentStatus,
  type StudentStatus,
} from "./analytics";
import { Select } from "../../ui/components/Select";
import { ArrowLeftIcon, ShareIcon } from "../../ui/icons";
import { ShareDialog } from "./ShareDialog";
import { practicePatterns, submittedConcepts } from "./learningSupport";

type Tab = "students" | "modules" | "activities";
type Filter = "all" | "attention" | "practice" | "assessment" | "finished" | "not-started";
type SortKey = "name" | "progress" | "marks" | "checkpoint" | "status";

const STATUS_ORDER: StudentStatus[] = [
  "flagged",
  "inactive",
  "old-version",
  "on-track",
  "finished",
  "not-started",
];

const ROSTER_PAGE = 25;

export function GradebookPage({ repository }: { repository: string }) {
  const org = useTeachOrg();
  const book = useQuery<Gradebook, AppError>({
    queryKey: ["gradebook", repository],
    queryFn: () => courseGradebook(repository),
    retry: false,
    networkMode: "always",
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
  return (
    <>
      <Link className="back-link" to={routes.teachHome(org)}>
        <ArrowLeftIcon /> Your courses
      </Link>
      {book.isPending ? (
        <StateView kind="loading" title="Loading every student’s work from GitHub…">
          <p>Large classes can take a minute.</p>
        </StateView>
      ) : book.isError ? (
        <TeachError
          title="The gradebook could not be loaded"
          error={book.error}
          retry={() => void book.refetch()}
        />
      ) : (
        <GradebookView
          book={book.data}
          refreshing={book.isFetching}
          refresh={() => void book.refetch()}
          now={book.dataUpdatedAt}
        />
      )}
    </>
  );
}

export function GradebookView({
  book,
  refreshing = false,
  refresh = () => undefined,
  now,
}: {
  book: Gradebook;
  refreshing?: boolean;
  refresh?: () => void;
  /** When the data was loaded; also the reference time for "days ago". */
  now: number;
}) {
  const [tab, setTab] = useState<Tab>("students");
  const [sharing, setSharing] = useState(false);
  const stats = useMemo(() => courseStats(book, now), [book, now]);
  const exportCsv = useMutation<SavedFile, AppError>({
    mutationFn: () =>
      saveGradebook(book.repository.split("/")[1] ?? "course", gradebookCsv(book, now)),
  });
  return (
    <>
      <header className="gradebook-head">
        <div>
          <h1>{book.title}</h1>
          <p className="muted">
            Updated {new Date(now).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </p>
        </div>
        <div className="gradebook-actions">
          <button className="btn btn-secondary btn-share" onClick={() => setSharing(true)}>
            <ShareIcon /> Share
          </button>
          <button className="btn btn-secondary" disabled={refreshing} onClick={refresh}>
            {refreshing ? "Refreshing…" : "Refresh"}
          </button>
          <button
            className="btn btn-primary"
            disabled={exportCsv.isPending || !book.students.length}
            onClick={() => exportCsv.mutate()}
          >
            Download CSV
          </button>
        </div>
      </header>
      {sharing && (
        <ShareDialog
          repository={book.repository}
          title={book.title}
          onClose={() => setSharing(false)}
        />
      )}
      <p role="status" className="export-status">
        {exportCsv.isSuccess
          ? `Saved ${exportCsv.data.file_name} in ${exportCsv.data.folder}.`
          : exportCsv.isError
            ? `Could not save: ${exportCsv.error.message}`
            : ""}
      </p>

      {book.protected && !book.readable && (
        <div className="teach-banner tone-warning" role="note">
          <strong>Names, scores and code are hidden.</strong> This device needs the course key.
        </div>
      )}
      {book.incomplete && (
        <div className="teach-banner tone-warning" role="note">
          Some students could not be loaded. Refresh to try again.
        </div>
      )}

      <dl className="stat-tiles">
        <div>
          <dt>Assessment average</dt>
          <dd>{stats.averageCheckpoint === null ? "—" : String(stats.averageCheckpoint) + "%"}</dd>
        </div>
        <div>
          <dt>Checkpoints passed</dt>
          <dd>
            {stats.checkpointsTotal
              ? String(stats.checkpointsPassed) + "/" + String(stats.checkpointsTotal)
              : "—"}
          </dd>
        </div>
        <div>
          <dt>Students</dt>
          <dd>{stats.students}</dd>
        </div>
        <div className={stats.attention ? "tile-alert" : undefined}>
          <dt>Need attention</dt>
          <dd>{stats.attention}</dd>
        </div>
      </dl>

      <Tabs
        label="Course analytics"
        tabs={[
          { key: "students", label: `Students (${String(book.students.length)})` },
          { key: "modules", label: "Modules" },
          { key: "activities", label: "Hardest activities" },
        ]}
        selected={tab}
        onSelect={setTab}
      >
        {tab === "students" ? (
          <StudentTable book={book} now={now} />
        ) : tab === "modules" ? (
          <ModuleTable book={book} />
        ) : (
          <ActivityTable book={book} />
        )}
      </Tabs>
    </>
  );
}

function StudentTable({ book, now }: { book: Gradebook; now: number }) {
  const navigate = useNavigate();
  const org = useTeachOrg();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<{ key: SortKey; asc: boolean }>({ key: "marks", asc: false });

  const [assessment, setAssessment] = useState("");
  const options = useMemo(() => {
    const ids = new Set(
      book.students.flatMap((s) =>
        s.data === "full"
          ? s.modules.filter((m) => m.checkpoint_percent !== null).map((m) => m.module_id)
          : [],
      ),
    );
    return book.modules.filter((m) => ids.has(m.id)).map((m) => ({ value: m.id, label: m.title }));
  }, [book]);
  const selected = options.some((o) => o.value === assessment) ? assessment : "";
  const practiceSupport = useMemo(
    () =>
      new Set(
        book.students
          .filter(
            (s) =>
              practicePatterns(s, book).needsPractice.length > 0 ||
              submittedConcepts(s, book).some((c) => c.unpassed >= 2),
          )
          .map((s) => s.fork),
      ),
    [book],
  );
  const assessmentSupport = useMemo(
    () =>
      new Set(
        book.students
          .filter(
            (s) =>
              s.data === "full" &&
              s.content_version === book.version &&
              (s.checkpoints_below_pass ?? 0) > 0,
          )
          .map((s) => s.fork),
      ),
    [book],
  );
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const withStatus = book.students.map((s) => ({
      s,
      mark: selected
        ? s.data === "full"
          ? (s.modules.find((m) => m.module_id === selected)?.checkpoint_percent ?? null)
          : null
        : checkpointAverage(s),
      status: studentStatus(s, book.version, now),
    }));
    const filtered = withStatus.filter(({ s, status }) => {
      if (q && !`${s.name ?? ""} ${s.register_number ?? ""} ${s.login}`.toLowerCase().includes(q))
        return false;
      if (filter === "attention") return needsAttention(status);
      if (filter === "practice") return practiceSupport.has(s.fork);
      if (filter === "assessment") return assessmentSupport.has(s.fork);
      if (filter === "finished") return status === "finished";
      if (filter === "not-started") return status === "not-started";
      return true;
    });
    const value = (r: (typeof withStatus)[number]): number | string => {
      switch (sort.key) {
        case "name":
          return displayName(r.s).toLowerCase();
        case "progress":
          return percentDone(r.s);
        case "checkpoint":
          return r.s.checkpoints_total && r.s.checkpoints_passed !== null
            ? r.s.checkpoints_passed / r.s.checkpoints_total
            : -1;
        case "marks":
          return r.mark ?? -1;
        case "status":
          return STATUS_ORDER.indexOf(r.status);
      }
    };
    return filtered.sort((a, b) => {
      const x = value(a);
      const y = value(b);
      if (x === -1 || y === -1) return Number(x === -1) - Number(y === -1);
      const c = x < y ? -1 : x > y ? 1 : 0;
      return sort.asc ? c : -c;
    });
  }, [book, now, search, filter, sort, selected, practiceSupport, assessmentSupport]);
  // A class can be large: 25 students a page, from the first page again after a change.
  const roster = usePages(
    rows,
    ROSTER_PAGE,
    [search, filter, sort.key, String(sort.asc), selected].join("|"),
  );

  const header = (key: SortKey, text: string) => (
    <th scope="col" aria-sort={sort.key === key ? (sort.asc ? "ascending" : "descending") : "none"}>
      <button
        className="sort-button"
        onClick={() => setSort({ key, asc: sort.key === key ? !sort.asc : key === "name" })}
      >
        {text}
        <span aria-hidden="true">{sort.key === key ? (sort.asc ? " ▲" : " ▼") : ""}</span>
      </button>
    </th>
  );

  if (!book.students.length)
    return (
      <StateView kind="empty" title="No students yet">
        <p>Students appear here after they set up the course and GitHub makes their copy of it.</p>
      </StateView>
    );

  return (
    <>
      <div className="teach-toolbar">
        <input
          type="search"
          aria-label="Find a student"
          placeholder="Name, register number or GitHub"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {options.length > 0 && (
          <div className="toolbar-field marks-field">
            <label htmlFor="gradebook-marks">Assessment</label>
            <Select
              id="gradebook-marks"
              value={selected}
              onChange={(value) => {
                setAssessment(value);
                setSort({ key: "marks", asc: false });
              }}
              options={[{ value: "", label: "Overall average" }, ...options]}
            />
          </div>
        )}
        <div className="toolbar-field">
          <label htmlFor="gradebook-filter">Show</label>
          <Select<Filter>
            id="gradebook-filter"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: "All students" },
              { value: "attention", label: "Need attention" },
              { value: "practice", label: `Practice support (${String(practiceSupport.size)})` },
              {
                value: "assessment",
                label: `Assessment support (${String(assessmentSupport.size)})`,
              },
              { value: "finished", label: "Finished" },
              { value: "not-started", label: "Not started" },
            ]}
          />
        </div>
      </div>
      <div className="table-scroll">
        <table className="gradebook roster">
          <thead>
            <tr>
              {header("name", "Student")}
              {header("marks", selected ? "Best mark" : "Assessment avg.")}
              {header("checkpoint", "Checkpoints passed")}
              {header("progress", "Progress")}
              {header("status", "Status")}
            </tr>
          </thead>
          <tbody>
            {roster.visible.map(({ s, status, mark: cp }) => {
              const open = () => void navigate(routes.teachStudent(book.repository, s.fork, org));
              return (
                <tr key={s.fork} className="clickable" onClick={open}>
                  <th scope="row">
                    <Link
                      to={routes.teachStudent(book.repository, s.fork, org)}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {displayName(s)}
                    </Link>
                    {s.register_number && <small className="muted">{s.register_number}</small>}
                    {s.teacher && <small className="teach-tag">Teacher</small>}
                    <span className="compact-status">
                      <StatusBadge tone={STATUS_TEXT[status].tone}>
                        {STATUS_TEXT[status].text}
                      </StatusBadge>
                    </span>
                  </th>
                  <td>
                    <strong>{cp === null ? "—" : String(cp) + "%"}</strong>
                  </td>
                  <td>
                    {checkpointCompletion(s)}
                    {assessmentSupport.has(s.fork) && (
                      <small className="assessment-support">
                        {s.checkpoints_below_pass} below pass mark
                      </small>
                    )}
                  </td>
                  <td>
                    {s.data === "missing" || !s.activities_total ? (
                      "—"
                    ) : (
                      <span className="class-progress">
                        <progress
                          value={percentDone(s)}
                          max={100}
                          aria-label={displayName(s) + " progress"}
                        />
                        {percentDone(s)}%
                      </span>
                    )}
                  </td>
                  <td>
                    <StatusBadge tone={STATUS_TEXT[status].tone}>
                      {STATUS_TEXT[status].text}
                    </StatusBadge>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!rows.length && <p role="status">No students match.</p>}
      </div>
      {roster.range && <p className="muted pager-range">Students {roster.range}</p>}
      <Pager page={roster.page} pages={roster.pages} onPage={roster.setPage} name="Students" />
    </>
  );
}

function ModuleTable({ book }: { book: Gradebook }) {
  const started = book.students.filter((s) => s.data !== "missing").length;
  const rows = moduleStats(book);
  if (!rows.length) return <p>No module data yet.</p>;
  return (
    <div className="table-scroll">
      <table className="gradebook">
        <thead>
          <tr>
            <th scope="col">Module</th>
            <th scope="col">Completed</th>
            <th scope="col">Started</th>
            <th scope="col">Assessment average</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m.id}>
              <th scope="row">{m.title}</th>
              <td>
                <ProgressBar
                  size="sm"
                  percent={started ? (100 * m.completed) / started : 0}
                  label={`${m.title} completed`}
                  text={`${String(m.completed)} of ${String(started)}`}
                />
              </td>
              <td>{m.reached}</td>
              <td>
                {m.averageCheckpoint === null
                  ? "—"
                  : `${String(m.averageCheckpoint)}% (${String(m.checkpointTaken)} took it)`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ActivityTable({ book }: { book: Gradebook }) {
  const rows = hardestActivities(book).slice(0, 50);
  if (!rows.length) return <p>No attempts yet.</p>;
  return (
    <div className="table-scroll">
      <table className="gradebook">
        <thead>
          <tr>
            <th scope="col">Activity</th>
            <th scope="col">Passed</th>
            <th scope="col">Average attempts</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={`${a.moduleId}/${a.activityId}`}>
              <th scope="row">
                {a.label}
                <small className="muted">{a.moduleTitle}</small>
              </th>
              <td>
                <ProgressBar
                  size="sm"
                  percent={(100 * a.passed) / a.tried}
                  label={`${a.label} pass rate`}
                  text={`${String(a.passed)} of ${String(a.tried)} who tried`}
                />
              </td>
              <td>{(a.attempts / a.tried).toFixed(1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
