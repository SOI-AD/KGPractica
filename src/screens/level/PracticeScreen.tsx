import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { activityRegistry } from "../../activities";
import { ActivityHost } from "../../activities/ActivityHost";
import { CoderServicesContext } from "../../activities/coder/services";
import { describeError } from "../../app/errors";
import { routes } from "../../app/routes";
import type { ActivityProgress } from "../../ipc/bindings/ActivityProgress";
import type { AppError } from "../../ipc/bindings/AppError";
import type { ModuleActivities } from "../../ipc/bindings/ModuleActivities";
import { getPracticeActivity } from "../../ipc/commands";
import { LessonContext } from "../../markdown/context";
import { Button } from "../../ui/components/Button";
import { StateView } from "../../ui/components/StateView";
import { BookIcon } from "../../ui/icons";
import { PERSONALIZED, usePracticeView } from "../progress/PracticeInsights";
import { useTaskContext } from "./LevelScreen";

/** One extra exercise for a skill the learner missed (ADR-0058). It never changes marks or levels. */
export function PracticeScreen({ contentId }: { contentId: string }) {
  const { moduleId = "" } = useParams();
  const [search] = useSearchParams();
  const id = search.get("activity") ?? "";
  const navigate = useNavigate();
  const client = useQueryClient();
  const { context, coder } = useTaskContext(contentId, moduleId);
  const plan = usePracticeView(contentId).data?.plan;
  const key = useMemo(
    () => ["practice-activity", contentId, moduleId, id],
    [contentId, moduleId, id],
  );
  const found = useQuery<ModuleActivities, AppError>({
    queryKey: key,
    queryFn: () => getPracticeActivity(contentId, moduleId, id),
    networkMode: "always",
    // Fetched once per visit, so nothing changes while the learner answers.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    gcTime: 0,
    retry: false,
  });
  const onProgress = useCallback(
    (progress: ActivityProgress) => {
      client.setQueryData<ModuleActivities>(
        key,
        (old) => old && { ...old, activities: old.activities.map((a) => ({ ...a, progress })) },
      );
      void client.invalidateQueries({ queryKey: ["practice-insights", contentId] });
    },
    [client, key, contentId],
  );

  if (found.isPending) return <StateView kind="loading" title="Loading the exercise…" />;
  const back = (
    <Link className="btn btn-secondary" to={routes.course}>
      Back to the course
    </Link>
  );
  if (found.isError)
    return (
      <StateView
        kind="error"
        title="This exercise could not be loaded"
        actions={
          <>
            <Button onClick={() => void found.refetch()}>Try again</Button>
            {back}
          </>
        }
      >
        <p>{describeError(found.error)}</p>
      </StateView>
    );
  const activity = found.data.activities[0];
  if (!activity) return <StateView kind="empty" title="This exercise is missing" actions={back} />;
  const more = plan?.find((p) => p.reason === "personalized" && p.activity !== id);
  const next = !activity.progress.passed
    ? null
    : more
      ? {
          label: "Next exercise",
          go: () => void navigate(routes.practice(more.module, more.activity)),
        }
      : { label: "Back to the course", go: () => void navigate(routes.course) };
  const title = (activity.data as { title?: unknown }).title;
  return (
    <div className="level-page">
      <header className="level-head">
        <nav aria-label="Breadcrumb" className="breadcrumbs">
          <Link to={routes.course}>Course</Link>
          <span aria-hidden="true">/</span>
          <span>{found.data.module_title}</span>
        </nav>
        <div className="level-head-row">
          <h1 className="level-title">{typeof title === "string" ? title : "New exercise"}</h1>
          <div className="level-tools">
            <Link className="btn btn-ghost" to={routes.lesson(moduleId)}>
              <BookIcon /> Read the lesson
            </Link>
          </div>
        </div>
        <p>
          <strong>{PERSONALIZED}.</strong> Extra practice for a skill you missed. It does not change
          your marks.
        </p>
      </header>
      <LessonContext.Provider value={context}>
        <section className="level-task" aria-label="Your task">
          <CoderServicesContext.Provider value={coder}>
            <ActivityHost
              key={id}
              contentId={contentId}
              moduleId={moduleId}
              activity={activity}
              registry={activityRegistry}
              onProgress={onProgress}
              onNext={next?.go}
              {...(next ? { nextLabel: next.label } : {})}
            />
          </CoderServicesContext.Provider>
        </section>
      </LessonContext.Provider>
    </div>
  );
}
