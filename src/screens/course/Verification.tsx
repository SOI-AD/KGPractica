import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import type { CourseVerification } from "../../ipc/bindings/CourseVerification";
import type { InstalledCourse } from "../../ipc/bindings/InstalledCourse";
import type { VerificationStatus } from "../../ipc/bindings/VerificationStatus";
import { checkCourseSource, getCourseVerification } from "../../ipc/commands";
import { StatusBadge, type Tone } from "../../ui/components/StatusBadge";

/* The verified course catalogue (ADR-0038): a label for exactly the installed commit. */

const LABELS: Record<VerificationStatus, { tone: Tone; text: string }> = {
  verified: { tone: "success", text: "Verified by SOI-AD" },
  withdrawn: { tone: "danger", text: "Withdrawn by SOI-AD" },
  not_verified: { tone: "warning", text: "Not verified" },
  unknown: { tone: "neutral", text: "Verification not checked" },
};

function useVerification(course: InstalledCourse) {
  return useQuery({
    // The commit is part of the key: an update is checked again.
    queryKey: ["course-verification", course.content_id, course.commit_sha],
    queryFn: () => getCourseVerification(course.content_id),
    networkMode: "always",
    retry: false,
  });
}

export function VerificationBadge({ course }: { course: InstalledCourse }) {
  const { data } = useVerification(course);
  if (!data) return null;
  const { tone, text } = LABELS[data.status];
  return <StatusBadge tone={tone}>{text}</StatusBadge>;
}

/** A warning when an owner withdrew this version or nobody reviewed it. Never blocks learning. */
export function VerificationNotice({ course }: { course: InstalledCourse }) {
  const { data } = useVerification(course);
  if (data?.status !== "withdrawn" && data?.status !== "not_verified") return null;
  return (
    <div className="notice notice-warning" role="note">
      {data.status === "withdrawn" ? (
        <p>
          <strong>SOI-AD withdrew this version of the course.</strong> Your progress is safe and you
          can keep learning. Check for updates below, or ask your trainer what to do.
        </p>
      ) : (
        <p>
          <strong>SOI-AD has not reviewed this version of the course.</strong> It may contain
          mistakes. You can keep learning if you trust the person who shared it.
        </p>
      )}
    </div>
  );
}

export function useSourceVerification(url: string, refName: string) {
  return useQuery({
    queryKey: ["source-verification", url, refName],
    queryFn: () => checkCourseSource(url, refName),
    enabled: refName !== "",
    networkMode: "always",
    retry: false,
  });
}

const BEFORE_DOWNLOAD: Record<VerificationStatus, string> = {
  verified: "An SOI-AD owner reviewed and approved this version.",
  withdrawn:
    "SOI-AD approved this version earlier and then withdrew it. Ask your trainer before you use it.",
  not_verified:
    "SOI-AD has not reviewed this version. Use it only if you trust the person who shared it.",
  unknown:
    "KGPractica could not check whether SOI-AD reviewed this version. You can still use it if you trust the person who shared it.",
};

/** The result of the check before a course is downloaded or updated. */
export function SourceVerification({ check }: { check: UseQueryResult<CourseVerification> }) {
  if (check.isPending)
    return (
      <p className="muted" role="status">
        Checking whether SOI-AD reviewed this version…
      </p>
    );
  const status = check.data?.status ?? "unknown";
  const { tone, text } = LABELS[status];
  return (
    <div className={`notice${status === "verified" ? "" : " notice-warning"}`} role="status">
      <p>
        <StatusBadge tone={tone}>{text}</StatusBadge> {BEFORE_DOWNLOAD[status]}
      </p>
    </div>
  );
}
