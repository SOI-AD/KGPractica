import { routes } from "../../app/routes";
import type { CourseProgress } from "../../ipc/bindings/CourseProgress";
import type { LessonReading } from "../../ipc/bindings/LessonReading";

/** Practice progress is authoritative. Reading is recommended, never a gate. */
export function recommendation(progress: CourseProgress, reading: LessonReading[] = []) {
  const next = progress.next;
  // Nothing to do now: the course is finished, or its schedule opens the next module later.
  if (next.kind === "done" || next.kind === "waiting") return null;
  const moduleId = next.module_id;
  if (next.kind === "assessment")
    return {
      kind: "checkpoint",
      moduleId,
      to: routes.quiz(moduleId),
      label: "Go to the checkpoint",
      text: "Next: take the checkpoint for",
      title: next.title,
    } as const;
  const started = progress.modules.find((m) => m.module_id === moduleId)?.started;
  const read = reading.find((r) => r.module_id === moduleId);
  if (next.number === 1 && !started && !read?.completed)
    return {
      kind: "lesson",
      moduleId,
      to: routes.lesson(moduleId),
      label: read?.sections.length ? "Continue lesson" : "Start lesson",
      text: read?.sections.length ? "Continue the lesson on" : "Start with the lesson on",
      title: next.title,
    } as const;
  return {
    kind: "practice",
    moduleId,
    to: routes.level(moduleId, next.activity_id),
    label: "Continue",
    text: "Next: level " + next.number + " of",
    title: next.title,
  } as const;
}
