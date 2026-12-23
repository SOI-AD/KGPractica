// Pure gradebook analytics: statuses, course statistics and CSV export (ADR-0033).
// Everything here works on data already loaded; nothing is stored.
import type { Gradebook } from "../../ipc/bindings/Gradebook";
import type { IntegrityEvent } from "../../ipc/bindings/IntegrityEvent";
import type { StudentRow } from "../../ipc/bindings/StudentRow";
import { practicePatterns } from "./learningSupport";
import type { Tone } from "../../ui/components/StatusBadge";

/** Days without a submission after which an unfinished student needs attention. */
export const INACTIVE_DAYS = 7;
const DAY = 86_400_000;

export type StudentStatus =
  "finished" | "on-track" | "inactive" | "flagged" | "not-started" | "old-version";

export const STATUS_TEXT: Record<StudentStatus, { text: string; tone: Tone }> = {
  finished: { text: "Finished", tone: "success" },
  "on-track": { text: "In progress", tone: "info" },
  inactive: { text: "Inactive", tone: "warning" },
  flagged: { text: "Integrity flag", tone: "danger" },
  "not-started": { text: "Not started", tone: "neutral" },
  "old-version": { text: "Old course version", tone: "warning" },
};

export function percentDone(s: StudentRow): number {
  return s.activities_total ? Math.round((100 * s.activities_passed) / s.activities_total) : 0;
}

export function daysSince(iso: string | null, now: number): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : Math.max(0, Math.floor((now - t) / DAY));
}

/** One status per student, most urgent first. */
export function studentStatus(s: StudentRow, version: string, now: number): StudentStatus {
  if (s.data === "missing" || s.activities_total === 0) return "not-started";
  if (s.integrity_flags > 0) return "flagged";
  const finished =
    s.course_complete ?? (s.activities_total > 0 && s.activities_passed === s.activities_total);
  if (finished) return "finished";
  if (version && s.content_version && s.content_version !== version) return "old-version";
  const idle = daysSince(s.last_sent, now);
  if (idle !== null && idle >= INACTIVE_DAYS) return "inactive";
  return "on-track";
}

export function needsAttention(status: StudentStatus): boolean {
  return status === "inactive" || status === "flagged" || status === "old-version";
}

/** Average best checkpoint score across the modules where the student took one. */
export function checkpointAverage(s: StudentRow): number | null {
  if (s.data !== "full") return null;
  const scores = s.modules.flatMap((m) =>
    m.checkpoint_percent === null ? [] : [m.checkpoint_percent],
  );
  return scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
}

export function checkpointCompletion(s: StudentRow): string {
  return s.data === "full" && s.checkpoints_total && s.checkpoints_passed !== null
    ? String(s.checkpoints_passed) + "/" + String(s.checkpoints_total)
    : "—";
}

export function relativeDay(iso: string | null, now: number): string {
  const d = daysSince(iso, now);
  if (d === null) return "Never";
  if (d === 0) return "Today";
  if (d === 1) return "Yesterday";
  if (d < 30) return `${String(d)} days ago`;
  return new Date(iso ?? "").toLocaleDateString();
}

export function displayName(s: StudentRow): string {
  return s.name ?? `@${s.login}`;
}

export interface CourseStats {
  students: number;
  started: number;
  finished: number;
  attention: number;
  checkpointsPassed: number;
  checkpointsTotal: number;
  averageCheckpoint: number | null;
}

export function courseStats(book: Gradebook, now: number): CourseStats {
  const started = book.students.filter((s) => s.data !== "missing" && s.activities_total > 0);
  const statuses = book.students.map((s) => studentStatus(s, book.version, now));
  const readable = book.students.filter((s) => s.data === "full");
  const checkpoints = readable.flatMap((s) => {
    const c = checkpointAverage(s);
    return c === null ? [] : [c];
  });
  const avg = (xs: number[]) =>
    xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null;
  return {
    students: book.students.length,
    started: started.length,
    finished: statuses.filter((s) => s === "finished").length,
    attention: statuses.filter(needsAttention).length,
    checkpointsPassed: readable.reduce((n, s) => n + (s.checkpoints_passed ?? 0), 0),
    checkpointsTotal: readable.reduce((n, s) => n + (s.checkpoints_total ?? 0), 0),
    averageCheckpoint: avg(checkpoints),
  };
}

export interface ModuleStats {
  id: string;
  title: string;
  reached: number;
  completed: number;
  averageCheckpoint: number | null;
  checkpointTaken: number;
}

/** How far the class got, module by module, in course order. */
export function moduleStats(book: Gradebook): ModuleStats[] {
  const titles = new Map(book.modules.map((m) => [m.id, m.title]));
  const ids = [
    ...book.modules.map((m) => m.id),
    ...new Set(
      book.students.flatMap((s) =>
        s.modules.map((m) => m.module_id).filter((id) => !titles.has(id)),
      ),
    ),
  ];
  return ids.map((id) => {
    const cells = book.students.flatMap((s) => s.modules.filter((m) => m.module_id === id));
    const scores = cells.flatMap((c) =>
      c.checkpoint_percent === null ? [] : [c.checkpoint_percent],
    );
    return {
      id,
      title: titles.get(id) ?? id,
      reached: cells.filter((c) => c.attempts > 0 || c.passed > 0).length,
      completed: cells.filter((c) => c.total > 0 && c.passed === c.total).length,
      checkpointTaken: scores.length,
      averageCheckpoint: scores.length
        ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)
        : null,
    };
  });
}

export interface ActivityStats {
  moduleId: string;
  moduleTitle: string;
  activityId: string;
  label: string;
  tried: number;
  passed: number;
  attempts: number;
}

