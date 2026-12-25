import type { ApprovalState } from "../../ipc/bindings/ApprovalState";
import type { AiPart } from "../../ipc/bindings/AiPart";
import type { AiProgress } from "../../ipc/bindings/AiProgress";
import type { Usage } from "../../ipc/bindings/Usage";
import type { AiStepKind } from "../../ipc/bindings/AiStepKind";
import type { AiWork } from "../../ipc/bindings/AiWork";
import type { DraftCheck } from "../../ipc/bindings/DraftCheck";
import type { SolutionReport } from "./solutions";
import type { DraftSummary } from "../../ipc/bindings/DraftSummary";

export function stageLabel(draft: DraftSummary): string {
  const written = String(draft.modules_written);
  switch (draft.stage) {
    case "missing":
      return "Folder not found";
    case "brief":
      return "Not started";
    case "outline":
      return "Outline ready";
    case "modules":
      return draft.modules_planned
        ? `${written} of ${String(draft.modules_planned)} modules written`
        : `${written} modules written`;
    case "course":
      return draft.sent ? `Version ${draft.sent.version} sent` : "Ready to check";
  }
}

/** What to say for the first step, once the lesson plan is written. */
export const OUTLINE_STEP = "Read AGENTS.md and do step 1.";

/** What to say for the next part of the course, after the outline. */
export function nextStep(draft: DraftSummary): string {
  if (draft.stage === "brief") return OUTLINE_STEP;
  if (draft.stage === "outline")
    return "Read AGENTS.md and do steps 2A, 2B and 2C for the first module.";
  return draft.modules_planned !== null && draft.modules_written >= draft.modules_planned
    ? "Read AGENTS.md and do step 3."
    : "Read AGENTS.md and do steps 2A, 2B and 2C for the next module.";
}

/** Everything after the outline in one go, which AGENTS.md otherwise stops after each step. */
export const ALL_STEPS =
  "Read AGENTS.md. Do steps 2A, 2B and 2C for each module that is not written yet, one module after another, and then step 3. The teacher asks for all of these now, so go on from one step to the next without stopping.";

/** Step 5 of the template, with what the teacher wrote. */
export function changeText(request: string, module = ""): string {
  const place = module ? ` for the module \`${module}\`` : "";
  return `Read AGENTS.md and do step 5${place}. The teacher asks:\n\n${request.trim()}\n`;
}

/** The same for every module that is written, in one go. */
export function changeAllText(request: string): string {
  return `Read AGENTS.md and do step 5 for every module that is written, one after another, without stopping between them. Read each guide only once. Leave a module as it is when the request does not concern it. The teacher asks:\n\n${request.trim()}\n`;
}

/** Step 6 of the template, for the whole course. */
export const PRACTICE_STEP =
  "Read AGENTS.md and do step 6 for every module, one after another, without stopping between them. Read each guide only once. Skip the skills that already have a practice file.";

export interface DraftProblem {
  /** Where it is, in the teacher's words. */
  place: string | null;
  /** The file or id, for those who edit files themselves. */
  path: string | null;
  message: string;
}

type Titles = ReadonlyMap<string, string>;

/** "“Loops”, lesson, line 41" for `modules/m2-loops/lesson.md, line 41`. */
export function placeName(file: string | null, location: string | null, titles: Titles): string {
  const parts = (file ?? "").split("/");
  const at = parts.indexOf("modules");
  const module = at >= 0 ? parts[at + 1] : undefined;
  const last = parts.at(-1) ?? "";
  const kind =
    last === "lesson.md"
      ? "lesson"
      : last === "assessment.json" || parts.includes("assessments")
        ? "checkpoint"
        : parts.includes("practice")
          ? "extra practice"
          : parts.includes("cards")
            ? "learn card"
            : parts.includes("activities") || last === "activities.json"
              ? last.startsWith("activities")
                ? "tasks"
                : `task “${last.replace(/\.json$/, "")}”`
              : null;
  const item = /^\/(activities|levels|questions)\/(\d+)/.exec(location ?? "");
  const names: Record<string, string> = {
    activities: "task",
    levels: "level",
    questions: "question",
  };
  return [
    module ? `“${titles.get(module) ?? module}”` : "The whole course",
    kind,
    item && `${names[item[1] ?? ""] ?? ""} ${String(Number(item[2]) + 1)}`,
    /^line \d+$/.test(location ?? "") && location,
  ]
    .filter(Boolean)
    .join(", ");
}

export function solutionProblem(
  p: SolutionReport["failed"][number],
  titles: Titles = new Map(),
): DraftProblem {
  return {
    place: `“${titles.get(p.module) ?? p.module}”, task “${p.task}”`,
    path: `${p.module}, ${p.task}`,
    message: p.message,
  };
}

