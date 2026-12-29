import {
  NavLink,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from "react-router";
import { ErrorBoundary } from "../../ui/components/ErrorBoundary";
import { routes } from "../../app/routes";
import { SettingsIcon, TeachIcon } from "../../ui/icons";
import { CourseScreen } from "../course/CourseScreen";
import type { CourseList } from "../../ipc/bindings/CourseList";
import type { InstalledCourse } from "../../ipc/bindings/InstalledCourse";
import { CourseLayout } from "../lesson/CourseLayout";
import { LessonScreen } from "../lesson/LessonScreen";
import { LevelScreen } from "../level/LevelScreen";
import { PracticeScreen } from "../level/PracticeScreen";
import { PlacementScreen } from "../placement/PlacementScreen";
import { HomeScreen } from "./HomeScreen";
import { GITHUB_SERVICES } from "../github/services";
import { useRetryWaitingSend } from "../submissions/autoSubmit";
import { useQuery } from "@tanstack/react-query";
import { checkIntegrity, getStudentProfile } from "../../ipc/commands";
import { STUDENT_PROFILE_KEY } from "../welcome/AboutYouStep";

import { AchievementsScreen } from "../progress/AchievementsScreen";
import { SkillsScreen } from "../progress/SkillsScreen";
import { ProjectScreen, ProjectsScreen } from "../project/ProjectScreen";
import { CoursePackagesNotice } from "../packages/CoursePackages";
import { AssessmentScreen } from "../assessment/AssessmentScreen";
import { SettingsScreen } from "./SettingsScreen";
import { HelpSheet } from "../../ui/components/HelpSheet";
import { HelpScreen } from "../help/HelpScreen";
import { RealTime } from "../course/RealTime";
import { IntegrityCheck } from "../progress/IntegrityNotices";
import { BrandMark } from "../../ui/components/BrandMark";
import { SaveStatus } from "../submissions/SaveStatus";

/** Text-only sections: icons beside every label crowded the bar on laptop screens. */
const SECTIONS = [
  { path: routes.home, label: "Home" },
  { path: routes.course, label: "Course" },
  { path: routes.project, label: "Projects" },
  { path: routes.skills, label: "My skills" },
  { path: routes.achievements, label: "Achievements" },
] as const;

/** Old addresses (0.1.0) still work: they forward to the new ones. */
/** The standard page frame: width, gutters and spacing (DESIGN §9). */
function Page({ children }: { children: React.ReactNode }) {
  return <div className="page">{children}</div>;
}

function Forward({ to }: { to: (moduleId: string) => string }) {
  const { moduleId = "" } = useParams();
  return <Navigate to={to(moduleId)} replace />;
}

const nothing = () => undefined;

/** What the app does by itself while a student learns. */
function Background({ contentId }: { contentId: string }) {
  // A send that couldn't reach GitHub earlier goes now (ADR-0027).
  useRetryWaitingSend(contentId, GITHUB_SERVICES);
  return null;
}

/** Primary navigation (DESIGN §3): a top bar, with the page below it. */
export function Shell({
  course,
  courses,
  onSelectCourse = nothing,
  onAddCourse = nothing,
  preview = false,
}: {
  course: InstalledCourse;
  courses: CourseList;
  onSelectCourse?: (contentId: string) => void;
  onAddCourse?: () => void;
  /** A teacher's preview (ADR-0043): no Teach, no Settings, nothing in the background. */
  preview?: boolean;
}) {
  const id = course.content_id;
  const sections = SECTIONS;
  // Teach is shown to teachers only (ADR-0048); Settings → Your details turns it on.
  const profile = useQuery({
    queryKey: STUDENT_PROFILE_KEY,
    queryFn: getStudentProfile,
    retry: false,
    enabled: !preview,
  });
  const teacher = profile.data?.profile?.role === "teacher";
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <div className={preview ? "app is-preview" : "app"}>
      <header className="topbar">
        <div className="topbar-inner">
          <NavLink to={routes.home} className="brand" aria-label="KGPractica home">
            <BrandMark />
            <span className="brand-name">KGPractica</span>
          </NavLink>
          <nav className="topnav" aria-label="Main">
            <ul>
              {sections.map(({ path, label }) => (
                <li key={path}>
                  {/* Lessons, levels and checkpoints live under /learn: they are the course. */}
                  {path === routes.course && location.pathname.startsWith("/learn/") ? (
                    <NavLink to={path} aria-current="page">
                      {label}
                    </NavLink>
                  ) : (
                    <NavLink to={path}>{label}</NavLink>
                  )}
                </li>
              ))}
            </ul>
          </nav>
          {!preview && (
            <div className="topbar-end">
              <SaveStatus contentId={id} />
              <HelpSheet />
              {teacher && (
                <NavLink
                  to={routes.teach}
                  className="mode-switch"
                  title="Open the teaching workspace"
                >
                  <TeachIcon />
                  Teach
                </NavLink>
              )}
              <NavLink
                to={routes.settings}
                className="topbar-settings"
                aria-label="Settings"
                title="Settings"
              >
                <SettingsIcon />
              </NavLink>
            </div>
          )}
        </div>
      </header>
      {preview ? (
        <p className="preview-notice" role="note">
          <strong>Preview.</strong> This is what your students see. Everything is open, and nothing
          is saved or sent.
        </p>
      ) : (
        <Background contentId={id} />
      )}
      <main className="app-main">
        {!preview && <IntegrityCheck contentId={id} check={checkIntegrity} />}
        {!preview && <RealTime key={id} contentId={id} />}
        <CoursePackagesNotice contentId={id} />
        <ErrorBoundary
          scope="page"
          resetKey={location.pathname}
          onHome={() => void navigate(routes.home)}
        >
          <Routes>
            <Route
              path={routes.home}
              element={
                <HomeScreen
                  course={course}
                  courses={courses}
                  onSelectCourse={onSelectCourse}
                  onAddCourse={onAddCourse}
                  preview={preview}
                />
              }
            />
            <Route path={routes.course} element={<CourseScreen course={course} />} />
            <Route
              path="/learn/:moduleId"
              element={
                <CourseLayout course={course}>
                  <LessonScreen key={id} contentId={id} />
                </CourseLayout>
              }
            />
            <Route
              path="/learn/:moduleId/level"
              element={
                <CourseLayout course={course}>
                  <LevelScreen key={id} contentId={id} />
                </CourseLayout>
              }
            />
            <Route
              path="/learn/:moduleId/practice"
              element={
                <CourseLayout course={course}>
                  <PracticeScreen key={id} contentId={id} />
                </CourseLayout>
              }
            />
            <Route path={routes.placement} element={<PlacementScreen key={id} contentId={id} />} />
            <Route
              path="/learn/:moduleId/quiz"
              element={
                <CourseLayout course={course}>
                  <AssessmentScreen key={id} contentId={id} />
                </CourseLayout>
              }
            />
            <Route
              path={routes.skills}
              element={
                <Page>
                  <SkillsScreen contentId={id} />
                </Page>
              }
            />
            <Route
              path={routes.project}
              element={
                <Page>
                  <ProjectsScreen courses={courses.courses} />
                </Page>
              }
            />
            <Route
              path="/project/:contentId"
              element={
                <Page>
                  <ProjectScreen courses={courses.courses} activeId={id} />
                </Page>
              }
            />
            <Route
              path={routes.achievements}
              element={
                <Page>
                  <AchievementsScreen contentId={id} />
                </Page>
              }
            />
            {!preview && (
              <Route
                path={routes.settings}
                element={
                  <Page>
                    <SettingsScreen
                      courses={courses}
                      onSelectCourse={onSelectCourse}
                      onAddCourse={onAddCourse}
                    />
                  </Page>
                }
              />
            )}
            <Route
              path={routes.help}
              element={
                <Page>
                  <HelpScreen />
                </Page>
              }
            />
            <Route path="/path" element={<Navigate to={routes.course} replace />} />
            <Route path="/lesson/:moduleId" element={<Forward to={routes.lesson} />} />
            <Route path="/practice/:moduleId" element={<Forward to={routes.level} />} />
            <Route path="/learn/:moduleId/practice" element={<Forward to={routes.level} />} />
            <Route path="/assessment/:moduleId" element={<Forward to={routes.quiz} />} />
            <Route path="*" element={<Navigate to={routes.home} replace />} />
          </Routes>
        </ErrorBoundary>
      </main>
    </div>
  );
}
