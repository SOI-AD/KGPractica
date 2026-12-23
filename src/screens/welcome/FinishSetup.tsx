import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { ReactNode } from "react";
import type { ForkRecord } from "../../ipc/bindings/ForkRecord";
import type { InstalledCourse } from "../../ipc/bindings/InstalledCourse";
import { getStudentProfile } from "../../ipc/commands";
import { Button } from "../../ui/components/Button";
import { StateView } from "../../ui/components/StateView";
import { Stepper } from "../../ui/components/Stepper";
import { ForkLinker } from "../github/ForkLinker";
import { errorText, GitHubConnect, GitHubNotConfigured } from "../github/GitHubConnect";
import { GITHUB_STATUS_KEY, useGitHubServices } from "../github/services";
import { AboutYouForm, STUDENT_PROFILE_KEY } from "./AboutYouStep";
import { SETUP_STEPS } from "./WelcomeScreen";
import { BrandMark } from "../../ui/components/BrandMark";

/**
 * Opens the course only once the learner's details are recorded (ADR-0021) and their fork is
 * linked (ADR-0019). Courses set up before these rules, or whose fork step failed, finish
 * setup here. The checks themselves are offline.
 */
export function CourseGate({
  course,
  onOtherCourse,
  children,
}: {
  course: InstalledCourse;
  onOtherCourse: () => void;
  children: ReactNode;
}) {
  const services = useGitHubServices();
  const fork = useQuery({
    queryKey: ["fork", course.content_id],
    queryFn: () => services.getFork(course.content_id),
    // Switching courses keeps the current screen while the new course is checked.
    placeholderData: (previous) => previous,
  });
  const profile = useQuery({ queryKey: STUDENT_PROFILE_KEY, queryFn: getStudentProfile });
  // A fork made before the details existed is renamed once they are given (ADR-0021).
  const [renaming, setRenaming] = useState(false);

  if (fork.isPending || profile.isPending)
    return <StateView kind="loading" title="Opening your course…" />;
  const failed = fork.isError ? fork : profile.isError ? profile : null;
  if (failed) {
    return (
      <StateView
        kind="error"
        title="Your course could not be opened"
        actions={<Button onClick={() => void failed.refetch()}>Try again</Button>}
      >
        <p>{errorText(failed.error)}</p>
      </StateView>
    );
  }
  if (fork.data && profile.data?.profile && !renaming) return <>{children}</>;
  return (
    <FinishSetup
      course={course}
      onOtherCourse={onOtherCourse}
      needsDetails={!profile.data?.profile}
      registerExample={profile.data?.register_example ?? ""}
      hasFork={!!fork.data}
      onDetailsSaved={() => {
        if (fork.data) setRenaming(true);
        void profile.refetch();
      }}
      onRenamed={() => setRenaming(false)}
    />
  );
}

function FinishSetup({
  course,
  onOtherCourse,
  needsDetails,
  registerExample,
  hasFork,
  onDetailsSaved,
  onRenamed,
}: {
  course: InstalledCourse;
  onOtherCourse: () => void;
  needsDetails: boolean;
  registerExample: string;
  hasFork: boolean;
  onDetailsSaved: () => void;
  onRenamed: () => void;
}) {
  const services = useGitHubServices();
  const queryClient = useQueryClient();
  const github = useQuery({ queryKey: GITHUB_STATUS_KEY, queryFn: services.status, retry: false });
  const signedIn = !!github.data?.configured && !!github.data.account;
  const linked = (record: ForkRecord) => {
    queryClient.setQueryData(["fork", course.content_id], record);
    onRenamed();
  };

  let body;
  if (needsDetails)
    body = (
      <>
        <h2>About you</h2>
        <p>Your trainer uses these to know whose work is whose.</p>
        <AboutYouForm example={registerExample} onSaved={onDetailsSaved} />
      </>
    );
  else if (github.isPending) body = <p role="status">Checking GitHub…</p>;
  else if (github.isError) body = <p role="alert">{errorText(github.error)}</p>;
  else if (!github.data.configured) body = <GitHubNotConfigured />;
  else if (!github.data.account)
    body = (
      <>
        <p>First, connect the GitHub account your trainer knows you by.</p>
        <GitHubConnect services={services} />
      </>
    );
  else if (hasFork)
    body = (
      <>
        <p>
          KGPractica is renaming your GitHub copy of this course after your register number, so your
          trainer can find it. Your work stays as it is.
        </p>
        <ForkLinker contentId={course.content_id} services={services} auto onLinked={linked} />
        <div className="btn-row">
          <Button variant="ghost" onClick={onRenamed}>
            Do this later
          </Button>
        </div>
      </>
    );
  else
    body = (
      <>
        <p>
          Signed in as <strong>@{github.data.account.login}</strong>. KGPractica will make your
          public copy of this course on GitHub, where your trainer can see your submissions. Your
          progress on this computer is kept as it is.
        </p>
        <ForkLinker contentId={course.content_id} services={services} onLinked={linked} />
      </>
    );

  return (
    <main className="welcome">
      <div className="welcome-brand">
        <BrandMark />
        <span>KGPractica</span>
      </div>
      <h1>Finish setting up {course.title}</h1>
      <p className="welcome-lead">
        Every course now needs your details and your own copy on GitHub, so your trainer can see
        your work. This needs the internet once; learning works offline after it.
      </p>
      <Stepper steps={SETUP_STEPS} current={needsDetails ? 1 : signedIn ? 4 : 2} />
      <section className="card setup-card" aria-label="Finish setup">
        {body}
      </section>
      <div className="btn-row">
        <Button variant="ghost" onClick={onOtherCourse}>
          Use another course
        </Button>
      </div>
    </main>
  );
}
