import type { AppError } from "../../ipc/bindings/AppError";
import { githubSignInStart } from "../../ipc/commands";
import { StateView } from "../../ui/components/StateView";
import { GitHubConnect } from "../github/GitHubConnect";
import { useGitHubServices } from "../github/services";

/**
 * A Teach page that could not load. An ended GitHub sign-in is renewed right here, with
 * organization access included, so one approval is enough.
 */
export function TeachError({
  title,
  error,
  retry,
}: {
  title: string;
  error: AppError;
  retry: () => void;
}) {
  const services = useGitHubServices();
  if (error.code === "not_connected")
    return (
      <StateView
        kind="error"
        title="Sign in to GitHub again"
        actions={
          <GitHubConnect
            services={{ ...services, start: () => githubSignInStart(true) }}
            onConnected={retry}
          />
        }
      >
        <p>Your GitHub sign-in ended. Your courses and students’ work are safe.</p>
      </StateView>
    );
  return (
    <StateView
      kind="error"
      title={title}
      actions={
        <button className="btn btn-primary" onClick={retry}>
          Try again
        </button>
      }
    >
      <p>{error.message}</p>
    </StateView>
  );
}
