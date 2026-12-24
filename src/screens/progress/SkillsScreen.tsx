import { PracticeInsights } from "./PracticeInsights";
import { Pager } from "../../ui/components/Pager";
import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { describeError } from "../../app/errors";
import { routes } from "../../app/routes";
import type { AppError } from "../../ipc/bindings/AppError";
import type { CourseOutcome } from "../../ipc/bindings/CourseOutcome";
import type { SkillProgress } from "../../ipc/bindings/SkillProgress";
import type { SkillState } from "../../ipc/bindings/SkillState";
import { getCourseOutcome } from "../../ipc/commands";
import { Button } from "../../ui/components/Button";
import { ArrowRightIcon, CheckIcon, ChevronDownIcon } from "../../ui/icons";
import { StatusBadge, type Tone } from "../../ui/components/StatusBadge";
import { StateView } from "../../ui/components/StateView";
import { Select } from "../../ui/components/Select";

/** Under ["course-progress"], so finishing an activity or checkpoint refreshes it too. */
export function useCourseOutcome(contentId: string) {
  return useQuery<CourseOutcome, AppError>({
    queryKey: ["course-progress", contentId, "outcome"],
    queryFn: () => getCourseOutcome(contentId),
  });
}

const STATE: Record<SkillState, { label: string; tone: Tone }> = {
  can_do: { label: "Can do", tone: "success" },
  practising: { label: "Practising", tone: "info" },
  not_started: { label: "Not started", tone: "neutral" },
};

/**
 * My skills (ADR-0020): the course outcome, each skill with where it is taught and whether the
 * learner can do it yet, the checkpoints, and a summary to submit once the course is complete.
 * "Can do" comes only from passed checkpoints, worked out by the app.
 */
export function SkillsScreen({ contentId }: { contentId: string }) {
  const outcome = useCourseOutcome(contentId);
  if (outcome.isPending) return <StateView kind="loading" title="Loading your skills…" />;
  if (outcome.isError) {
    return (
      <StateView
        kind="error"
        title="Your skills could not be loaded"
        actions={<Button onClick={() => void outcome.refetch()}>Try again</Button>}
      >
        <p>{describeError(outcome.error)}</p>
      </StateView>
    );
  }
  const o = outcome.data;
  if (o.skills.length === 0) {
    return (
      <>
        <h1>My skills</h1>
        <StateView kind="empty" title="This course hasn't listed its skills yet">
          <p>
            Your progress is still saved. See <Link to={routes.course}>the course</Link> for what
            each module teaches.
          </p>
        </StateView>
        <PracticeInsights contentId={contentId} />
        {o.checkpoints.length > 0 && (
          <div className="skills-columns">
            <Checkpoints items={o.checkpoints} />
          </div>
        )}
      </>
    );
  }
  return <SkillsDashboard key={contentId} o={o} />;
}

function SkillsDashboard({ o }: { o: CourseOutcome }) {
  const total = o.skills.length;
  const percent = total ? Math.floor((100 * o.skills_can_do) / total) : 0;
  const focus = useMemo(
    () =>
      o.skills.find((s) => s.state === "practising" && s.modules.some((m) => !m.done)) ??
      o.skills.find((s) => s.state === "not_started" && s.modules.length),
    [o.skills],
  );
  const lesson = focus?.modules.find((m) => !m.done) ?? focus?.modules[0];
  return (
    <div className="skills-page">
      <header className="skills-heading">
        <h1>My skills</h1>
        <Link to={routes.course}>
          {o.title} <ArrowRightIcon />
        </Link>
      </header>
      {total > 0 && (
        <section className="skill-overview" aria-label="Course skills">
          <div
            className="skill-gauge"
            role="progressbar"
            aria-label="Skills you can do"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            {/* The count, not a percentage: the cells and the heading already measure (F42). */}
            <strong>
              {o.skills_can_do}/{total}
            </strong>
            {/* One cell per skill, printed solid once you can do it (ADR-0047). */}
            <span className="skill-cells" aria-hidden="true">
              {Array.from({ length: total }, (_, i) => (
                <i key={i} className={i < o.skills_can_do ? "is-done" : undefined} />
              ))}
            </span>
          </div>
          <div className="skill-goal">
            <h2>
              {o.skills_can_do} of {total} {total === 1 ? "skill" : "skills"} you can do
            </h2>
            {o.outcome && <p>{o.outcome}</p>}
          </div>
          {focus && lesson && !o.course_complete && (
            <div className="skill-focus">
              <span>{focus.state === "practising" ? "Keep practising" : "Explore a lesson"}</span>
              <strong>{focus.title}</strong>
              <Link to={routes.lesson(lesson.module_id)}>
                {lesson.title} <ArrowRightIcon />
              </Link>
            </div>
          )}
        </section>
      )}
      <PracticeInsights contentId={o.content_id} />
      {o.course_complete && (
        <section className="card complete-card" aria-labelledby="complete-title">
          <h2 id="complete-title">You finished {o.title}</h2>
          <ul className="summary-facts">
            <li>
              <strong>
                {o.skills_can_do} of {total}
              </strong>{" "}
              skills you can do
            </li>
            <li>
              <strong>
                {o.checkpoints.filter((c) => c.passed).length} of {o.checkpoints.length}
              </strong>{" "}
              checkpoints passed
            </li>
            <li>
              <strong>
                {o.modules_complete} of {o.modules_total}
              </strong>{" "}
              modules complete
            </li>
            {o.project && (
              <li>
                <strong>{o.project.title}</strong> project finished
              </li>
            )}
          </ul>
        </section>
      )}

      <div className="skills-columns">
        {total > 0 && <SkillList skills={o.skills} />}
        {o.checkpoints.length > 0 && <Checkpoints items={o.checkpoints} />}
      </div>
    </div>
  );
}
type Filter = "all" | SkillProgress["state"];

