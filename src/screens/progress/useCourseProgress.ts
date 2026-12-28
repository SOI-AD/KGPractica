import { useQuery } from "@tanstack/react-query";
import type { AppError } from "../../ipc/bindings/AppError";
import type { CourseProgress } from "../../ipc/bindings/CourseProgress";
import { getCourseProgress } from "../../ipc/commands";

export function useCourseProgress(contentId: string) {
  return useQuery<CourseProgress, AppError>({
    queryKey: ["course-progress", contentId],
    queryFn: () => getCourseProgress(contentId),
    networkMode: "always",
  });
}
