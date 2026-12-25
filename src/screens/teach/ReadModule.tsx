import { useQuery } from "@tanstack/react-query";
import type { AppError } from "../../ipc/bindings/AppError";
import type { OutlineModule } from "../../ipc/bindings/OutlineModule";
import { getDraftLesson } from "../../ipc/commands";
import { LessonContext } from "../../markdown/context";
import { LessonMarkdown } from "../../markdown/LessonMarkdown";
import { Button } from "../../ui/components/Button";
import { Dialog } from "../../ui/components/Dialog";
import { StateView } from "../../ui/components/StateView";

/** The files of a lesson are only served once a course is opened, so their places are named. */
export function withoutFiles(markdown: string): string {
  return markdown
    .replace(/^!\[([^\]]*)\]\([^)]*\)\s*$/gm, (_, alt: string) => `> Picture: ${alt}`)
    .replace(
      /^:{2,3}(image|video|video-embed|animation|interactive)\b.*$/gm,
      "> Something to see or try is here. You find it in the preview.",
    );
}

/** One written module to read before the whole course can be previewed (critique F10). */
export function ReadModule({
  id,
  module,
  onClose,
  onChange,
}: {
  id: string;
  module: OutlineModule;
  onClose: () => void;
  onChange?: (() => void) | undefined;
}) {
  const lesson = useQuery<string, AppError>({
    queryKey: ["draft-lesson", id, module.id],
    queryFn: () => getDraftLesson(id, module.id),
    networkMode: "always",
    gcTime: 0,
    retry: false,
  });
  return (
    <Dialog
      title={module.title}
      onCancel={onClose}
      actions={
        <>
          <Button data-autofocus onClick={onClose}>
            Close
          </Button>
          {onChange && <Button onClick={onChange}>Change this module</Button>}
        </>
      }
    >
      {lesson.isPending && <StateView kind="loading" title="Reading the lesson…" />}
      {lesson.isError && <p role="alert">{lesson.error.message}</p>}
      {lesson.data !== undefined && (
        // A long lesson scrolls here, also with the keyboard.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        <div className="module-read" role="region" aria-label="Lesson" tabIndex={0}>
          <LessonContext
            value={{
              contentId: id,
              moduleId: module.id,
              lessonFiles: {},
              onOpenModule: () => undefined,
            }}
          >
            <LessonMarkdown markdown={withoutFiles(lesson.data)} />
          </LessonContext>
          <h3>Tasks</h3>
          <ol>
            {module.levels.map((level, i) => (
              <li key={i}>{level}</li>
            ))}
          </ol>
        </div>
      )}
      <p className="muted">
        This is the text only. You can try the tasks in the preview, once every module is written.
      </p>
    </Dialog>
  );
}