const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "can_do", label: "Can do" },
  { key: "practising", label: "Practising" },
  { key: "not_started", label: "Not started" },
];

const perPage = 10;
function SkillList({ skills }: { skills: SkillProgress[] }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [moduleId, setModuleId] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const start = useRef<HTMLHeadingElement>(null);
  const { modules, rows } = useMemo(() => {
    const modules = new Map<string, string>();
    const groups = new Map<string, { title: string; skills: SkillProgress[]; passed: number }>();
    for (const skill of skills) {
      for (const m of skill.modules) modules.set(m.module_id, m.title);
      const first = skill.modules[0],
        key = first?.module_id ?? "";
      const group = groups.get(key) ?? {
        title: first?.title ?? "Other skills",
        skills: [],
        passed: 0,
      };
      group.skills.push(skill);
      if (skill.state === "can_do") group.passed++;
      groups.set(key, group);
    }
    const rows = Array.from(groups, ([key, group]) =>
      group.skills.map((skill) => ({
        key,
        group,
        skill,
        text: [skill.title, ...skill.modules.map((m) => m.title)].join(" ").toLowerCase(),
      })),
    ).flat();
    return { modules, rows };
  }, [skills]);
  const term = query.trim().toLowerCase();
  /** With only a few skills, search and filters are more to read than the list (critique F19). */
  const few = rows.length < 12;
  /** One group needs no group header ("Other skills" on its own says nothing). */
  const lone = new Set(rows.map((r) => r.key)).size === 1;
  const { matches, counts } = useMemo(() => {
    const counts = { all: 0, can_do: 0, practising: 0, not_started: 0 };
    const matches = rows.filter(({ skill, text }) => {
      if (moduleId && !skill.modules.some((m) => m.module_id === moduleId)) return false;
      if (term && !text.includes(term)) return false;
      counts.all++;
      counts[skill.state]++;
      return filter === "all" || skill.state === filter;
    });
    return { matches, counts };
  }, [rows, filter, moduleId, term]);
  const pages = Math.ceil(matches.length / perPage);
  const current = Math.min(page, Math.max(0, pages - 1));
  const visible = new Map<
    string,
    { title: string; passed: number; total: number; items: SkillProgress[] }
  >();
  for (const { key, group, skill } of matches.slice(current * perPage, (current + 1) * perPage)) {
    const entry = visible.get(key) ?? {
      title: group.title,
      passed: group.passed,
      total: group.skills.length,
      items: [],
    };
    entry.items.push(skill);
    visible.set(key, entry);
  }
  function clear() {
    setQuery("");
    setModuleId("");
    setFilter("all");
    setPage(0);
  }
  return (
    <section className="skill-directory" aria-labelledby="skills-title">
      <header>
        <h2 id="skills-title" tabIndex={-1} ref={start}>
          Skills
        </h2>
        {(filter !== "all" || query || moduleId) && (
          <button type="button" className="link-button" onClick={clear}>
            Clear filters
          </button>
        )}
      </header>
      {!few && (
        <div className="skill-search">
          <input
            type="search"
            aria-label="Search skills"
            placeholder="Search skills or modules"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
          />
          {modules.size > 1 && (
            <Select
              label="Filter by module"
              value={moduleId}
              onChange={(next) => {
                setModuleId(next);
                setPage(0);
              }}
              options={[
                { value: "", label: "All modules" },
                ...Array.from(modules, ([id, title]) => ({ value: id, label: title })),
              ]}
            />
          )}
        </div>
      )}
      {!few && (
        <div className="skill-filter" role="group" aria-label="Show skills">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              className="chip-button"
              aria-pressed={filter === f.key}
              onClick={() => {
                setFilter(f.key);
                setPage(0);
              }}
            >
              {f.label} <span>{counts[f.key]}</span>
            </button>
          ))}
        </div>
      )}
      <p className="muted skills-explain">
        Pass each checkpoint that covers a skill to earn <strong>Can do</strong>.
      </p>
      <div key={JSON.stringify([filter, moduleId, term, current])}>
        {Array.from(visible, ([key, g]) =>
          lone ? (
            <SkillRows key={key} items={g.items} />
          ) : (
            <details open key={key} className="skill-group">
              <summary>
                <ChevronDownIcon />
                <span className="skill-group-title">{g.title}</span>
                <span className="muted">
                  {g.passed} of {g.total} can do
                </span>
              </summary>
              <SkillRows items={g.items} />
            </details>
          ),
        )}
      </div>
      {!matches.length && <p role="status">No skills match these filters.</p>}
      <Pager
        page={current}
        pages={pages}
        name="Skill"
        onPage={(n) => {
          setPage(n);
          start.current?.focus();
          start.current?.scrollIntoView?.({ block: "start" });
        }}
      />
    </section>
  );
}

