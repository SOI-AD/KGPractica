import { useEffect, useSyncExternalStore } from "react";
import type { IntegrityNotice } from "../../ipc/bindings/IntegrityNotice";
import type { GitHubServices } from "../github/services";
import { errorText } from "../github/GitHubConnect";

/**
 * Automatic sending (ADR-0027): after each passed level and each finished checkpoint, the
 * learner's work goes to their GitHub fork without a separate button. One send runs at a time;
 * a request during a send runs once more afterwards. A send that can't reach GitHub is kept by
 * the app (a pending sync operation) and retried: when the app starts, and every few minutes.
 */
export type SendState =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "sent"; at: string; notice: IntegrityNotice | null }
  /** Kept on this computer; retried later (no internet, GitHub busy, …). */
  | { kind: "waiting"; reason: string }
  /** Sending needs GitHub sign-in and the course's copy; set up in Profile & GitHub. */
  | { kind: "not_set_up" };

/** A course preview (ADR-0043) sends nothing and says nothing about sending. */
let sendingOff = false;
export function turnSendingOff() {
  sendingOff = true;
}

const RETRY_MS = 3 * 60 * 1000;

interface Course {
  state: SendState;
  running: boolean;
  again: boolean;
  retry: ReturnType<typeof setTimeout> | undefined;
}

const courses = new Map<string, Course>();
const listeners = new Set<() => void>();

function course(contentId: string): Course {
  let c = courses.get(contentId);
  if (!c) {
    c = { state: { kind: "idle" }, running: false, again: false, retry: undefined };
    courses.set(contentId, c);
  }
  return c;
}

function set(contentId: string, state: SendState) {
  course(contentId).state = state;
  for (const l of listeners) l();
}

/** Sends the course's work now, or once more after the send that is running. */
export async function requestSend(contentId: string, services: GitHubServices): Promise<void> {
  if (sendingOff) return;
  const c = course(contentId);
  if (c.running) {
    c.again = true;
    return;
  }
  c.running = true;
  clearTimeout(c.retry);
  try {
    do {
      c.again = false;
      const [github, fork] = await Promise.all([services.status(), services.getFork(contentId)]);
      if (!github.account || !fork) {
        set(contentId, { kind: "not_set_up" });
        return;
      }
      set(contentId, { kind: "sending" });
      try {
        const outcome = await services.submitWork(contentId, () => undefined);
        if (outcome.status === "submitted") {
          set(contentId, {
            kind: "sent",
            at: outcome.record.confirmed_at,
            notice: outcome.notice,
          });
        } else {
          set(contentId, { kind: "waiting", reason: outcome.reason });
          c.retry = setTimeout(() => void requestSend(contentId, services), RETRY_MS);
        }
      } catch (e: unknown) {
        set(contentId, { kind: "waiting", reason: errorText(e) });
        c.retry = setTimeout(() => void requestSend(contentId, services), RETRY_MS);
      }
    } while (c.again);
  } finally {
    c.running = false;
  }
}

/** The send state of one course, for the status line. */
export function useSendState(contentId: string): SendState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => course(contentId).state,
  );
}

/** On opening a course: send anything still waiting from before (an earlier failed send). */
export function useRetryWaitingSend(contentId: string, services: GitHubServices) {
  useEffect(() => {
    let live = true;
    void services
      .submissionStatus(contentId)
      .then((s) => {
        if (live && s.pending) void requestSend(contentId, services);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [contentId, services]);
}

/** For tests: forget every course's state and timers. */
export function resetAutoSubmit() {
  for (const c of courses.values()) clearTimeout(c.retry);
  courses.clear();
  sendingOff = false;
}
