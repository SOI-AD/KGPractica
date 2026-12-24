import { useEffect, useState } from "react";
import { checkpointFocusOwner, recordFocus, setCheckpointLock } from "../../ipc/commands";

/** How the checkpoint window is held: full screen and on top, or not available here. */
export type LockState = "locking" | "locked" | "unavailable";

/** How long a lost focus must last before it counts, so the switch to full screen doesn't. */
export const AWAY_GRACE_MS = 250;
const REPEAT_MS = 800;
/** How long a Windows pop-up (Start, a notification, a warning) may hold the focus uncounted. */
export const SYSTEM_GRACE_MS = 5000;
const SYSTEM_POLL_MS = 500;

/**
 * Proctored checkpoint mode (ADR-0030). While an attempt is open, the window goes full screen,
 * stays on top and can't be minimised. The app bar and links out are hidden. Copy, paste,
 * native drag-and-drop transfers, the context menu, and reload, print, save and developer-tool shortcuts are
 * blocked. Switching away hides the question. A short pop-up from Windows itself (Start, a
 * notification, a warning) is not counted (ADR-0049).
 *
 * This deters casual cheating; it cannot prevent it (AGENTS invariant 7). Alt+Tab, the Windows key
 * and other devices still work. Leaving is observed and sealed for the trainer, never punished
 * here (ADR-0014).
 */