function Checkpoints({ items }: { items: CourseOutcome["checkpoints"] }) {
  const [page, setPage] = useState(0);
  const [pending, setPending] = useState(false);
  const [query, setQuery] = useState("");
  const start = useRef<HTMLHeadingElement>(null);
  const term = query.trim().toLowerCase();
  const matches = items.filter(
    (c) => (!pending || !c.passed) && c.title.toLowerCase().includes(term),
  );
  const size = 6;
  const pages = Math.ceil(matches.length / size);
  const current = Math.min(page, Math.max(0, pages - 1));
  const visible = matches.slice(current * size, (current + 1) * size);
  return (
    <section className="checkpoint-panel" aria-labelledby="checkpoints-title">
      <header>
        <h2 ref={start} tabIndex={-1} id="checkpoints-title">
          Checkpoints
        </h2>
        <span className="muted">
          {items.filter((c) => c.passed).length} / {items.length} passed
        </span>
      </header>
      {items.length > size && (
        <div className="checkpoint-search">
          <input
            type="search"
            aria-label="Search checkpoints"
            placeholder="Find a checkpoint"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
          />
          <label>
            <input
              type="checkbox"
              checked={pending}
              onChange={(e) => {
                setPending(e.target.checked);
                setPage(0);
              }}
            />{" "}
            Still to pass
          </label>
        </div>
      )}
      {matches.length > 0 ? (
        <div className="table-wrap">
          <table className="checkpoint-table" aria-label="Checkpoint results">
            <thead>
              <tr>
                <th scope="col">Module</th>
                <th scope="col">Best</th>
                <th scope="col">Needed</th>
                <th scope="col">Result</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((c) => (
                <tr key={c.module_id}>
                  <th scope="row">
                    <Link to={routes.quiz(c.module_id)}>{c.title}</Link>
                  </th>
                  <td>{c.best_percent === null ? "Not taken" : `${c.best_percent}%`}</td>
                  <td>{c.needed_percent}%</td>
                  <td>
                    {c.passed ? (
                      <StatusBadge tone="success">Passed</StatusBadge>
                    ) : (
                      <StatusBadge tone="neutral">Not yet</StatusBadge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p role="status">
          {pending && !term ? "All checkpoints passed." : "No matching checkpoints."}
        </p>
      )}
      <Pager
        page={current}
        pages={pages}
        name="Checkpoint"
        onPage={(n) => {
          setPage(n);
          start.current?.focus();
          start.current?.scrollIntoView?.({ block: "start" });
        }}
      />
    </section>
  );
}

/** The skills of one group, as ruled rows. */
function SkillRows({ items }: { items: SkillProgress[] }) {
  return (
    <ul className="skill-list">
      {items.map((s) => (
        <li key={s.id} className="skill">
          <div className="skill-head">
            <p className="skill-title">
              {s.modules[0] ? (
                <Link to={routes.lesson(s.modules[0].module_id)}>{s.title}</Link>
              ) : (
                s.title
              )}
            </p>
            <StatusBadge tone={STATE[s.state].tone}>{STATE[s.state].label}</StatusBadge>
          </div>
          {s.modules.length > 0 && (
            // Every module that teaches the skill, so it is clear where it comes from (F48).
            <p className="skill-modules">
              Taught in{" "}
              {s.modules.map((m, i) => (
                <span key={m.module_id}>
                  {i > 0 && ", "}
                  <Link to={routes.lesson(m.module_id)}>{m.title}</Link>
                  {m.done && (
                    <>
                      {" "}
                      <span className="skill-module-done">
                        <CheckIcon />
                      </span>
                      <span className="visually-hidden">(done)</span>
                    </>
                  )}
                </span>
              ))}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}
