import { mockIPC } from "@tauri-apps/api/mocks";
import type { InstalledCourse } from "../ipc/bindings/InstalledCourse";

export type Handler = (args: Record<string, unknown>) => unknown;

const DEPARTMENTS = ["Computer Science and Engineering", "Information Technology"];

/** A teacher's details (ADR-0048): Teach is shown only to teachers. */
export const TEACHER_PROFILE = () => ({
  profile: {
    name: "Lakshmi K",
    register_number: "900001",
    recorded_at: "2026-01-01T00:00:00Z",
    role: "teacher",
    department: "Information Technology",
  },
  register_example: "711726UCS123",
  employee_id_example: "900001",
  departments: DEPARTMENTS,
});

const DEFAULTS: Record<string, Handler> = {
  learning_view: () => ({ enabled: true, insights: [], plan: [] }),
  check_integrity: () => [],
  check_course_time: () => ({ next_check_seconds: null, cleared: false }),
  check_course_source: () => ({ status: "verified", checked_at: "2026-01-01T00:00:00Z" }),
  get_course_verification: () => ({ status: "verified", checked_at: "2026-01-01T00:00:00Z" }),
  get_display_settings: () => ({
    theme: "light",
    text_scale: 100,
    motion: "system",
    contrast: "system",
  }),
  github_status: () => ({ configured: true, persistent: true, account: null }),
  teaching_recipient: () => ({ github_id: 42, recipient: null }),
  teaching_key_status: () => ({ login: "trainer", published: false, url: "" }),
  // The course was already given to Gemini unless a test says otherwise (ADR-0053).
  get_ai_writer: () => ({ course: "gemini", usual: null }),
  get_outline: () => null,
  get_draft_schedule: () => ({ schedule: null, openings: [] }),
  // Not an SOI-AD owner unless a test says otherwise (ADR-0046).
  list_reviews: () => ({ owner: false, courses: [] }),
  // Setup has recorded the learner's details unless a test says otherwise (ADR-0021).
  get_student_profile: () => ({
    profile: {
      name: "Asha R",
      register_number: "711726UCS123",
      recorded_at: "2026-01-01T00:00:00Z",
      role: "student",
      department: null,
    },
    register_example: "711726UCS123",
    employee_id_example: "900001",
    departments: DEPARTMENTS,
  }),
  // Every installed course has its fork unless a test says otherwise (ADR-0019 gate).
  get_fork: (args) => ({
    owner: "learner",
    repo: String(args.contentId),
    html_url: `https://github.com/learner/${String(args.contentId)}`,
    default_branch: "main",
    linked_at: "2026-01-01T00:00:00Z",
  }),
  // Courses list no outcome unless a test says otherwise (ADR-0020).
  get_course_outcome: (args) => ({
    content_id: String(args.contentId),
    title: "",
    outcome: null,
    skills: [],
    skills_can_do: 0,
    checkpoints: [],
    modules_complete: 0,
    modules_total: 0,
    project: null,
    course_complete: false,
  }),
  get_project: () => null,
  // No AI program is installed unless a test says otherwise (ADR-0052).
  list_ai_programs: () => [],
  // A course has no solutions to try unless a test says otherwise (ADR-0051).
  draft_solutions: () => [],
  get_lesson_reading: () => [],
  save_lesson_reading: () => null,
  // A checkpoint's window lock succeeds unless a test says otherwise (ADR-0030).
  set_checkpoint_lock: (args) => Boolean(args.locked),
  checkpoint_focus_owner: () => "unknown",
  get_course_path: () => ({
    modules: [],
    current: { kind: "done" },
    placement: {
      available: false,
      offered: false,
      taken: false,
      question_count: 0,
      placed_module_title: null,
    },
  }),
  get_course_packages: () => ({ needed: false, ready: true, packages: [] }),
  get_app_update_status: () => ({
    configured: false,
    auto_check: false,
    last_checked: null,
    available: null,
  }),
};

/** Mocks IPC with per-command handlers; unknown commands fail the test loudly. */
export function mockCommands(handlers: Record<string, Handler>): string[] {
  const calls: string[] = [];
  mockIPC((cmd, args) => {
    calls.push(cmd);
    // Startup reads run behind every screen: the ADR-0014 check (clean) and the display
    // settings (defaults), unless a test says otherwise.
    const handler = handlers[cmd] ?? DEFAULTS[cmd];
    if (!handler) throw new Error(`unexpected command ${cmd}`);
    return handler((args ?? {}) as Record<string, unknown>);
  });
  return calls;
}

export const APP_INFO = { name: "KGPractica", version: "0.1.0", os: "windows", arch: "x86_64" };

export function course(id = "python-basics", title = "Python Basics"): InstalledCourse {
  return {
    content_id: id,
    title,
    source_url: `https://github.com/kgkite/${id}`,
    ref_name: "v1.0.0",
    commit_sha: "a".repeat(40),
    content_version: "1.0.0",
    installed_at: "2026-12-13T10:00:00Z",
    updated_at: "2026-12-13T10:00:00Z",
  };
}
