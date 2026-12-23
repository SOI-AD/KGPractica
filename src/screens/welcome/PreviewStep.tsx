import { useId, useState } from "react";
import type { CoursePreview } from "../../ipc/bindings/CoursePreview";
import { Button } from "../../ui/components/Button";
import { CourseCover } from "../../ui/components/CourseCover";
import { StatusBadge } from "../../ui/components/StatusBadge";
import { GitHubIcon } from "../../ui/icons";
import { SourceVerification, useSourceVerification } from "../course/Verification";

function defaultRef(preview: CoursePreview): string {
  return preview.tags[0] ?? preview.default_branch ?? preview.branches[0] ?? "";
}

/** "flask-from-zero-course" → "Flask from zero": the course's title isn't known until download. */
export function repoTitle(repo: string): string {
  const words = repo
    .replace(/[-_]+/g, " ")
    .replace(/ course$/i, "")
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** One radio card in a setup choice (a course version, or who uses this computer). */
export function VersionOption({
  name,
  value,
  checked,
  onSelect,
  label,
  badge,
  hint,
}: {
  name: string;
  value: string;
  checked: boolean;
  onSelect: () => void;
  label: string;
  badge?: string;
  hint?: string;
}) {
  return (
    <label className={`version-option${checked ? " is-selected" : ""}`}>
      <input type="radio" name={name} value={value} checked={checked} onChange={onSelect} />
      <span className="version-text">
        <span className="version-name">
          {label}
          {/* Read as "(newest)"; shown as a badge. */}
          {badge && " "}
          {badge && <span className="visually-hidden">({badge.toLowerCase()})</span>}
        </span>
        {hint && <span className="version-hint">{hint}</span>}
      </span>
      {badge && (
        <span className="version-badge" aria-hidden="true">
          {badge}
        </span>
      )}
    </label>
  );
}

export function PreviewStep({
  preview,
  error,
  onBack,
  onInstall,
  forkOwner,
}: {
  preview: CoursePreview;
  /** The signed-in GitHub login; the fork is created under it (ADR-0019). */
  forkOwner?: string;
  error: string | null;
  onBack: () => void;
  onInstall: (refName: string) => void;
}) {
  const [refName, setRefName] = useState(() => defaultRef(preview));
  const name = useId();
  const verification = useSourceVerification(preview.url, refName);
  const verified = verification.data?.status === "verified";
  const recommended = preview.tags[0];
  const title = repoTitle(preview.repo);
  // Work-in-progress versions. Shown openly only when the course has no tested versions.
  const branches = preview.branches.map((branch) => (
    <VersionOption
      key={`branch-${branch}`}
      name={name}
      value={branch}
      checked={refName === branch}
      onSelect={() => setRefName(branch)}
      label={`Working version ${branch}`}
      hint={
        branch === preview.default_branch
          ? "The main line: may change at any time"
          : "Still being written"
      }
    />
  ));

  return (
    <section className="card course-review" aria-labelledby={`${name}-title`}>
      <header className="review-head">
        <CourseCover id={preview.url} title={title} className="review-cover" />
        <div>
          <p className="review-eyebrow">Course found</p>
          <h2 id={`${name}-title`}>{title}</h2>
          <p className="review-meta">
            Shared by <strong>{preview.owner}</strong> <StatusBadge tone="info">Public</StatusBadge>
          </p>
          <p className="review-url mono">{preview.url.replace(/^https:\/\//, "")}</p>
        </div>
      </header>

      <fieldset className="version-picker">
        <legend>Choose a version</legend>
        {preview.tags.length > 0 && (
          <p className="muted">Pick the newest unless your trainer names another.</p>
        )}
        <div className="version-list">
          {preview.tags.map((tag) => (
            <VersionOption
              key={`tag-${tag}`}
              name={name}
              value={tag}
              checked={refName === tag}
              onSelect={() => setRefName(tag)}
              label={`Version ${tag}`}
              {...(tag === recommended
                ? { badge: "Newest", hint: "Released by your trainer" }
                : { hint: "An earlier release" })}
            />
          ))}
          {preview.tags.length === 0 && branches}
        </div>
        {preview.tags.length > 0 && preview.branches.length > 0 && (
          <details className="tech-details">
            <summary>Other versions (only if your trainer asks)</summary>
            <div className="version-list">{branches}</div>
          </details>
        )}
      </fieldset>

      <SourceVerification check={verification} />

      {forkOwner && (
        <div className="notice fork-notice" role="note" aria-label="Your copy on GitHub">
          <span className="fork-icon" aria-hidden="true">
            <GitHubIcon />
          </span>
          <div>
            <p className="fork-title">
              <strong>Your copy on GitHub.</strong> KGPractica makes your own copy of this course on
              your account, @{forkOwner}. <StatusBadge tone="info">Public</StatusBadge>
            </p>
            <ul className="fork-facts">
              <li>Your work is sent there after each passed level and finished checkpoint.</li>
              <li>Anyone can see the course and your progress summary.</li>
              <li>
                Your name and answers are public too, unless your trainer turns on encryption.
              </li>
              <li>
                Your register number is always public: it is part of your copy&apos;s name, even
                with encryption.
              </li>
            </ul>
          </div>
        </div>
      )}

      {error && (
        <p className="field-error" role="alert">
          ✕ {error}
        </p>
      )}
      <div className="review-actions">
        <Button variant="ghost" onClick={onBack}>
          Back
        </Button>
        <Button variant="primary" onClick={() => onInstall(refName)} disabled={refName === ""}>
          {verified || verification.isPending ? "Download and set up" : "Download anyway"}
        </Button>
      </div>
    </section>
  );
}