export function useFocusGuard(contentId: string, moduleId: string, id: number) {
  const [away, setAway] = useState(false);
  const [count, setCount] = useState(0);
  /** Times the learner left the window, and actions that were stopped, counted apart. */
  const [left, setLeft] = useState(0);
  const [stopped, setStopped] = useState(0);
  const [message, setMessage] = useState("");
  const [mode, setMode] = useState("Checking review status");
  const [lock, setLock] = useState<LockState>("locking");
  /** Windows itself has the focus for now; the questions are hidden but nothing is counted. */
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    let outside = false;
    let live = true;
    let failed = false;
    let lockReported = false;
    let last = -Infinity;
    let pending: ReturnType<typeof setTimeout> | undefined;
    let systemPoll: ReturnType<typeof setInterval> | undefined;
    let systemSince = 0;
    const root = document.documentElement;
    root.dataset.checkpoint = "locked";

    function report(action: string) {
      void recordFocus(contentId, moduleId, id, action)
        .then((ok) => {
          if (live && !failed) setMode(ok ? "Encrypted review" : "Local only");
        })
        .catch(() => {
          failed = true;
          if (live) setMode("Review log unavailable");
        });
    }

    /** Full screen and on top; again after every return, in case the learner left full screen. */
    function holdWindow() {
      setCheckpointLock(true).then(
        (full) => {
          if (!live) return;
          setLock(full ? "locked" : "unavailable");
          if (!full && !lockReported) {
            lockReported = true;
            report("lock_unavailable");
          }
        },
        () => {
          if (!live) return;
          setLock("unavailable");
          if (!lockReported) {
            lockReported = true;
            report("lock_unavailable");
          }
        },
      );
    }

    function change(next: boolean) {
      if (outside === next) return;
      outside = next;
      setAway(next);
      if (next) {
        setCount((n) => n + 1);
        setLeft((n) => n + 1);
      }
      setMessage(next ? "" : "Welcome back. Your answers are as you left them.");
      report(next ? "away" : "returned");
      if (!next) holdWindow();
    }
    const isAway = () => document.hidden || !document.hasFocus();
    const owner = () => checkpointFocusOwner().catch(() => "unknown" as const);

    function endSystem() {
      clearInterval(systemPoll);
      systemPoll = undefined;
      setPaused(false);
    }
    /**
     * Windows showed something on top (ADR-0049). It isn't counted if the learner is back within
     * SYSTEM_GRACE_MS and no other program took the focus meanwhile; Start and Search can open
     * programs and show web answers, so they are free only for a moment.
     */
    function startSystem() {
      if (systemPoll !== undefined) return;
      systemSince = performance.now();
      setPaused(true);
      setMessage("");
      systemPoll = setInterval(() => {
        if (!isAway()) {
          endSystem();
          setMessage("That wasn't counted.");
          holdWindow();
          return;
        }
        if (performance.now() - systemSince >= SYSTEM_GRACE_MS) {
          endSystem();
          change(true);
          return;
        }
        void owner().then((now) => {
          if (live && systemPoll !== undefined && now !== "system" && now !== "app" && isAway()) {
            endSystem();
            change(true);
          }
        });
      }, SYSTEM_POLL_MS);
    }
    /** After the focus has been gone a moment: back already, a Windows pop-up, or leaving. */
    function decide() {
      if (!isAway()) {
        change(false);
        return;
      }
      if (outside) return;
      void owner().then((now) => {
        if (!live) return;
        if (!isAway()) change(false);
        else if (now === "system" && !document.hidden) startSystem();
        else change(true);
      });
    }
    /** Counts a lost focus only if it lasts, so the move to full screen isn't an interruption. */
    function checkSoon() {
      clearTimeout(pending);
      pending = setTimeout(decide, AWAY_GRACE_MS);
    }
    const blur = () => checkSoon();
    const focus = () => {
      clearTimeout(pending);
      if (systemPoll !== undefined) {
        endSystem();
        setMessage("That wasn't counted.");
        holdWindow();
      }
      change(isAway());
    };
    const visibility = () => (document.hidden ? change(true) : checkSoon());

    function blocked(action: "clipboard" | "drop" | "shortcut", text: string) {
      if (performance.now() - last < REPEAT_MS) return;
      last = performance.now();
      setMessage(text);
      setCount((n) => n + 1);
      setStopped((n) => n + 1);
      report(action);
    }
    function block(e: Event) {
      e.preventDefault();
      e.stopImmediatePropagation();
      blocked(
        e.type === "drop" ? "drop" : "clipboard",
        e.type === "drop"
          ? "Dropping in files doesn't work during the checkpoint."
          : "Copy and paste don't work during the checkpoint.",
      );
    }
    function key(e: KeyboardEvent) {
      if (!blockedShortcut(e)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      blocked("shortcut", "That shortcut doesn't work during the checkpoint.");
    }
    const menu = (e: Event) => e.preventDefault();
    const dragover = (e: Event) => e.preventDefault();

    const transfers = ["copy", "cut", "paste", "drop"];
    report("entered");
    holdWindow();
    window.addEventListener("blur", blur);
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("keydown", key, true);
    window.addEventListener("contextmenu", menu, true);
    window.addEventListener("dragover", dragover, true);
    transfers.forEach((t) => window.addEventListener(t, block, true));
    return () => {
      live = false;
      clearTimeout(pending);
      clearInterval(systemPoll);
      delete root.dataset.checkpoint;
      void setCheckpointLock(false).catch(() => undefined);
      report("leaving");
      window.removeEventListener("blur", blur);
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("contextmenu", menu, true);
      window.removeEventListener("dragover", dragover, true);
      transfers.forEach((t) => window.removeEventListener(t, block, true));
    };
  }, [contentId, moduleId, id]);
  return { away, paused, count, left, stopped, message, mode, lock };
}

/**
 * Shortcuts that would reload the page (and reset what is on screen), print or save it, or open
 * developer tools. Typing, Tab, arrows and Escape (which closes dialogs) are never blocked.
 */
export function blockedShortcut(
  e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey">,
) {
  const k = e.key.toLowerCase();
  if (k === "f5" || k === "f11" || k === "f12") return true;
  const mod = e.ctrlKey || e.metaKey;
  if (!mod) return false;
  if (["r", "p", "s", "u"].includes(k)) return true;
  return e.shiftKey && ["i", "j", "c"].includes(k);
}
