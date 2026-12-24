import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "./Button";
import { StateView } from "./StateView";

interface Props {
  children: ReactNode;
  /** "page" keeps the app bar working around it; "app" is the last stop before a white window. */
  scope: "page" | "app";
  /** When this changes (a new page), the boundary tries its children again. */
  resetKey?: string;
  /** A safe place to go from a broken page. */
  onHome?: () => void;
}

interface State {
  error: Error | null;
}

/**
 * Catches a screen that fails while drawing, so one broken screen never blanks the whole window
 * (DESIGN §10: every failure has a retry or a safe exit). Saved work lives in the progress
 * database, not on the page, so it is kept; only what was typed and not yet saved can be lost.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error("A screen stopped working", error, info.componentStack);
  }

  override componentDidUpdate(previous: Props) {
    if (this.state.error && previous.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  private retry = () => this.setState({ error: null });

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const page = this.props.scope === "page";
    return (
      <StateView
        kind="error"
        title={page ? "This page stopped working" : "KGPractica stopped working"}
        actions={
          page ? (
            <>
              <Button variant="primary" onClick={this.retry}>
                Try again
              </Button>
              {this.props.onHome && <Button onClick={this.props.onHome}>Go to Home</Button>}
            </>
          ) : (
            <Button variant="primary" onClick={() => window.location.reload()}>
              Reload KGPractica
            </Button>
          )
        }
      >
        <p>
          Everything you saved or submitted is kept.{" "}
          {page
            ? "Try again, or go to another page."
            : "Reload to carry on. If it happens again, tell your trainer what you were doing."}
        </p>
        {error.message && (
          <details className="error-boundary-details">
            <summary>Details</summary>
            <p className="muted">{error.message}</p>
          </details>
        )}
      </StateView>
    );
  }
}
