import { useMutation, useQuery } from "@tanstack/react-query";
import { TeachIcon } from "../../ui/icons";
import { Link } from "react-router";
import { routes } from "../../app/routes";
import { useState } from "react";
import { describeError } from "../../app/errors";
import type { AppError } from "../../ipc/bindings/AppError";
import type { ContentDiagnostics } from "../../ipc/bindings/ContentDiagnostics";
import type { CoursePreview } from "../../ipc/bindings/CoursePreview";
import type { InstalledCourse } from "../../ipc/bindings/InstalledCourse";
import type { InstallStage } from "../../ipc/bindings/InstallStage";
import {
  checkGit,
  getAppInfo,
  getStudentProfile,
  installCourse,
  previewCourseSource,
} from "../../ipc/commands";
import { Button } from "../../ui/components/Button";
import { StateView } from "../../ui/components/StateView";
import { Stepper } from "../../ui/components/Stepper";
import { ForkLinker } from "../github/ForkLinker";
import { errorText, GitHubConnect, GitHubNotConfigured } from "../github/GitHubConnect";
import { GITHUB_STATUS_KEY, useGitHubServices } from "../github/services";
import { CourseBrowser } from "../shell/CourseBrowser";
import type { Role } from "../../ipc/bindings/Role";
import { AboutYouForm, RoleChoice, STUDENT_PROFILE_KEY, TeacherForm } from "./AboutYouStep";
import { GitCheckStep } from "./GitCheckStep";
import { InstallProgress } from "./InstallProgress";
import { PackagesSetupStep } from "../packages/CoursePackages";
import { InvalidContent } from "./InvalidContent";
import { PreviewStep } from "./PreviewStep";
import { SourceStep } from "./SourceStep";
import { BrandMark } from "../../ui/components/BrandMark";

type Step =
  | { kind: "source" }
  | { kind: "preview"; preview: CoursePreview }
  | { kind: "installing"; preview: CoursePreview }
  | { kind: "forking"; course: InstalledCourse }
  | { kind: "packages"; course: InstalledCourse }
  | { kind: "invalid"; preview: CoursePreview; diagnostics: ContentDiagnostics };

export const SETUP_STEPS = ["This computer", "About you", "GitHub", "Course", "Download"];

export interface WelcomeScreenProps {
  installed: InstalledCourse[];
  archived?: InstalledCourse[];
  selectionFailed?: boolean;
  onOpenCourse: (contentId: string) => void;
  onInstalled: (course: InstalledCourse) => void;
  onCancel?: () => void;
}

/**
 * Welcome and course setup (DESIGN §4, ADR-0019, ADR-0021): Git, the learner's name and register
 * number, GitHub sign-in, course address and version, then download and fork. The course opens only once the learner's fork exists.
 */
