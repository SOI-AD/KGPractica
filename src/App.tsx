import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useState } from "react";
import { DISPLAY_KEY, applyDisplay } from "./app/display";
import { MemoryRouter, useNavigate, useLocation } from "react-router";
import { describeError } from "./app/errors";
import type { AppError } from "./ipc/bindings/AppError";
import type { CourseList } from "./ipc/bindings/CourseList";
import { getDisplaySettings, listCourses, selectCourse } from "./ipc/commands";
import { routes } from "./app/routes";
import { Shell } from "./screens/shell/Shell";
import { UpdatePrompt } from "./screens/shell/AppUpdates";
import { APP_UPDATE_SERVICES } from "./screens/shell/appUpdateServices";
import { CourseGate } from "./screens/welcome/FinishSetup";
import { turnSendingOff } from "./screens/submissions/autoSubmit";
import { WelcomeScreen } from "./screens/welcome/WelcomeScreen";
import { Button } from "./ui/components/Button";
import { StateView } from "./ui/components/StateView";
import { ErrorBoundary } from "./ui/components/ErrorBoundary";

const COURSES_KEY = ["courses"] as const;

const TeachScreen = lazy(async () => ({
  default: (await import("./screens/shell/TeachScreen")).TeachScreen,
}));

/** The screens, and the app-wide prompt to install a newer version (ADR-0050). */
function Root() {
  const courses = useQuery<CourseList, AppError>({ queryKey: COURSES_KEY, queryFn: listCourses });
  return (
    <>
      <Screens />
      {/* Not in a teacher's preview window: it does nothing in the background (ADR-0043). */}
      {courses.data && !courses.data.preview && <UpdatePrompt services={APP_UPDATE_SERVICES} />}
    </>
  );
}

function Screens() {
  const location = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [adding, setAdding] = useState<"add" | "choose" | null>(null);
  const courses = useQuery<CourseList, AppError>({ queryKey: COURSES_KEY, queryFn: listCourses });
  const display = useQuery({ queryKey: DISPLAY_KEY, queryFn: getDisplaySettings });
  useEffect(() => {
    if (display.data) applyDisplay(display.data);
  }, [display.data]);
  const select = useMutation<CourseList, AppError, string>({
    mutationFn: selectCourse,
    onSuccess: (list) => {
      client.setQueryData(COURSES_KEY, list);
      setAdding(null);
    },
  });

  if (location.pathname === routes.teach || location.pathname.startsWith(`${routes.teach}/`))
    return (
      <Suspense fallback={<StateView kind="loading" title="Opening teaching workspace…" />}>
        <TeachScreen />
      </Suspense>
    );
  if (courses.isPending) {
    return <StateView kind="loading" title="Opening KGPractica…" />;
  }
  if (courses.isError) {
    return (
      <StateView
        kind="error"
        title="Your progress could not be opened"
        actions={<Button onClick={() => void courses.refetch()}>Try again</Button>}
      >
        <p>{describeError(courses.error)}</p>
      </StateView>
    );
  }

  const list = courses.data;
  if (list.preview) return <PreviewRoot list={list} />;
  const active = list.courses.find((c) => c.content_id === list.active);
  if (!active || adding) {
    return (
      <WelcomeScreen
        installed={adding === "add" ? [] : list.courses}
        archived={adding === "add" ? [] : list.archived}
        selectionFailed={select.isError}
        onOpenCourse={(id) =>
          select.mutate(id, { onSuccess: () => void navigate("/home", { replace: true }) })
        }
        onInstalled={(installedCourse) => {
          void navigate("/home", { replace: true });
          setAdding(null);
          void client.invalidateQueries({ queryKey: COURSES_KEY });
          void client.invalidateQueries({ queryKey: ["fork", installedCourse.content_id] });
        }}
        {...(active ? { onCancel: () => setAdding(null) } : {})}
      />
    );
  }
  return (
    <CourseGate course={active} onOtherCourse={() => setAdding("choose")}>
      <Shell
        course={active}
        courses={list}
        onSelectCourse={(id) => select.mutate(id)}
        onAddCourse={() => setAdding("add")}
      />
    </CourseGate>
  );
}

/** A teacher's course preview (ADR-0043): the student screens, without setup, sending or Teach. */
function PreviewRoot({ list }: { list: CourseList }) {
  const course = list.courses[0];
  // Before any screen can ask to send work.
  useState(turnSendingOff);
  if (!course) return <StateView kind="error" title="There is no course to preview" />;
  return <Shell course={course} courses={list} preview />;
}

export function App({ client }: { client?: QueryClient }) {
  const [queryClient] = useState(
    () =>
      client ??
      new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } }),
  );
  return (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/home"]}>
        <ErrorBoundary scope="app">
          <Root />
        </ErrorBoundary>
      </MemoryRouter>
    </QueryClientProvider>
  );
}
