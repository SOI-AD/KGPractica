import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import type { Gradebook } from "../../ipc/bindings/Gradebook";
import type { StudentDetail } from "../../ipc/bindings/StudentDetail";
import type { StudentRow } from "../../ipc/bindings/StudentRow";
import {
  courseStats,
  gradebookCsv,
  hardestActivities,
  moduleStats,
  studentStatus,
} from "./analytics";
import { GradebookView } from "./GradebookPage";
import { StudentView } from "./StudentPage";
import { practicePatterns, submittedConcepts } from "./learningSupport";
import { chooseOption } from "../../test/select";

const NOW = Date.parse("2026-12-18T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString();

function student(over: Partial<StudentRow> & { fork: string }): StudentRow {
  return {
    login: over.fork.split("/")[0] ?? "x",
    name: null,
    register_number: null,
    teacher: false,
    data: "full",
    content_version: "1.0.0",
    last_sent: daysAgo(1),
    xp: 100,
    activities_passed: 1,
    activities_total: 2,
    checkpoints_passed: over.data === "missing" ? null : 1,
    checkpoints_total: over.data === "missing" ? null : 2,
    checkpoints_below_pass: over.data === "missing" ? null : 0,
    modules_complete: 1,
    modules_total: 2,
    current_module: "capacity",
    modules: [
      {
        module_id: "stock",
        passed: 1,
        total: 1,
        attempts: 3,
        checkpoint_percent: 80,
        activities: [{ activity_id: "practice", attempts: 3, passed: true, best_percent: 100 }],
      },
      {
        module_id: "capacity",
        passed: 0,
        total: 1,
        attempts: 2,
        checkpoint_percent: null,
        activities: [{ activity_id: "practice", attempts: 2, passed: false, best_percent: 0 }],
      },
    ],
    project: null,
    course_complete: false,
    skills_can_do: 1,
    skills_total: 2,
    integrity_flags: 0,
    ...over,
  };
}

const book: Gradebook = {
  repository: "College/dispatch",
  title: "Dispatch Lab",
  version: "1.0.0",
  protected: true,
  readable: true,
  incomplete: false,
  modules: [
    {
      id: "stock",
      title: "Count the parcels",
      activities: [{ id: "practice", label: "Count every parcel" }],
    },
    {
      id: "capacity",
      title: "Route a delivery",
      activities: [{ id: "practice", label: "Fit the van" }],
    },
  ],
  students: [
    student({ fork: "asha/dispatch", name: "Asha R", register_number: "711726UCS123" }),
    student({
      fork: "bala/dispatch",
      name: "Bala K",
      activities_passed: 2,
      modules_complete: 2,
      course_complete: true,
      current_module: null,
    }),
    student({ fork: "chitra/dispatch", name: "=HYPERLINK(1)", last_sent: daysAgo(10) }),
    student({ fork: "dev/dispatch", integrity_flags: 2 }),
    student({ fork: "new/dispatch", data: "missing", activities_total: 0, modules: [] }),
  ],
};

function wrap(children: ReactNode) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe("gradebook analytics", () => {
  it("groups only explicitly tagged current-version scored tasks across modules", () => {
    const tagged = {
      ...book,
      modules: book.modules.map((m) => ({
        ...m,
        activities: m.activities.map((a) => ({ ...a, skill_id: "count", skill_title: "Counting" })),
      })),
    };
    const s = book.students[0];
    if (!s) throw new Error("Missing student fixture");
    expect(submittedConcepts(s, tagged)).toEqual([
      { id: "count", title: "Counting", passed: 1, unpassed: 1 },
    ]);
    const missed = {
      ...s,
      modules: s.modules.map((m) => ({
        ...m,
        activities: m.activities.map((a) => ({ ...a, passed: false, attempts: 1 })),
      })),
    };
    expect(submittedConcepts(missed, tagged)[0]?.unpassed).toBe(2);
    expect(submittedConcepts({ ...s, content_version: "old" }, tagged)).toEqual([]);
    expect(submittedConcepts({ ...s, data: "locked" }, tagged)).toEqual([]);
    expect(submittedConcepts(s, book)).toEqual([]);
    const unknown = {
      ...s,
      modules: s.modules.map((m) => ({
        ...m,
        activities: m.activities.map((a) => ({ ...a, best_percent: null })),
      })),
    };
    expect(submittedConcepts(unknown, tagged)).toEqual([]);
  });
  it("finds repeated unpassed practice and passes after multiple attempts, without inferring from locked or stale data", () => {
    const s = book.students[0];
    if (!s) throw new Error("Missing student fixture");
    expect(practicePatterns(s, book)).toEqual({
      needsPractice: [{ moduleId: "capacity", activityId: "practice", attempts: 2 }],
      persisted: [{ moduleId: "stock", activityId: "practice", attempts: 3 }],
    });
    for (const row of [
      { ...s, data: "locked" as const },
      { ...s, data: "missing" as const },
      { ...s, content_version: "old" },
    ]) {
      expect(practicePatterns(row, book)).toEqual({ needsPractice: [], persisted: [] });
    }
    expect(
      practicePatterns(
        {
          ...s,
          modules: s.modules.map((m) => ({
            ...m,
            activities: m.activities.map((a) => ({ ...a, attempts: 1 })),
          })),
        },
        book,
      ).needsPractice,
    ).toHaveLength(0);
  });
  it("gives each student one status, most urgent first", () => {
    const statuses = book.students.map((s) => studentStatus(s, book.version, NOW));
    expect(statuses).toEqual(["on-track", "finished", "inactive", "flagged", "not-started"]);
    expect(studentStatus(student({ fork: "o/d", content_version: "0.9" }), "1.0.0", NOW)).toBe(
      "old-version",
    );
  });

  it("summarises the class", () => {
    expect(courseStats(book, NOW)).toEqual({
      students: 5,
      started: 4,
      finished: 1,
      attention: 2,
      checkpointsPassed: 4,
      checkpointsTotal: 8,
      averageCheckpoint: 80,
    });
    const modules = moduleStats(book);
    expect(modules.map((m) => [m.title, m.completed])).toEqual([
      ["Count the parcels", 4],
      ["Route a delivery", 0],
    ]);
    expect(hardestActivities(book)[0]?.label).toBe("Fit the van");
  });

  it("exports CSV that spreadsheets cannot run as formulas", () => {
    const csv = gradebookCsv(book, NOW);
    const lines = csv.trim().split("\r\n");
    expect(lines).toHaveLength(6);
    expect(lines[0]).toContain("Checkpoint: Count the parcels");
    expect(lines[1]).toContain("Asha R,711726UCS123,Student,asha,In progress,50");
    expect(csv).toContain("'=HYPERLINK(1)");
    expect(csv).not.toMatch(/(^|,)=HYPERLINK/m);
  });
});

describe("gradebook screen", () => {
  it("puts marks first and keeps missing marks below a zero in both directions", async () => {
    const user = userEvent.setup();
    const zero = student({
      fork: "zero/course",
      name: "Zero",
      checkpoints_passed: 0,
      checkpoints_below_pass: 1,
    });
    zero.modules = zero.modules.map((m) => ({ ...m, checkpoint_percent: 0 }));
    const missing = student({ fork: "none/course", name: "None", data: "missing", modules: [] });
    const high = student({ fork: "high/course", name: "High" });
    render(
      wrap(
        <GradebookView
          book={{ ...book, protected: false, students: [missing, zero, high] }}
          now={NOW}
        />,
      ),
    );
    const order = () =>
      screen.getAllByRole("rowheader").map((r) => within(r).getByRole("link").textContent);
    expect(order()).toEqual(["High", "Zero", "None"]);
    expect(screen.getByText("0%")).toBeInTheDocument();
    expect(screen.getByText("0/2")).toBeInTheDocument();
    await chooseOption("Assessment", "Route a delivery", user);
    expect(screen.getByRole("columnheader", { name: /Best mark/ })).toBeInTheDocument();
    expect(screen.queryByText("80%", { selector: "strong" })).toBeNull();
    expect(screen.getByText("0%", { selector: "strong" })).toBeInTheDocument();
    await chooseOption("Assessment", "Overall average", user);
    expect(screen.queryByText(/protect_submissions/)).toBeNull();
    await chooseOption("Show", "Assessment support (1)", user);
    expect(order()).toEqual(["Zero"]);
    expect(screen.getByText("1 below pass mark")).toBeVisible();
    await chooseOption("Show", "All students", user);
    await user.click(screen.getByRole("button", { name: /Assessment avg/ }));
    expect(order()).toEqual(["Zero", "High", "None"]);
    await user.click(screen.getByRole("button", { name: /Checkpoints passed/ }));
    expect(order()).toEqual(["High", "Zero", "None"]);
  });

  it("lists students, filters those needing attention and sorts", async () => {
    const user = userEvent.setup();
    render(wrap(<GradebookView book={book} now={NOW} />));
    expect(screen.getByRole("heading", { name: "Dispatch Lab" })).toBeInTheDocument();
    expect(screen.getAllByRole("columnheader")).toHaveLength(5);
    const tiles = screen.getByText("Need attention", { selector: "dt" }).closest("div");
    expect(within(tiles as HTMLElement).getByText("2")).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(6);
    await chooseOption("Show", "Need attention", user);
    expect(screen.getAllByRole("row")).toHaveLength(3);
    await chooseOption("Show", "Practice support (4)", user);
    expect(screen.getAllByRole("row")).toHaveLength(5);
    await chooseOption("Show", "All students", user);
    await user.type(screen.getByRole("searchbox", { name: "Find a student" }), "711726");
    expect(screen.getAllByRole("row")).toHaveLength(2);
    expect(screen.getByRole("link", { name: "Asha R" })).toBeInTheDocument();
    await user.clear(screen.getByRole("searchbox", { name: "Find a student" }));
    await user.click(screen.getByRole("button", { name: /Progress/ }));
    expect(screen.getByRole("columnheader", { name: /Progress/ })).toHaveAttribute(
      "aria-sort",
      "descending",
    );
  });

  it("shows module and activity tabs with keyboard-reachable tabs", async () => {
    const user = userEvent.setup();
    render(wrap(<GradebookView book={book} now={NOW} />));
    await user.click(screen.getByRole("tab", { name: "Modules" }));
    expect(screen.getByRole("rowheader", { name: "Route a delivery" })).toBeInTheDocument();
    screen.getByRole("tab", { name: "Modules" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Hardest activities" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByText("Fit the van")).toBeInTheDocument();
  });

  it("explains hidden data when this device has no course key", () => {
    render(wrap(<GradebookView book={{ ...book, readable: false }} now={NOW} />));
    expect(screen.getByRole("note")).toHaveTextContent(/Names, scores and code are hidden/);
  });

  it("shows an empty state for a course without students", () => {
    render(wrap(<GradebookView book={{ ...book, students: [] }} now={NOW} />));
    expect(screen.getByText("No students yet")).toBeInTheDocument();
  });
});

describe("student screen", () => {
  const detail: StudentDetail = {
    row: book.students[0] as StudentRow,
    fork_url: "https://github.com/asha/dispatch",
    checkpoints: [
      {
        module_id: "stock",
        title: "Count the parcels",
        best_percent: 80,
        needed_percent: 70,
        passed: true,
      },
    ],
    skills: [
      { title: "Count", state: "can_do" },
      { title: "Route", state: "practising" },
    ],
    attempts: [
      {
        at: daysAgo(1),
        kind: "attempt",
        module_id: "capacity",
        activity_id: "practice",
        passed: false,
        score: 0,
        max_score: 1,
      },
      {
        at: daysAgo(2),
        kind: "assessment",
        module_id: "stock",
        activity_id: null,
        passed: null,
        score: 10000,
        max_score: 10000,
      },
    ],
    placement: null,
    files: [{ path: "work/stock/practice.py", text: "print(1)\n" }],
    achievements: ["first-pass"],
    sealed_records: 4,
    name_history: [],
    recording: true,
    events_readable: true,
    events_intact: true,
    events_truncated: false,
    flags: [],
    events: [
      ["entered", "10:00:00"],
      ["away", "10:05:00"],
      ["returned", "10:06:30"],
      ["clipboard", "10:07:00"],
    ].map(([action, time], i) => ({
      seq: i + 1,
      at: `2026-12-17T${time ?? ""}Z`,
      kind: "checkpoint_focus",
      module_id: "stock",
      session_id: 7,
      action: action ?? null,
      detail: null,
    })),
  };

  it("prioritises below-pass results and keeps untaken marks distinct from zero", () => {
    const checks = [
      { module_id: "stock", title: "Count", needed_percent: 60, best_percent: 85, passed: true },
      {
        module_id: "later",
        title: "Schedule",
        needed_percent: 50,
        best_percent: null,
        passed: false,
      },
      { module_id: "capacity", title: "Plan", needed_percent: 70, best_percent: 0, passed: false },
    ];
    render(wrap(<StudentView detail={{ ...detail, checkpoints: checks }} book={book} now={NOW} />));
    const results = within(screen.getByRole("tabpanel")).getAllByRole("listitem");
    expect(results[0]).toHaveTextContent("Plan");
    expect(results[0]?.querySelector(".mark-value")).toHaveTextContent(/^0%$/);
    expect(results[0]).toHaveTextContent("Below pass mark");
    expect(results[1]).toHaveTextContent("Not taken");
    expect(results[2]?.querySelector(".mark-value")).toHaveTextContent(/^85%$/);
    expect(results[2]).toHaveTextContent("Passed");
  });

  it("shows a concept weakness from distinct scored tasks without prescribing trainer actions", () => {
    const tagged: Gradebook = {
      ...book,
      modules: book.modules.map((m) => ({
        ...m,
        activities: m.activities.map((a) => ({ ...a, skill_id: "count", skill_title: "Counting" })),
      })),
    };
    const row = {
      ...detail.row,
      modules: detail.row.modules.map((m) => ({
        ...m,
        activities: m.activities.map((a) => ({ ...a, passed: false, attempts: 1 })),
      })),
    };
    render(wrap(<StudentView detail={{ ...detail, row }} book={tagged} now={NOW} />));
    const observations = screen.getByRole("region", { name: "Practice observations" });
    expect(within(observations).getByText("Concepts needing practice")).toBeVisible();
    expect(within(observations).getByText("Counting")).toBeVisible();
    expect(within(observations).getByText("2 unpassed of 2 attempted")).toBeVisible();
    expect(within(observations).queryByText(/Discuss the approach/)).toBeNull();
  });

  it("shows progress, attempts and code", async () => {
    const user = userEvent.setup();
    const open = vi.fn(() => Promise.resolve());
    render(wrap(<StudentView detail={detail} book={book} now={NOW} open={open} />));
    expect(screen.getByRole("heading", { name: "Asha R" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Results" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Pass mark 70%")).toBeVisible();
    expect(screen.queryByRole("tab", { name: /Attempts|Code|Details/ })).toBeNull();
    expect(screen.queryByText("Failed 0/1")).toBeNull();
    await user.click(screen.getByText(/Skills ·/));
    expect(screen.getByText("Count")).toBeVisible();
    expect(screen.getByText("Route")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Needs practice" })).toBeVisible();
    expect(
      within(screen.getByRole("region", { name: "Practice observations" })).getByText(
        "Fit the van",
      ),
    ).toBeVisible();
    await user.click(screen.getByRole("tab", { name: "Practice" }));
    await user.click(screen.getByText("Route a delivery"));
    expect(screen.getByText("Fit the van")).toBeVisible();
    const review = screen.getByRole("button", { name: "Review submitted work" });
    expect(review).toHaveAttribute("aria-expanded", "false");
    review.focus();
    await user.keyboard("{Enter}");
    expect(review).toHaveAttribute("aria-expanded", "true");
    await user.click(await screen.findByText(/Attempt history/));
    expect(await screen.findByText("100%")).toBeInTheDocument();
    expect(screen.getByText("Failed 0/1")).toBeInTheDocument();
    await user.click(screen.getByText(/Code files/));
    expect(screen.getByLabelText("work/stock/practice.py")).toHaveTextContent("print(1)");
    await user.click(screen.getByRole("button", { name: "Open their copy on GitHub" }));
    expect(open).toHaveBeenCalledWith("https://github.com/asha/dispatch");
  });

  it("says why details are hidden without the key", async () => {
    const user = userEvent.setup();
    const locked = { ...detail, row: { ...detail.row, data: "locked" as const }, files: [] };
    render(wrap(<StudentView detail={locked} book={book} now={NOW} />));
    expect(screen.getByRole("note")).toHaveTextContent(/no key for this course/);
    expect(screen.queryByText("Review submitted work")).toBeNull();
    await user.click(screen.getByRole("tab", { name: "Results" }));
    expect(screen.getByText("Hidden without the course key.")).toBeInTheDocument();
  });

  it("shows checkpoint interruptions per attempt and as a timeline", async () => {
    const user = userEvent.setup();
    render(wrap(<StudentView detail={detail} book={book} now={NOW} />));
    expect(screen.queryByText("Left the KGPractica window")).toBeNull();
    await user.click(screen.getByRole("tab", { name: "Checkpoint log (2)" }));
    const row = screen.getByRole("row", { name: /Count the parcels/ });
    expect(within(row).getByText("1 time")).toBeInTheDocument();
    expect(within(row).getByText("1 min 30 s")).toBeInTheDocument();
    expect(screen.getByText("Left the KGPractica window")).toBeInTheDocument();
    expect(screen.getByText("Copy, cut or paste blocked")).toBeInTheDocument();
  });

  it("explains why interruptions are missing", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      wrap(<StudentView detail={{ ...detail, recording: false, events: [] }} now={NOW} />),
    );
    await user.click(screen.getByRole("tab", { name: /Checkpoint log/ }));
    expect(screen.getByRole("note")).toHaveTextContent(/not recorded for this course/);
    rerender(
      wrap(<StudentView detail={{ ...detail, events_readable: false, events: [] }} now={NOW} />),
    );
    await user.click(screen.getByRole("tab", { name: /Checkpoint log/ }));
    expect(screen.getByRole("note")).toHaveTextContent(/4 checkpoint log records/);
    rerender(wrap(<StudentView detail={{ ...detail, events_intact: false }} now={NOW} />));
    await user.click(screen.getByRole("tab", { name: /Checkpoint log/ }));
    expect(screen.getByRole("note")).toHaveTextContent(/missing or out of order/);
  });
});
