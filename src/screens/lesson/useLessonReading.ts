import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AppError } from "../../ipc/bindings/AppError";
import type { LessonReading } from "../../ipc/bindings/LessonReading";
import { getLessonReading, saveLessonReading } from "../../ipc/commands";

const key = (contentId: string) => ["lesson-reading", contentId];

/** The learner's own reading marks (ADR-0039). They never change progress. */
export function useLessonReading(contentId: string) {
  return useQuery<LessonReading[], AppError>({
    queryKey: key(contentId),
    queryFn: () => getLessonReading(contentId),
  });
}

/** Shows a change at once and saves changes in order; a failed save restores the saved marks. */
export function useSaveLessonReading(contentId: string) {
  const client = useQueryClient();
  return useMutation<null, AppError, LessonReading>({
    mutationFn: (reading) => saveLessonReading(contentId, reading),
    scope: { id: `lesson-reading:${contentId}` },
    networkMode: "always",
    onMutate: async (reading) => {
      await client.cancelQueries({ queryKey: key(contentId) });
      client.setQueryData<LessonReading[]>(key(contentId), (old = []) => [
        ...old.filter((r) => r.module_id !== reading.module_id),
        reading,
      ]);
    },
    onError: () => client.invalidateQueries({ queryKey: key(contentId) }),
  });
}

/** "3 of 8 sections read", or null when the lesson is untouched. */
export function readingText(reading: LessonReading | undefined): string | null {
  if (!reading) return null;
  if (reading.completed) return "Lesson complete";
  const read = Math.min(reading.sections.length, reading.section_count);
  if (read === 0) return null;
  return `${String(read)} of ${String(reading.section_count)} sections read`;
}
