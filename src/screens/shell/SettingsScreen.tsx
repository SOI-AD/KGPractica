import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { routes } from "../../app/routes";
import type { CourseList } from "../../ipc/bindings/CourseList";
import {
  archiveCourse,
  backupProgress,
  checkGit,
  getDiagnostics,
  getDisplaySettings,
  getStorageInfo,
  openDataFolder,
  saveDiagnostics,
  setDisplaySettings,
  getAccommodation,
  getAppInfo,
  getRuntimePacks,
  setAccommodation,
} from "../../ipc/commands";
import {
  BookIcon,
  GitHubIcon,
  AppearanceIcon,
  BuildIcon,
  SaveIcon,
  PlusIcon,
  TeachIcon,
} from "../../ui/icons";
import { CourseBrowser } from "./CourseBrowser";
import { ProfileGitHub } from "../submissions/ProfileGitHub";
import { useGitHubServices } from "../github/services";
import { ContentUpdates, type UpdateServices } from "./ContentUpdates";
import { CONTENT_UPDATE_SERVICES } from "./contentUpdateServices";
import { AppUpdates, type AppUpdateServices } from "./AppUpdates";
import { APP_UPDATE_SERVICES } from "./appUpdateServices";
import { DisplaySetting } from "./DisplaySetting";
import { DataCard, DiagnosticsCard, type SupportServices } from "./SupportCards";

import { AccommodationSetting } from "./AccommodationSetting";
import { Button } from "../../ui/components/Button";

import { runtime, runtimeLabel } from "../../runtime/runtimes";
import { RuntimeCheck } from "./RuntimeCheck";
import { YourDetails } from "./YourDetails";
import { CourseWriting, useIsTeacher } from "../teach/CourseWriting";

const SUPPORT_SERVICES: SupportServices = {
  storage: getStorageInfo,
  openFolder: openDataFolder,
  backup: backupProgress,
  diagnostics: getDiagnostics,
  saveDiagnostics,
  copy: (text) => navigator.clipboard.writeText(text),
};

const groups = [
  ["Library", BookIcon],
  ["Profile & GitHub", GitHubIcon],
  ["Appearance", AppearanceIcon],
  ["Learning tools", BuildIcon],
  ["Data & updates", SaveIcon],
] as const;
/** Only for teachers, like Teach itself. */
const TEACHING = ["Creating courses", TeachIcon] as const;
export function SettingsScreen({
  courses,
  onSelectCourse,
  onAddCourse,
  updates = CONTENT_UPDATE_SERVICES,
  support = SUPPORT_SERVICES,
  appUpdates = APP_UPDATE_SERVICES,
}: {
  courses: CourseList;
  onSelectCourse: (contentId: string) => void;
  onAddCourse: () => void;
  updates?: UpdateServices;
  support?: SupportServices;
  appUpdates?: AppUpdateServices;
}) {
  const info = useQuery({ queryKey: ["app-info"], queryFn: getAppInfo });
  const git = useQuery({ queryKey: ["git-check"], queryFn: checkGit });
  const client = useQueryClient();
  const github = useGitHubServices();
  const teacher = useIsTeacher();
  const archive = useMutation({
    mutationFn: archiveCourse,
    onSuccess: (list) => client.setQueryData(["courses"], list),
  });
  const active = courses.courses.find((c) => c.content_id === courses.active);
  const [group, setGroup] = useState<string>("Library");
  return (
    <div className="preferences">
      <header>
        <h1>Settings</h1>
        <Link to={routes.help}>Help</Link>
      </header>
      <div className="pref-layout">
        <nav aria-label="Settings sections">
          {(teacher ? [...groups, TEACHING] : groups).map(([name, Icon]) => (
            <button
              key={name}
              type="button"
              aria-current={group === name ? "page" : undefined}
              onClick={(event) => {
                setGroup(name);
                const main = event.currentTarget.closest("main");
                if (main) main.scrollTop = 0;
              }}
            >
              <Icon />
              {name}
            </button>
          ))}
          {info.data && <small className="muted">KGPractica {info.data.version}</small>}
        </nav>
        <div key={group} className="pref-panel">
          {group === "Library" && (
            <>
              <section className="card library-panel" aria-labelledby="courses-title">
                <header>
                  <h2 id="courses-title">Courses</h2>
                  <Button variant="primary" onClick={onAddCourse}>
                    <PlusIcon /> Add a course
                  </Button>
                </header>
                {archive.isError && <p role="alert">Could not update your library. Try again.</p>}
                <CourseBrowser
                  items={courses.courses}
                  archived={courses.archived}
                  active={courses.active}
                  onOpen={onSelectCourse}
                  busy={archive.isPending}
                  onRemove={(id) => archive.mutate(id)}
                />
                <p className="muted library-note">
                  Removed courses keep their files, progress and GitHub history.
                </p>
              </section>
              {active && (
                <ContentUpdates key={active.content_id} course={active} services={updates} />
              )}
            </>
          )}
          {group === "Profile & GitHub" && (
            <>
              <YourDetails />
              <ProfileGitHub key={courses.active} contentId={courses.active} services={github} />
            </>
          )}
          {group === "Appearance" && (
            <DisplaySetting load={getDisplaySettings} save={setDisplaySettings} />
          )}
          {group === "Learning tools" && (
            <>
              <AccommodationSetting load={getAccommodation} save={setAccommodation} />
              <RuntimeCheck runtime={runtime} label={runtimeLabel} listPacks={getRuntimePacks} />
            </>
          )}
          {group === TEACHING[0] && <CourseWriting />}
          {group === "Data & updates" && (
            <>
              <DataCard services={support} />
              <AppUpdates services={appUpdates} version={info.data?.version ?? null} />
              <DiagnosticsCard services={support} />
              <section className="card" aria-labelledby="about-title">
                <h2 id="about-title">About</h2>
                {info.data ? (
                  <p>
                    KGPractica {info.data.version} · {info.data.os} ({info.data.arch})
                  </p>
                ) : info.isError ? (
                  <p role="alert">Version information is unavailable.</p>
                ) : (
                  <p role="status">Loading…</p>
                )}
                {git.data && (
                  <p>
                    Git {git.data.version ?? "not found"}
                    {git.data.status !== "ready" && " · Requires " + git.data.minimum + " or newer"}
                  </p>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
