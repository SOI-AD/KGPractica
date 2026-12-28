import { PracticeInsights } from "../progress/PracticeInsights";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router";
import { describeError } from "../../app/errors";
import { routes } from "../../app/routes";
import type { CourseList } from "../../ipc/bindings/CourseList";
import type { InstalledCourse } from "../../ipc/bindings/InstalledCourse";
import { openingTime } from "../course/opening";
import { recommendation } from "../course/recommendation";
import { getAppUpdateStatus, githubStatus } from "../../ipc/commands";
import { CourseCover } from "../../ui/components/CourseCover";
import { ProgressBar } from "../../ui/components/ProgressBar";
import { StatusBadge } from "../../ui/components/StatusBadge";
import { ArrowRightIcon, InfoIcon, LayersIcon, PlusIcon } from "../../ui/icons";
import { useCoursePath } from "../level/LevelScreen";
import { LevelCells } from "../progress/LevelCells";
import { getStudentProfile } from "../../ipc/commands";
import { useLessonReading } from "../lesson/useLessonReading";
import { useOutline } from "../lesson/useOutline";
import { useCourseOutcome } from "../progress/SkillsScreen";
import { STUDENT_PROFILE_KEY } from "../welcome/AboutYouStep";
import { coursePercent, duration } from "../progress/coursePercent";
import { IntegrityBanner } from "../progress/IntegrityNotices";
import { useCourseProgress } from "../progress/useCourseProgress";
import { useCoursePages } from "./CourseBrowser";
import { APP_UPDATE_KEY } from "./AppUpdates";

/** The active course: where the learner left off, and one big button to carry on. */
function ContinueCard({ course }: { course: InstalledCourse }) {
  const progress = useCourseProgress(course.content_id);
  const goal = useCourseOutcome(course.content_id);
  const reading = useLessonReading(course.content_id);
  const path = useCoursePath(course.content_id);
  const step = progress.data ? recommendation(progress.data, reading.data) : null;
  const waiting = progress.data?.next.kind === "waiting" ? progress.data.next : null;
  const withLevels = path.data?.modules.some((m) => m.levels.length > 0);
  return (
    <section className="continue-card" aria-labelledby="continue-title">
      <CourseCover id={course.content_id} title={course.title} className="continue-cover" />
      <div className="continue-body">
        <h2 id="continue-title">{course.title}</h2>
        {goal.data?.outcome && <p className="continue-goal">{goal.data.outcome}</p>}
        {progress.isPending && <p role="status">Loading your progress…</p>}
        {progress.isError && <p role="alert">{describeError(progress.error)}</p>}
        {progress.data && (
          <>
            <p className="continue-next">
              {step ? (
                <>
                  {step.text} <strong>{step.title}</strong>.
                </>
              ) : waiting ? (
                <>
                  You are up to date. <strong>{waiting.title}</strong> opens{" "}
                  {openingTime(waiting.opens_at)}.
                </>
              ) : (
                "You have completed every module of this course. Well done!"
              )}
            </p>
            {path.data && withLevels ? (
              <LevelCells
                path={path.data.modules}
                percent={Math.floor(coursePercent(progress.data))}
              />
            ) : (
              <ProgressBar percent={coursePercent(progress.data)} label="Course progress" />
            )}
          </>
        )}
      </div>
      <div className="continue-action">
        {step ? (
          <Link className="btn btn-primary btn-lg" to={step.to}>
            {step.label}
            <ArrowRightIcon />
          </Link>
        ) : (
          <Link className="btn btn-secondary btn-lg" to={routes.course}>
            {waiting ? "See the course" : "Review the course"}
          </Link>
        )}
      </div>
    </section>
  );
}

/** One course in the grid, with its own progress. */
function CourseCard({
  course,
  active,
  onOpen,
}: {
  course: InstalledCourse;
  active: boolean;
  onOpen: () => void;
}) {
  const progress = useCourseProgress(course.content_id);
  const outline = useOutline(course.content_id);
  const modules = outline.data?.modules ?? [];
  const minutes = modules.reduce((sum, m) => sum + m.estimated_minutes, 0);
  const levels = [...new Set(modules.map((m) => m.difficulty))];
  const percent = progress.data ? coursePercent(progress.data) : 0;
  const action = percent === 0 ? "Start" : percent === 100 ? "Review" : "Resume";
  return (
    <li className="course-card">
      <CourseCover id={course.content_id} title={course.title} />
      <div className="course-card-body">
        <h3>
          <button type="button" className="card-link" onClick={onOpen}>
            {course.title}
          </button>
        </h3>
        {outline.data && (
          <p className="muted course-card-meta">
            <LayersIcon /> {modules.length} {modules.length === 1 ? "module" : "modules"}
            {minutes > 0 && ` · ${duration(minutes)}`}
            {levels.length === 1 && levels[0] && ` · ${capitalize(levels[0])}`}
          </p>
        )}
        {progress.data && <ProgressBar percent={percent} label={`${course.title} progress`} />}
        <p className="course-card-footer">
          {active && <StatusBadge tone="info">Current course</StatusBadge>}
          <span className="card-action" aria-hidden="true">
            {action} <ArrowRightIcon />
          </span>
        </p>
      </div>
    </li>
  );
}

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/** Shown only when the last check found a newer app version (ARCHITECTURE §10). */
function AppUpdateStatus() {
  const status = useQuery({ queryKey: APP_UPDATE_KEY, queryFn: getAppUpdateStatus });
  if (!status.data?.available) return null;
  return (
    <li>
      <StatusBadge tone="info">App update available</StatusBadge>{" "}
      <span className="muted">
        Version {status.data.available} is ready in <Link to={routes.settings}>Settings</Link>.
      </span>
    </li>
  );
}