export function WelcomeScreen({
  installed,
  archived = [],
  selectionFailed,
  onOpenCourse,
  onInstalled,
  onCancel,
}: WelcomeScreenProps) {
  const services = useGitHubServices();
  const [showSteps, setShowSteps] = useState(false);
  const [role, setRole] = useState<Role>("student");
  const [step, setStep] = useState<Step>({ kind: "source" });
  const [url, setUrl] = useState("");
  const [stage, setStage] = useState<InstallStage | null>(null);
  const appInfo = useQuery({ queryKey: ["app-info"], queryFn: getAppInfo });
  const git = useQuery<Awaited<ReturnType<typeof checkGit>>, AppError>({
    queryKey: ["git-check"],
    queryFn: checkGit,
    retry: false,
  });
  const profile = useQuery({
    queryKey: STUDENT_PROFILE_KEY,
    queryFn: getStudentProfile,
    retry: false,
  });
  const github = useQuery({
    queryKey: GITHUB_STATUS_KEY,
    queryFn: services.status,
    retry: false,
  });

  const preview = useMutation<CoursePreview, AppError, string>({
    mutationFn: previewCourseSource,
    onSuccess: (data) => setStep({ kind: "preview", preview: data }),
  });
  const install = useMutation<
    Awaited<ReturnType<typeof installCourse>>,
    AppError,
    { preview: CoursePreview; refName: string }
  >({
    mutationFn: ({ refName }) => installCourse(url, refName, setStage),
    onMutate: ({ preview: p }) => {
      setStage("downloading");
      setStep({ kind: "installing", preview: p });
    },
    onSuccess: (result, { preview: p }) => {
      if (result.status === "installed") setStep({ kind: "forking", course: result.course });
      else setStep({ kind: "invalid", preview: p, diagnostics: result.diagnostics });
    },
    onError: (_error, { preview: p }) => setStep({ kind: "preview", preview: p }),
  });

  const gitReady = git.data?.status === "ready";
  const signedIn = !!github.data?.configured && !!github.data.account;
  const known = !!profile.data?.profile;
  const current = !gitReady
    ? 0
    : !known
      ? 1
      : !signedIn
        ? 2
        : step.kind === "installing" || step.kind === "forking" || step.kind === "packages"
          ? 4
          : 3;

  let body;
  if (git.isPending) {
    return <StateView kind="loading" title="Opening setup…" />;
  } else if (git.isError) {
    body = (
      <StateView
        kind="error"
        title="Git could not be checked"
        actions={<Button onClick={() => void git.refetch()}>Try again</Button>}
      >
        <p>{describeError(git.error)}</p>
      </StateView>
    );
  } else if (git.data.status !== "ready") {
    body = (
      <GitCheckStep
        check={git.data}
        os={appInfo.data?.os}
        onRetry={() => void git.refetch()}
        retrying={git.isFetching}
      />
    );
  } else if (profile.isPending) {
    return <StateView kind="loading" title="Opening setup…" />;
  } else if (profile.isError) {
    body = (
      <StateView
        kind="error"
        title="Your details could not be read"
        actions={<Button onClick={() => void profile.refetch()}>Try again</Button>}
      >
        <p>{errorText(profile.error)}</p>
      </StateView>
    );
  } else if (!profile.data.profile) {
    const saved = () => {
      setShowSteps(true);
      void profile.refetch();
    };
    body = (
      <section className="card setup-card" aria-labelledby="about-step-title">
        <h2 id="about-step-title">About you</h2>
        <RoleChoice value={role} onChange={setRole} />
        {role === "student" ? (
          <>
            <p>Use the name and register number your trainer has on file.</p>
            <AboutYouForm key="student" example={profile.data.register_example} onSaved={saved} />
          </>
        ) : (
          <>
            <p>Use the name and employee ID your college has on file.</p>
            <TeacherForm
              key="teacher"
              example={profile.data.employee_id_example}
              departments={profile.data.departments}
              onSaved={saved}
            />
          </>
        )}
      </section>
    );
  } else if (github.isPending) {
    return <StateView kind="loading" title="Opening setup…" />;
  } else if (github.isError) {
    body = (
      <StateView
        kind="error"
        title="GitHub sign-in could not be checked"
        actions={<Button onClick={() => void github.refetch()}>Try again</Button>}
      >
        <p>{errorText(github.error)}</p>
      </StateView>
    );
  } else if (!github.data.configured) {
    body = (
      <section className="card setup-card" aria-labelledby="github-step-title">
        <h2 id="github-step-title">Connect your GitHub account</h2>
        <GitHubNotConfigured />
      </section>
    );
  } else if (!github.data.account) {
    body = (
      <section className="card setup-card" aria-labelledby="github-step-title">
        <h2 id="github-step-title">Connect your GitHub account</h2>
        <p>
          Use the account you want to share with your trainer. GitHub will ask you to approve
          KGPractica in your browser.
        </p>
        {!github.data.persistent && (
          <p role="status">
            Your computer’s secure password store is unavailable. Sign-in lasts until you close the
            app.
          </p>
        )}
        <GitHubConnect services={services} onConnected={() => setShowSteps(true)} />
      </section>
    );
  } else if (step.kind === "source") {
    body = (
      <SourceStep
        initialUrl={url}
        busy={preview.isPending}
        error={preview.error ? describeError(preview.error) : null}
        onSubmit={(value) => {
          setUrl(value);
          preview.mutate(value);
        }}
      />
    );
  } else if (step.kind === "preview") {
    body = (
      <PreviewStep
        preview={step.preview}
        {...(github.data.account ? { forkOwner: github.data.account.login } : {})}
        error={install.error ? describeError(install.error) : null}
        onBack={() => {
          install.reset();
          preview.reset();
          setStep({ kind: "source" });
        }}
        onInstall={(refName) => install.mutate({ preview: step.preview, refName })}
      />
    );
  } else if (step.kind === "installing") {
    body = <InstallProgress current={stage} />;
  } else if (step.kind === "forking") {
    const course = step.course;
    body = (
      <section className="card setup-card" aria-labelledby="fork-step-title">
        <h2 id="fork-step-title">Setting up {course.title} on GitHub</h2>
        <p>
          The course is on this computer. Now KGPractica makes your public copy of it on GitHub
          {github.data.account ? ` as @${github.data.account.login}` : ""}, where your trainer can
          see your submissions.
        </p>
        <ForkLinker
          contentId={course.content_id}
          services={services}
          auto
          onLinked={() => setStep({ kind: "packages", course })}
        />
      </section>
    );
  } else if (step.kind === "packages") {
    const course = step.course;
    // ADR-0023: the course's Python packages come with the setup the learner asked for.
    body = (
      <PackagesSetupStep
        contentId={course.content_id}
        title={course.title}
        onDone={() => onInstalled(course)}
      />
    );
  } else {
    body = (
      <InvalidContent
        diagnostics={step.diagnostics}
        onBack={() => setStep({ kind: "preview", preview: step.preview })}
      />
    );
  }

  const ready = signedIn && known && gitReady;
  // Teach is for teachers (ADR-0048); a student never sees the way in.
  const teacher = profile.data?.profile?.role === "teacher";
  return (
    <main className="welcome guided-setup">
      <div className="welcome-brand">
        <BrandMark />
        <span>KGPractica</span>
      </div>
      <h1>
        {ready
          ? step.kind === "source"
            ? "Add a course"
            : step.kind === "preview"
              ? "Review your course"
              : step.kind === "invalid"
                ? "Check the course"
                : "Setting up your course"
          : "Welcome to KGPractica"}
      </h1>
      {(!ready || showSteps) && <Stepper steps={SETUP_STEPS} current={current} />}
      {ready && <p className="account-caption">GitHub · @{github.data?.account?.login}</p>}
      {selectionFailed && <p role="alert">Could not open that course. Try again.</p>}
      {body}
      {step.kind === "source" && ready && teacher && (
        <Link to={routes.teach} className="mode-switch teach-entry">
          <TeachIcon />
          Go to Teach to make or share a course
        </Link>
      )}
      {step.kind === "source" && installed.length > 0 && (
        <section className="card recovery">
          <h2>Your courses</h2>
          <CourseBrowser items={installed} onOpen={onOpenCourse} />
        </section>
      )}
      {step.kind === "source" && archived.length > 0 && (
        <details className="card recovery">
          <summary>Removed courses ({archived.length})</summary>
          <CourseBrowser items={archived} onOpen={onOpenCourse} restoreOnly />
        </details>
      )}
      {onCancel && step.kind === "source" && (
        <div className="btn-row">
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      )}
    </main>
  );
}
