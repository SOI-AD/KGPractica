import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { AppError } from "../../ipc/bindings/AppError";
import type { CourseTime } from "../../ipc/bindings/CourseTime";
import { checkCourseTime } from "../../ipc/commands";

/**
 * Keeps a scheduled course on GitHub's time (ADR-0061): asks when the course opens in the app and
 * again when the next module is due. A course without a schedule is asked about once, locally.
 */
export function RealTime({ contentId }: { contentId: string }) {
  const queryClient = useQueryClient();
  const time = useQuery<CourseTime, AppError>({
    queryKey: ["course-time", contentId],
    queryFn: () => checkCourseTime(contentId),
    networkMode: "always",
    retry: false,
    gcTime: 0,
    refetchInterval: (query) => {
      if (query.state.status === "error") return 60_000;
      const seconds = query.state.data?.next_check_seconds;
      return seconds ? seconds * 1000 : false;
    },
    refetchIntervalInBackground: true,
  });
  const { data, dataUpdatedAt } = time;
  useEffect(() => {
    if (!data) return;
    if (data.cleared) {
      void queryClient.invalidateQueries({
        predicate: (q) => q.queryKey[0] !== "course-time",
      });
      return;
    }
    for (const key of ["course-progress", "course-path"])
      void queryClient.invalidateQueries({ queryKey: [key, contentId] });
  }, [data, dataUpdatedAt, contentId, queryClient]);
  return null;
}
