import type { DraftCheck } from "../../ipc/bindings/DraftCheck";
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
      return "Ready to check";
  }
}

/** What to do next, and the sentence to give to the AI tool. */
export function nextStep(draft: DraftSummary): { text: string; say?: string } {
  switch (draft.stage) {
    case "missing":
      return { text: "The folder was moved or deleted. Use “Open a folder…” to find it again." };
    case "brief":
      return {
        text: "Fill in authoring/brief.md and paste your lesson plan at the end. Then open the folder in your AI tool and say:",
        say: "Read AGENTS.md and do step 1.",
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

/** The check in two lists, and as text for the AI (step 4 of the template). */
export function draftReport(check: DraftCheck): {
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