function solutionLines(
  found: SolutionReport["failed"] = [],
  must: boolean,
  code: string,
  titles: Titles,
) {
  return found.map((p) => ({ must, code, ...solutionProblem(p, titles) }));
}

/** The check in two lists, and as text for the AI (step 4 of the template). */
export function draftReport(
  check: DraftCheck,
  solutions: SolutionReport | null = null,
  titles: Titles = new Map(),
): {
  fix: DraftProblem[];
  advice: DraftProblem[];
  text: string | null;
} {
  const all = [
    ...check.diagnostics.diagnostics.map((d) => ({
      must: d.severity === "error",
      code: d.code,
      place: d.file ? placeName(d.file, d.location, titles) : null,
      path: [d.file, d.location].filter(Boolean).join(", ") || null,
      message: d.message,
    })),
    ...(check.quality?.findings ?? []).map((f) => ({
      must: f.level === "must_fix",
      code: f.code,
      place: f.module_id && `“${titles.get(f.module_id) ?? f.module_id}”`,
      path: f.module_id,
      message: f.message,
    })),
    ...solutionLines(solutions?.failed, true, "solution_fails", titles),
    ...solutionLines(solutions?.easy, false, "starter_passes", titles),
  ];
  const fix = all.filter((p) => p.must);
  const advice = all.filter((p) => !p.must);
  const line = (p: (typeof all)[number]) =>
    `- ${p.must ? "must fix" : "advice"} [${p.code}] ${p.path ? `${p.path}: ` : ""}${p.message}`;
  const plain = ({ place, path, message }: DraftProblem) => ({ place, path, message });
  return {
    fix: fix.map(plain),
    advice: advice.map(plain),
    text: all.length
      ? `Read AGENTS.md and do step 4. The check found:\n\n${[...fix, ...advice].map(line).join("\n")}\n`
      : null,
  };
}

const WRITING: Record<AiStepKind, string> = {
  outline: "Writing the outline",
  tasks: "Writing the tasks",
  lesson: "Writing the lesson",
  look: "Looking at its own pictures",
  cards: "Writing the learn cards",
  assemble: "Putting the course together",
  fix: "Fixing what the check found",
  change: "Making your change",
  practice: "Writing extra practice",
};

const PART: Record<AiStepKind, string> = {
  outline: "Outline",
  tasks: "Tasks",
  lesson: "Lesson",
  look: "Pictures",
  cards: "Learn cards",
  assemble: "Putting together",
  fix: "Fixes",
  change: "Your change",
  practice: "Extra practice",
};

export function stepName(step: AiStepKind): string {
  return PART[step];
}

/** All tokens of a request or a sum: what Google counts against limits and bills. */
export function tokens(u: Usage): number {
  return u.input + u.output + u.thinking;
}

export function count(n: number): string {
  return n.toLocaleString("en");
}

/** A part of the job in a few words, for the list of parts. */
export function partLabel(part: AiPart): string {
  return part.module ? `${PART[part.step]}, “${part.module}”` : PART[part.step];
}

