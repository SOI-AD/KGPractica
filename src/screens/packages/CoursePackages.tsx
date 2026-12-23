import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ErrorNote } from "../../ui/components/ErrorNote";
import { useEffect, useRef, useState } from "react";
import { describeError } from "../../app/errors";
import { assetUrl } from "../../content/assetUrl";
import type { AppError } from "../../ipc/bindings/AppError";
import type { PackagesProgress } from "../../ipc/bindings/PackagesProgress";
import type { PackagesStatus } from "../../ipc/bindings/PackagesStatus";
import { getCoursePackages, installCoursePackages } from "../../ipc/commands";
import { setPythonPackages } from "../../runtime/runtimes";
import { Button } from "../../ui/components/Button";

export const coursePackagesKey = (contentId: string) => ["course-packages", contentId] as const;

/**
 * The course's Python packages (ADR-0023). When they are ready, Python loads them before any
 * code runs; switching courses switches packages.
 */
export function useCoursePackages(contentId: string) {
  const status = useQuery<PackagesStatus, AppError>({
    queryKey: coursePackagesKey(contentId),
    queryFn: () => getCoursePackages(contentId),
  });
  const files = status.data?.ready ? status.data.packages.map((p) => p.file) : [];
  const key = files.join("\n");
  useEffect(() => {
    setPythonPackages(
      key === "" ? [] : key.split("\n").map((f) => assetUrl("_packages", `${contentId}/${f}`)),
    );
  }, [contentId, key]);
  return status;
}

function progressText(p: PackagesProgress): string {
  switch (p.stage) {
    case "checking":
      return "Checking the package list…";
    case "downloading":
      return `Downloading ${p.name} (${String(p.index)} of ${String(p.count)})…`;
    case "done":
      return "Done.";
  }
}

/**
 * Downloads the course's packages. `auto` starts at once, for course setup, where the learner
 * has already asked to download the course. Otherwise the learner presses the button.
 */
export function GetPackages({
  contentId,
  auto = false,
  onDone,
}: {
  contentId: string;
  auto?: boolean;
  onDone?: () => void;
}) {
  const queryClient = useQueryClient();
  const [progress, setProgress] = useState<PackagesProgress | null>(null);
  const install = useMutation<PackagesStatus, AppError>({
    mutationFn: () => installCoursePackages(contentId, setProgress),
    onSuccess: (status) => {
      queryClient.setQueryData(coursePackagesKey(contentId), status);
      onDone?.();
    },
  });
  const started = useRef(false);
  useEffect(() => {
    if (auto && !started.current) {
      started.current = true;
      install.mutate();
    }
  }, [auto, install]);

  return (
    <div className="get-packages">
      {install.isPending && (
        <p role="status">{progress ? progressText(progress) : "Starting the download…"}</p>
      )}
      {install.isError && (
        <ErrorNote error={install.error}>The packages could not be downloaded.</ErrorNote>
      )}
      {!install.isPending && (
        <Button variant="primary" onClick={() => install.mutate()}>
          {install.isError ? "Try again" : "Download the packages"}
        </Button>
      )}
    </div>
  );
}

/** Shown in the app when the course needs packages that aren't downloaded yet. */
export function CoursePackagesNotice({ contentId }: { contentId: string }) {
  const status = useCoursePackages(contentId);
  if (!status.data || !status.data.needed || status.data.ready) {
    if (status.isError) {
      return (
        <section className="card notice-card" aria-label="Python packages for this course">
          <p role="alert">{describeError(status.error)}</p>
        </section>
      );
    }
    return null;
  }
  const earlier = status.data.packages.length > 0;
  return (
    <section className="card notice-card" aria-labelledby="packages-title">
      <h2 id="packages-title">
        {earlier
          ? "This course's Python packages changed"
          : "This course uses extra Python packages"}
      </h2>
      <p>
        Download them once so the course&apos;s code can run. They come from PyPI, the Python
        package site, and are checked before use. Everything else works without them.
      </p>
      <GetPackages contentId={contentId} />
    </section>
  );
}

/**
 * The setup step after the GitHub copy: downloads the packages, or moves straight on when the
 * course has none. The learner can skip it and download later.
 */
export function PackagesSetupStep({
  contentId,
  title,
  onDone,
}: {
  contentId: string;
  title: string;
  onDone: () => void;
}) {
  const status = useQuery<PackagesStatus, AppError>({
    queryKey: coursePackagesKey(contentId),
    queryFn: () => getCoursePackages(contentId),
  });
  const skip = !!status.data && (!status.data.needed || status.data.ready);
  // Once only, however often the parent re-renders.
  const finished = useRef(false);
  const finish = () => {
    if (finished.current) return;
    finished.current = true;
    onDone();
  };
  useEffect(() => {
    if (skip && !finished.current) {
      finished.current = true;
      onDone();
    }
  }, [skip, onDone]);
  if (status.isPending || skip) return <p role="status">Finishing setup…</p>;
  return (
    <section className="card setup-card" aria-labelledby="packages-step-title">
      <h2 id="packages-step-title">Getting the Python packages {title} uses</h2>
      {status.isError ? (
        <p role="alert">{describeError(status.error)}</p>
      ) : (
        <GetPackages contentId={contentId} auto onDone={finish} />
      )}
      <Button variant="ghost" onClick={finish}>
        Do this later
      </Button>
    </section>
  );
}
