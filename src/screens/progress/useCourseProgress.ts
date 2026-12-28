import { useQuery } from "@tanstack/react-query";
import type { AppError } from "../../ipc/bindings/AppError";
import type { CourseProgress } from "../../ipc/bindings/CourseProgress";
import { getCourseProgress } from "../../ipc/commands";
import { nextOpeningCheck } from "../course/opening";

export function useCourseProgress(contentId: string) {
  return useQuery<CourseProgress, AppError>({
    queryKey: ["course-progress", contentId],
    queryFn: () => getCourseProgress(contentId),
    // Modules open on time without a restart, also offline (ADR-0060).
    networkMode: "always",
    refetchInterval: (query) => nextOpeningCheck(query.state.data?.modules),
    refetchIntervalInBackground: true,
  });
}