/** Activities students tried, hardest first (lowest pass rate, then most attempts). */
export function hardestActivities(book: Gradebook): ActivityStats[] {
  const info = new Map<string, { module: string; label: string }>(
    book.modules.flatMap((m) =>
      m.activities.map((a): [string, { module: string; label: string }] => [
        `${m.id}/${a.id}`,
        { module: m.title, label: a.label },
      ]),
    ),
  );
  const byKey = new Map<string, ActivityStats>();
  for (const s of book.students) {
    for (const m of s.modules) {
      for (const a of m.activities) {
        if (a.attempts === 0 && !a.passed) continue;
        const key = `${m.module_id}/${a.activity_id}`;
        const known = info.get(key);
        const row = byKey.get(key) ?? {
          moduleId: m.module_id,
          moduleTitle: known?.module ?? m.module_id,
          activityId: a.activity_id,
          label: known?.label ?? a.activity_id,
          tried: 0,
          passed: 0,
          attempts: 0,
        };
        row.tried += 1;
        row.passed += a.passed ? 1 : 0;
        row.attempts += a.attempts;
        byKey.set(key, row);
      }
    }
  }
  return [...byKey.values()].sort(
    (x, y) =>
      x.passed / x.tried - y.passed / y.tried || y.attempts / y.tried - x.attempts / x.tried,
  );
}

/** A CSV cell; values that a spreadsheet would run as a formula are made plain text. */
function cell(value: string | number | null | undefined): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function gradebookCsv(book: Gradebook, now: number): string {
  const modules = book.modules.map((m) => m.id);
  const header = [
    "Name",
    "Register number",
    "Role",
    "GitHub",
    "Status",
    "Progress %",
    "Activities passed",
    "Activities total",
    "Modules complete",
    "Modules total",
    "Current module",
    "Assessment average %",
    "Checkpoints passed",
    "Checkpoints total",
    "Checkpoints below pass mark",
    "Repeated unpassed tasks",
    "Tasks passed after multiple tries",
    ...book.modules.map((m) => `Checkpoint: ${m.title}`),
    "Project",
    "XP",
    "Integrity flags",
    "Course version",
    "Last sent",
  ];
  const titles = new Map(book.modules.map((m) => [m.id, m.title]));
  const rows = book.students.map((s) => {
    const patterns = practicePatterns(s, book);
    const hasCurrentData = s.data === "full" && s.content_version === book.version;
    const cp = new Map(s.modules.map((m) => [m.module_id, m.checkpoint_percent]));
    return [
      s.name,
      s.register_number,
      s.teacher ? "Teacher" : "Student",
      s.login,
      STATUS_TEXT[studentStatus(s, book.version, now)].text,
      percentDone(s),
      s.activities_passed,
      s.activities_total,
      s.modules_complete,
      s.modules_total,
      s.current_module ? (titles.get(s.current_module) ?? s.current_module) : "",
      checkpointAverage(s),
      s.checkpoints_passed,
      s.checkpoints_total,
      hasCurrentData ? s.checkpoints_below_pass : null,
      hasCurrentData ? patterns.needsPractice.length : null,
      hasCurrentData ? patterns.persisted.length : null,
      ...modules.map((id) => cp.get(id) ?? null),
      s.project
        ? `${String(s.project.steps_passed)}/${String(s.project.steps_total)}${s.project.finished ? " finished" : ""}`
        : "",
      s.xp,
      s.integrity_flags,
      s.content_version,
      s.last_sent,
    ];
  });
  return [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

/** What a checkpoint log action means, in plain words. */
export const ACTION_TEXT: Record<string, string> = {
  entered: "Started the checkpoint",
  away: "Left the KGPractica window",
  returned: "Came back",
  clipboard: "Copy, cut or paste blocked",
  drop: "Drag and drop blocked",
  shortcut: "Blocked shortcut pressed",
  lock_unavailable: "Full screen was not available",
  leaving: "Closed or left the checkpoint",
};

export interface CheckpointSession {
  key: string;
  moduleId: string | null;
  started: string | null;
  awayCount: number;
  /** Seconds between each "away" and the following "returned". */
  awaySeconds: number;
  blocked: number;
  lockUnavailable: boolean;
}

/** Interruptions per checkpoint attempt, in the order they were taken. */
export function checkpointSessions(events: IntegrityEvent[]): CheckpointSession[] {
  const sessions = new Map<string, CheckpointSession & { awaySince: number | null }>();
  for (const e of events) {
    if (e.kind !== "checkpoint_focus") continue;
    const key = `${e.module_id ?? ""}/${String(e.session_id ?? "")}`;
    const s = sessions.get(key) ?? {
      key,
      moduleId: e.module_id,
      started: null,
      awayCount: 0,
      awaySeconds: 0,
      blocked: 0,
      lockUnavailable: false,
      awaySince: null,
    };
    const t = Date.parse(e.at);
    switch (e.action) {
      case "entered":
        s.started ??= e.at;
        break;
      case "away":
        s.awayCount += 1;
        s.awaySince = Number.isNaN(t) ? null : t;
        break;
      case "returned":
      case "leaving":
        if (s.awaySince !== null && !Number.isNaN(t)) {
          s.awaySeconds += Math.max(0, Math.round((t - s.awaySince) / 1000));
        }
        s.awaySince = null;
        break;
      case "clipboard":
      case "drop":
      case "shortcut":
        s.blocked += 1;
        break;
      case "lock_unavailable":
        s.lockUnavailable = true;
        break;
    }
    s.started ??= e.at;
    sessions.set(key, s);
  }
  return [...sessions.values()].map(({ awaySince: _, ...s }) => s);
}

export function duration(seconds: number): string {
  if (seconds < 60) return `${String(seconds)} s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return s ? `${String(m)} min ${String(s)} s` : `${String(m)} min`;
}
