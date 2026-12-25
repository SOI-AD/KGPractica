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

/** What to do next, and the sentence to give to the AI tool. */
export function nextStep(draft: DraftSummary): { text: string; say?: string } {
  switch (draft.stage) {
    case "missing":
      return { text: "The folder was moved or deleted. Use “Open a folder…” to find it again." };
    case "brief":
      return {
        text: "Fill in authoring/brief.md and paste your lesson plan at the end. Then open the folder in your AI tool and say:",
        say: OUTLINE_STEP,
      };
    case "outline":
      return {
        text: "Read the outline in authoring/blueprint.json and ask the AI for changes. When you agree with it, say:",
        say: "Read AGENTS.md and do steps 2A, 2B and 2C for the first module.",
      };
    case "modules":
      return draft.modules_planned !== null && draft.modules_written >= draft.modules_planned
        ? {
            text: "Every module is written. To put the course together, say:",
            say: "Read AGENTS.md and do step 3.",
          }
        : {
            text: "Read the module, then continue. Say:",
            say: "Read AGENTS.md and do steps 2A, 2B and 2C for the next module.",
          };
    case "course":
      return { text: "Check the course, go through it as a student, then submit it for approval." };
  }
}

export interface DraftProblem {
  place: string | null;
  message: string;
}

function solutionLines(found: SolutionReport["failed"] = [], must: boolean, code: string) {
  return found.map((p) => ({ must, code, place: `${p.module}, ${p.task}`, message: p.message }));
}

/** The check in two lists, and as text for the AI (step 4 of the template). */
export function draftReport(
  check: DraftCheck,
  solutions: SolutionReport | null = null,
): {
  fix: DraftProblem[];
  advice: DraftProblem[];
  text: string | null;
} {
  const all = [
    ...check.diagnostics.diagnostics.map((d) => ({
      must: d.severity === "error",
      code: d.code,
      place: [d.file, d.location].filter(Boolean).join(", ") || null,
      message: d.message,
    })),
    ...(check.quality?.findings ?? []).map((f) => ({
      must: f.level === "must_fix",
      code: f.code,
      place: f.module_id,
      message: f.message,
    })),
    ...solutionLines(solutions?.failed, true, "solution_fails"),
    ...solutionLines(solutions?.easy, false, "starter_passes"),
  ];
  const fix = all.filter((p) => p.must);
  const advice = all.filter((p) => !p.must);
  const line = (p: (typeof all)[number]) =>
    `- ${p.must ? "must fix" : "advice"} [${p.code}] ${p.place ? `${p.place}: ` : ""}${p.message}`;
  const plain = ({ place, message }: DraftProblem) => ({ place, message });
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
  cards: "Writing the learn cards",
  assemble: "Putting the course together",
  fix: "Fixing what the check found",
  change: "Making your change",
};

const PART: Record<AiStepKind, string> = {
  outline: "Outline",
  tasks: "Tasks",
  lesson: "Lesson",
  cards: "Learn cards",
  assemble: "Putting together",
  fix: "Fixes",
  change: "Your change",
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

/** How big "write everything that is left" is, before it starts. */
export function jobSize(modules: number): string {
  if (modules <= 1) return "A module needs at least 3 requests to Google, often 3 to 15 minutes.";
  const n = String(modules);
  return `Everything that is left is ${n} modules: at least ${String(modules * 3)} requests to Google, often ${String(modules * 3)} to ${String(modules * 15)} minutes. A free key may need more than one day for it.`;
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
      return "modules";
    case "fix":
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
