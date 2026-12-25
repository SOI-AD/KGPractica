import { useQuery } from "@tanstack/react-query";
import { HelpSheet } from "../../ui/components/HelpSheet";
import { Link, useLocation, useNavigate } from "react-router";
import { ErrorBoundary } from "../../ui/components/ErrorBoundary";
import { routes } from "../../app/routes";
import { getStudentProfile, githubSignInStart, githubStatus } from "../../ipc/commands";
import { STUDENT_PROFILE_KEY } from "../welcome/AboutYouStep";
import { GitHubCard } from "../github/GitHubCard";
import { GITHUB_STATUS_KEY, useGitHubServices } from "../github/services";
import { ApprovalsPage } from "../teach/ApprovalsPage";
import { DraftPage } from "../teach/DraftPage";
import { DrawForGemini } from "../teach/DrawPictures";
import { DraftsPage } from "../teach/DraftsPage";
import { GradebookPage } from "../teach/GradebookPage";
import { StudentPage } from "../teach/StudentPage";
import { TeachHome } from "../teach/TeachHome";
import { StateView } from "../../ui/components/StateView";
import { ArrowLeftIcon } from "../../ui/icons";
import { BrandMark } from "../../ui/components/BrandMark";

export { PublicKey } from "../teach/PublicKey";

/** Teach: courses, each course's gradebook and each student's work (ADR-0033). */
export function TeachScreen() {
  const account = useQuery({ queryKey: GITHUB_STATUS_KEY, queryFn: githubStatus });
  const user = account.data?.account;
  const details = useQuery({ queryKey: STUDENT_PROFILE_KEY, queryFn: getStudentProfile });
  const me = details.data?.profile;
  const teacher = me?.role === "teacher" ? me : null;
  const services = useGitHubServices();
  const location = useLocation();
  const navigate = useNavigate();
  const creating =
    location.pathname === routes.teachCreate ||
    location.pathname.startsWith(`${routes.teachCreate}/`);
  const draft =
    location.pathname === "/teach/create/course"
      ? new URLSearchParams(location.search).get("id")
      : null;
  return (
    <main className="teaching">
      <DrawForGemini />
      {/* The bar runs the full window width, like the learning app's bar (ADR-0047). */}
      <header className="teach-bar">
        <div className="teach-bar-inner">
          <span className="brand">
            <BrandMark />
            <span className="brand-name">KGPractica</span>
            <span className="teach-tag">Teach</span>
          </span>
          <span className="teach-bar-end">
            {teacher && (
              <span
                className="teach-who"
                title={
                  teacher.department ? `${teacher.name} · ${teacher.department}` : teacher.name
                }
              >
                {teacher.name}
                {teacher.department && <span className="muted"> · {teacher.department}</span>}
              </span>
            )}
            {user && <span className="muted">@{user.login}</span>}
            <HelpSheet />
            <Link to={routes.home} className="mode-switch">
              <ArrowLeftIcon />
              Back to learning
            </Link>
          </span>
        </div>
      </header>
      <div className="page teach-page">
        <ErrorBoundary
          scope="page"
          resetKey={location.pathname + location.search}
          onHome={() => void navigate(routes.teach)}
        >
          {creating ? (
            draft ? (
              <DraftPage key={draft} id={draft} />
            ) : (
              <DraftsPage />
            )
          ) : user ? (
            <TeachRoutes key={user.id} login={user.login} id={user.id} />
          ) : account.isPending ? (
            <StateView kind="loading" title="Checking GitHub…" />
          ) : (
            <section className="teach-signin">
              <h1>Sign in to teach</h1>
              <p>
                Sign in with the GitHub account that owns your courses. KGPractica also asks to read
                your organization memberships, to find your organization’s courses.
              </p>
              <GitHubCard services={{ ...services, start: () => githubSignInStart(true) }} />
              <p>
                You can <Link to={routes.teachCreate}>create a course</Link> without signing in.
              </p>
            </section>
          )}
        </ErrorBoundary>
      </div>
    </main>
  );
}

function TeachRoutes({ login, id }: { login: string; id: number }) {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const repo = params.get("repo");
  const fork = params.get("student");
  if (location.pathname === routes.teachApprovals) return <ApprovalsPage />;
  if (location.pathname === "/teach/course" && repo) return <GradebookPage repository={repo} />;
  if (location.pathname === "/teach/student" && repo && fork)
    return <StudentPage key={fork} repository={repo} fork={fork} />;
  return <TeachHome login={login} id={id} />;
}