/** "My learning": continue where you left off, every course as a card, and your progress. */
export function HomeScreen({
  course,
  courses,
  onSelectCourse,
  onAddCourse,
  preview = false,
}: {
  course: InstalledCourse;
  courses?: CourseList;
  onSelectCourse?: (contentId: string) => void;
  onAddCourse?: () => void;
  /** A teacher's preview (ADR-0043) has no account, no other courses and no updates. */
  preview?: boolean;
}) {
  const navigate = useNavigate();
  const progress = useCourseProgress(course.content_id);
  const github = useQuery({
    queryKey: ["github-status"],
    queryFn: githubStatus,
    enabled: !preview,
  });
  const profile = useQuery({
    queryKey: STUDENT_PROFILE_KEY,
    queryFn: getStudentProfile,
    enabled: !preview,
  });
  // The name the student gave at setup (ADR-0021), else their GitHub name.
  const name =
    profile.data?.profile?.name.trim().split(/\s+/)[0] ?? github.data?.account?.login ?? null;
  const earned = (progress.data?.achievements ?? [])
    .filter((a) => a.earned_at !== null)
    .sort((a, b) => (a.earned_at ?? "").localeCompare(b.earned_at ?? ""));
  const latest = earned.at(-1);
  const list = courses?.courses ?? [course];
  const { visible, search, pagination } = useCoursePages(list);

  return (
    <div className="page learning-home">
      <header className="page-header">
        <h1>{name ? `Welcome back, ${name}` : "Welcome back"}</h1>
      </header>

      {progress.data && <IntegrityBanner flags={progress.data.integrity_flags} />}

      <ContinueCard course={course} />
      <PracticeInsights key={course.content_id} contentId={course.content_id} compact />

      {progress.data && (
        <section aria-labelledby="progress-title">
          <h2 id="progress-title" className="section-title">
            Your progress
          </h2>
          <ul className="stat-grid">
            <li className="stat">
              <span className="stat-value">{progress.data.xp}</span>
              <span className="stat-label">
                XP, points for practice
                {progress.data.frozen_xp > 0 && (
                  <span className="muted">
                    {" "}
                    (<s>{progress.data.frozen_xp} XP</s> frozen, see the note about your work)
                  </span>
                )}
              </span>
            </li>
            <li className="stat">
              <span className="stat-value">
                {progress.data.completed_modules} of {progress.data.modules.length}
              </span>
              <span className="stat-label">
                <Link to={routes.course}>Modules complete</Link>
              </span>
            </li>
            <li className="stat">
              <span className="stat-value">{earned.length}</span>
              <span className="stat-label">
                {latest ? (
                  <>
                    {earned.length === 1 ? "Badge" : "Badges"}. Newest:{" "}
                    <Link to={routes.achievements}>{latest.title}</Link>
                  </>
                ) : (
                  "Badges earned"
                )}
              </span>
            </li>
          </ul>
        </section>
      )}

      {/* With one course, the Continue card above already is the library: offer only adding
          another, so the same course is not shown twice with two verbs (F40). */}
      {!preview && list.length <= 1 && onAddCourse && (
        <p className="home-add-another">
          <button type="button" className="btn btn-ghost" onClick={onAddCourse}>
            <PlusIcon /> Add another course
          </button>
          <span className="muted">Paste a course address from your trainer.</span>
        </p>
      )}
      {!preview && list.length > 1 && (
        <section className="home-library" aria-labelledby="courses-title">
          <h2 id="courses-title" className="section-title">
            My courses
          </h2>
          {search}
          <ul className="course-grid">
            {visible.map((c) => (
              <CourseCard
                key={c.content_id}
                course={c}
                active={c.content_id === course.content_id}
                onOpen={() => {
                  if (c.content_id !== course.content_id) onSelectCourse?.(c.content_id);
                  void navigate(routes.course);
                }}
              />
            ))}
            {onAddCourse && (
              <li className="course-card course-card-add">
                <button type="button" className="add-course" onClick={onAddCourse}>
                  <span className="add-icon">
                    <PlusIcon />
                  </span>
                  Add a course
                  <span className="muted">Paste a course address from your trainer</span>
                </button>
              </li>
            )}
          </ul>
          {pagination}
        </section>
      )}

      <footer className="home-footer">
        <ul>
          {!preview && <AppUpdateStatus />}
          <li>
            <Link to={routes.help} className="help-link">
              <InfoIcon /> How KGPractica works
            </Link>
          </li>
        </ul>
      </footer>
    </div>
  );
}
