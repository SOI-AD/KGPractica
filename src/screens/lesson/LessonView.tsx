import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ErrorNote } from "../../ui/components/ErrorNote";
import type { ReactNode } from "react";
import type { AppError } from "../../ipc/bindings/AppError";
import type { LessonReading } from "../../ipc/bindings/LessonReading";
import { LessonContext } from "../../markdown/context";
import type { LessonContextValue } from "../../markdown/context";
import { LessonMarkdown } from "../../markdown/LessonMarkdown";
import { Button } from "../../ui/components/Button";
import { ArrowLeftIcon, ArrowRightIcon, CheckCircleIcon, CheckIcon } from "../../ui/icons";
import { lessonSections } from "./sections";

const VIEW_KEY = "lesson-view";

/** The scrolling container of the shell, where the lesson's scroll position lives. */
function scroller(el: HTMLElement | null): HTMLElement | null {
  return el?.closest<HTMLElement>(".app-main") ?? null;
}

/**
 * A lesson, one section at a time or as a whole (ADR-0039). The learner's place and ticks are
 * reported through `onChange`; they are personal and never change progress.
 */
export function LessonView({
  markdown,
  title,
  reading,
  context,
  header,
  end,
  saveError,
  onChange,
}: {
  markdown: string;
  title: string;
  reading: LessonReading | undefined;
  context: Omit<LessonContextValue, "onOpenHeading">;
  header: ReactNode;
  /** Shown after the last section: practice, and the lessons before and after. */
  /** What follows the last section; told whether the lesson is marked complete. */
  end: (completed: boolean) => ReactNode;
  saveError: AppError | null;
  onChange: (reading: LessonReading) => void;
}) {
  const { contentId, moduleId } = context;
  const sections = useMemo(() => lessonSections(markdown, title), [markdown, title]);
  const many = sections.length > 1;
  const [full, setFull] = useState(() => localStorage.getItem(VIEW_KEY) === "full");
  const [place, setPlace] = useState(() => ({
    // A finished lesson opens at the start again, for revision.
    index: reading?.completed
      ? 0
      : Math.max(
          0,
          sections.findIndex((s) => s.id === reading?.last_section),
        ),
    back: false,
    // Only a page the learner turns slides in; opening the lesson shows it at rest (F34).
    turned: false,
  }));
  const whole = full || !many;
  const index = Math.min(place.index, sections.length - 1);
  const section = sections[index];
  const last = whole || index === sections.length - 1;
  const completed = reading?.completed ?? false;
  const finished = useMemo(() => {
    const saved = new Set(reading?.sections);
    return new Set(sections.filter((s) => saved.has(s.id)).map((s) => s.id));
  }, [reading, sections]);
  const doneCount = completed ? sections.length : finished.size;

  const articleRef = useRef<HTMLElement>(null);
  const sectionRef = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const anchor = useRef<string | null>(null);

  const save = useCallback(
    (at: number, done: Iterable<string>, complete: boolean) =>
      onChange({
        module_id: moduleId,
        sections: [...new Set(done)],
        section_count: sections.length,
        last_section: sections[at]?.id ?? null,
        completed: complete,
      }),
    [moduleId, onChange, sections],
  );

  const open = useCallback(
    (to: number, finishCurrent = false) => {
      if (to < 0 || to >= sections.length || to === index) return;
      moved.current = true;
      setPlace({ index: to, back: to < index, turned: true });
      const done = new Set(finished);
      if (finishCurrent && section) done.add(section.id);
      save(to, done, completed);
    },
    [completed, finished, index, save, section, sections.length],
  );

  // Keep the scroll position while moving between the lesson and its levels (session only).
  const scrollKey = `lesson-scroll:${contentId}:${moduleId}:${whole ? "full" : (section?.id ?? "")}`;
  useLayoutEffect(() => {
    const el = scroller(articleRef.current);
    if (!moved.current) {
      if (el) el.scrollTop = Number(sessionStorage.getItem(scrollKey) ?? 0);
      return;
    }
    if (el) el.scrollTop = 0;
    if (anchor.current) {
      document.getElementById(anchor.current)?.scrollIntoView();
      anchor.current = null;
    }
    sectionRef.current?.focus({ preventScroll: true });
  }, [scrollKey]);
  useEffect(() => {
    const el = scroller(articleRef.current);
    if (!el) return;
    const remember = () => sessionStorage.setItem(scrollKey, String(el.scrollTop));
    el.addEventListener("scroll", remember, { passive: true });
    return () => el.removeEventListener("scroll", remember);
  }, [scrollKey]);

  // Arrow keys turn the page, but only when nothing that uses them itself has the focus.
  useEffect(() => {
    if (whole) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const at = e.target instanceof Element ? e.target : null;
      const free =
        at === document.body || at === sectionRef.current || !!at?.closest("[data-section-nav]");
      if (!free) return;
      if (e.key === "ArrowRight") open(index + 1, true);
      else if (e.key === "ArrowLeft") open(index - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, open, whole]);

  const lessonContext = useMemo<LessonContextValue>(
    () => ({
      ...context,
      onOpenHeading: (id) => {
        const target = document.getElementById(id);
        if (target) {
          target.scrollIntoView();
          return;
        }
        const to = sections.findIndex((s) => s.headings.some((h) => h.id === id));
        if (to < 0) return;
        anchor.current = sections[to]?.id === id ? null : id;
        open(to);
      },
    }),
    [context, open, sections],
  );

  const toggle = () => {
    const next = !full;
    localStorage.setItem(VIEW_KEY, next ? "full" : "sections");
    moved.current = true;
    setFull(next);
  };
  const complete = () => {
    const done = new Set(finished);
    if (!whole && section) done.add(section.id);
    save(index, done, true);
  };
  const toc = sections.flatMap((s) => s.headings);

  return (
    <div className="lesson-layout">
      <article ref={articleRef} className="lesson" aria-labelledby="lesson-title">
        {header}
        {many && (
          <div className="section-bar">
            {/* The one way to see and pick sections: printed cells you can press (F35, F45). */}
            {!whole && (
              <nav className="section-cells" aria-label="Sections" data-section-nav="">
                <ol>
                  {sections.map((s, i) => {
                    const done = completed || finished.has(s.id);
                    return (
                      <li key={s.id}>
                        <button
                          type="button"
                          title={s.title}
                          className={done ? "is-done" : undefined}
                          aria-current={i === index ? "step" : undefined}
                          onClick={() => open(i)}
                        >
                          <span aria-hidden="true">{done ? <CheckIcon /> : i + 1}</span>
                          <span className="visually-hidden">
                            {`Section ${String(i + 1)}: ${s.title}${done ? ", read" : ""}`}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
                <span className="section-cells-text">
                  Section {index + 1} of {sections.length}
                  <span className="muted"> · {doneCount} read</span>
                </span>
              </nav>
            )}
            <Button variant="ghost" onClick={toggle}>
              {full ? "Show one section at a time" : "Show full lesson"}
            </Button>
          </div>
        )}
        <LessonContext.Provider value={lessonContext}>
          {whole ? (
            <LessonMarkdown key="full" markdown={markdown} />
          ) : (
            section && (
              <div
                key={section.id}
                ref={sectionRef}
                className={`lesson-section${place.turned ? " is-turned" : ""}${place.back ? " is-back" : ""}`}
                role="group"
                aria-label={`Section ${String(index + 1)} of ${String(sections.length)}: ${section.title}`}
                tabIndex={-1}
              >
                <LessonMarkdown markdown={section.markdown} before={section.before} />
              </div>
            )
          )}
        </LessonContext.Provider>
        <div className="section-nav" data-section-nav="">
          {!whole && index > 0 && (
            <Button
              variant="secondary"
              aria-keyshortcuts="ArrowLeft"
              onClick={() => open(index - 1)}
            >
              <ArrowLeftIcon /> Back
            </Button>
          )}
          {!last && (
            <Button
              variant="primary"
              className="section-next"
              aria-keyshortcuts="ArrowRight"
              onClick={() => open(index + 1, true)}
            >
              Next <ArrowRightIcon />
            </Button>
          )}
          {!whole && index === 0 && !last && (
            <p className="muted section-keys">
              The left and right arrow keys also move between sections.
            </p>
          )}
          {last && !completed && (
            <Button variant="primary" className="section-next" onClick={complete}>
              <CheckIcon /> Mark lesson as complete
            </Button>
          )}
          {last && completed && (
            <p className="lesson-done section-next" role="status">
              <CheckCircleIcon /> Lesson complete
              <Button variant="ghost" onClick={() => save(index, finished, false)}>
                Undo
              </Button>
            </p>
          )}
        </div>
        {saveError && (
          <ErrorNote error={saveError}>
            Your place in this lesson wasn&apos;t saved. It is saved again when you move on.
          </ErrorNote>
        )}
        {last && end(completed)}
      </article>
      {whole && toc.length > 1 && (
        <nav className="toc" aria-label="On this page">
          <p className="toc-title">On this page</p>
          <ul>
            {toc.map((entry) => (
              <li key={entry.id} className={entry.depth === 3 ? "toc-sub" : undefined}>
                <a
                  href={`#${entry.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    document.getElementById(entry.id)?.scrollIntoView();
                  }}
                >
                  {entry.text}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
  );
}
