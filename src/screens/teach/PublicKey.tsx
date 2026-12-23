import { useState } from "react";
import type { KeyPublication } from "../../ipc/bindings/KeyPublication";
import { CheckIcon } from "../../ui/icons";

/** The trainer's public key, shown as soon as they are signed in, with a copy button. */
export function PublicKey({
  id,
  recipient,
  pending,
  retry,
  copy = (text: string) => navigator.clipboard.writeText(text),
  publication,
}: {
  id: number;
  recipient: string | null;
  pending: boolean;
  retry: () => void;
  copy?: (text: string) => Promise<void>;
  /** Whether course owners can find this key by GitHub username (ADR-0034). */
  publication?: {
    status: KeyPublication | undefined;
    publishing: boolean;
    error: string | null;
    publish: () => void;
  };
}) {
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <section className="public-key" aria-labelledby="public-key-title">
      <h2 id="public-key-title">Your public key</h2>
      {recipient ? (
        <>
          <div className="public-key-row">
            <code className="recipient">{recipient}</code>
            <button
              className="btn btn-secondary"
              onClick={() =>
                void copy(recipient).then(
                  () => setCopied("copied"),
                  () => setCopied("failed"),
                )
              }
            >
              Copy
            </button>
          </div>
          <p className="muted">
            Course owners add it to share students’ work with you. It is safe to share. GitHub ID{" "}
            {id}.
          </p>
          {publication &&
            (publication.status?.published ? (
              <p className="find-me is-on">
                <CheckIcon /> Course owners can find you as{" "}
                <strong>@{publication.status.login}</strong> and share courses with you.
              </p>
            ) : (
              <div className="find-me">
                <button
                  className="btn btn-primary"
                  disabled={publication.publishing}
                  onClick={publication.publish}
                >
                  {publication.publishing ? "Publishing…" : "Let course owners find me"}
                </button>
                <span className="muted">
                  Publishes this public key on your GitHub as kgpractica-keys, so owners can share a
                  course with your username.
                </span>
                {publication.error && <span role="alert">{publication.error}</span>}
              </div>
            ))}
          <p role="status">
            {copied === "copied"
              ? "Copied."
              : copied === "failed"
                ? "Could not copy. Select the key and copy it yourself."
                : ""}
          </p>
        </>
      ) : pending ? (
        <p role="status">Preparing your key…</p>
      ) : (
        <>
          <p role="alert">
            Your key is not available. Unlock this device’s password store, then try again.
          </p>
          <button className="btn btn-secondary" onClick={retry}>
            Try again
          </button>
        </>
      )}
    </section>
  );
}