/** "45 seconds", "3 min 10 s", "1 h 5 min". */
export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${String(s)} seconds`;
  const min = Math.floor(s / 60);
  if (min < 60) return `${String(min)} min ${String(s % 60)} s`;
  return `${String(Math.floor(min / 60))} h ${String(min % 60)} min`;
}

/** After this long without any news from Google, the teacher is told so. */
export const QUIET_MS = 120_000;

/** What is happening inside the part right now, changing while the AI works. */
export function liveText(p: AiProgress, now: number): string {
  if (p.waiting !== null)
    return `Google’s limit per minute is used up. Goes on in ${String(p.waiting)} seconds.`;
  if (p.stop_after_part) return "Stops when this part is saved.";
  if (p.files > 0)
    return p.file
      ? `Writing file ${String(p.files)}: ${p.file}`
      : `Writing file ${String(p.files)}`;
  if (p.received > 0) return "Writing";
  if (p.thought) return `Thinking: ${p.thought}`;
  if (p.heard > 0) return "Thinking";
  return now - p.part_started < 15_000
    ? "Sending the request to Google"
    : "Waiting for Gemini to start";
}

/** How long "write everything that is left" takes, before it starts. */
export function jobSize(modules: number): string {
  if (modules <= 1) return "This often takes 3 to 15 minutes.";
  return `Everything that is left is ${String(modules)} modules, often ${String(modules * 3)} to ${String(modules * 15)} minutes. A free key may need a second day for it.`;
}

const PACIFIC = "America/Los_Angeles";

/** When Gemini's daily limits start again: the next midnight in Pacific time. */
export function limitResetsAt(now: number): Date {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: PACIFIC,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(new Date(now));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const hour = new Intl.DateTimeFormat("en-US", {
    timeZone: PACIFIC,
    hour: "numeric",
    hourCycle: "h23",
  });
  // Midnight Pacific is 07:00 UTC in summer and 08:00 UTC in winter.
  const candidates = [7, 8].map((h) => Date.UTC(get("year"), get("month") - 1, get("day") + 1, h));
  const at = candidates.find((t) => Number(hour.format(new Date(t))) === 0) ?? candidates[1];
  return new Date(at ?? now);
}

/** When the teacher can go on after today's limit, in their own time. */
export function limitText(now: number): string {
  const at = limitResetsAt(now);
  const time = at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const hours = Math.max(1, Math.round((at.getTime() - now) / 3_600_000));
  return `That is ${time} your time, in about ${String(hours)} ${hours === 1 ? "hour" : "hours"}. Continue then, or choose another model now.`;
}

/** What the AI is doing, or how it ended. */
export function progressText(p: AiProgress): string {
  switch (p.state) {
    case "running": {
      const place = p.module ? ` in “${p.module}”` : "";
      const now = `${WRITING[p.step]}${place}`;
      if (p.waiting !== null) return `${now}. Waiting for Google’s limit per minute.`;
      return `${now}…`;
    }
    case "done":
      return p.saved
        ? "The AI is done. Read what it wrote: it can be wrong."
        : "There was nothing for the AI to do.";
    case "stopped":
      return "Stopped. Finished parts are saved.";
    case "failed":
      return `${p.message ?? "The AI could not go on."}${p.saved ? " Finished parts are saved." : ""}`;
  }
}

/** The five stages of a course in Teach, in order. */
export type StageId = "plan" | "outline" | "modules" | "check" | "submit";

export const STAGES: readonly { id: StageId; label: string }[] = [
  { id: "plan", label: "Lesson plan" },
  { id: "outline", label: "Outline" },
  { id: "modules", label: "Modules" },
  { id: "check", label: "Check and preview" },
  { id: "submit", label: "Submit" },
];

/** The approval of the last sent version, in the few words of its stage. */
export const APPROVAL_NOTES: Record<ApprovalState, string> = {
  waiting: "Waiting for approval",
  check_failed: "Did not pass the check",
  changes_requested: "Needs changes",
  approved: "Approved",
  declined: "Not approved",
};
/** The teacher has to do something before this course can be approved. */
export const NEEDS_WORK: ReadonlySet<ApprovalState> = new Set([
  "check_failed",
  "changes_requested",
  "declined",
]);

/** The stage the course is at, read from its files. A missing folder has none. */
export function currentStage(draft: DraftSummary): StageId | null {
  switch (draft.stage) {
    case "missing":
      return null;
    case "brief":
      return "plan";
    case "outline":
      return "outline";
    case "modules":
      return "modules";
    case "course":
      return draft.sent ? "submit" : "check";
  }
}

/** The stage where a job of the AI shows its progress. */
export function jobStage(work: AiWork): StageId {
  switch (work.kind) {
    case "outline":
    case "change_outline":
      return "outline";
    case "next_module":
    case "rest":
    case "change_module":
    case "change_all":
      return "modules";
    case "fix":
    case "practice":
      return "check";
  }
}

export type StageState = "done" | "now" | "later";

/** Whether a stage is behind the course, where it is, or still to come. */
export function stageState(stage: StageId, draft: DraftSummary): StageState {
  const now = currentStage(draft);
  if (!now) return "later";
  const at = STAGES.findIndex((s) => s.id === now);
  const i = STAGES.findIndex((s) => s.id === stage);
  if (stage === "submit" && draft.sent) return "done";
  return i < at ? "done" : i === at ? "now" : "later";
}

/** The short line under a stage's name. */
export function stageNote(stage: StageId, draft: DraftSummary): string {
  const state = stageState(stage, draft);
  if (stage === "modules" && draft.modules_planned !== null && state !== "later")
    return `${String(draft.modules_written)} of ${String(draft.modules_planned)} written`;
  if (stage === "submit" && draft.sent) return `Version ${draft.sent.version} sent`;
  return state === "done" ? "Done" : state === "now" ? "Next" : "Not yet";
}

/** What a stage that is still to come waits for. */
export function stageWaitsFor(stage: StageId): string {
  switch (stage) {
    case "plan":
      return "";
    case "outline":
      return "The outline comes after the lesson plan. Describe the course first.";
    case "modules":
      return "The modules are written after you agree with the outline.";
    case "check":
      return "The check and the preview open once every module is written and the course is put together.";
    case "submit":
      return "You can submit once the course is put together. Check it and go through it as a student first.";
  }
}
