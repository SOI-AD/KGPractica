import { useQuery } from "@tanstack/react-query";
import { useId } from "react";
import type { AiWriter } from "../../ipc/bindings/AiWriter";
import type { DraftSummary } from "../../ipc/bindings/DraftSummary";
import { useDrafts } from "./DraftPage";
import { AiKey } from "./WriteWithAi";
import { WRITERS, WRITER_IDS, useSetWriter, useWriterChoice } from "./writer";
import { getStudentProfile } from "../../ipc/commands";
import { STUDENT_PROFILE_KEY } from "../welcome/AboutYouStep";

export function useIsTeacher(): boolean {
  const me = useQuery({ queryKey: STUDENT_PROFILE_KEY, queryFn: getStudentProfile });
  return me.data?.profile?.role === "teacher";
}

/** Settings → Creating courses: which AI writes, for new courses and for each one (ADR-0053). */
export function CourseWriting() {
  const id = useId();
  const usual = useWriterChoice(null);
  const save = useSetWriter(null);
  const drafts = useDrafts();
  const list = (drafts.data ?? []).filter((d) => d.stage !== "missing");
  return (
    <>
      <section className="card" aria-labelledby={`${id}-title`}>
        <h2 id={`${id}-title`}>AI for creating courses</h2>
        <fieldset className="choices" disabled={!usual.data || save.isPending}>
          <legend>For new courses</legend>
          {([null, ...WRITER_IDS] as const).map((w) => (
            <div key={w ?? "ask"} className="choice">
              <input
                type="radio"
                id={`${id}-${w ?? "ask"}`}
                name={`${id}-usual`}
                checked={usual.data !== undefined && usual.data.usual === w}
                onChange={() => save.mutate(w)}
              />
              <label htmlFor={`${id}-${w ?? "ask"}`}>
                {w ? WRITERS[w].name : "Ask me for each course"}
              </label>
            </div>
          ))}
        </fieldset>
        {list.length > 0 && (
          <>
            <h3>Courses in progress</h3>
            <ul className="writer-list">
              {list.map((d) => (
                <CourseWriter key={d.id} draft={d} />
              ))}
            </ul>
          </>
        )}
        {(usual.isError || save.isError) && (
          <p role="alert">The setting could not be saved or read. Try again.</p>
        )}
        <p role="status" className="muted">
          {save.isSuccess && "Saved."}
        </p>
      </section>
      <AiKey />
    </>
  );
}

function CourseWriter({ draft }: { draft: DraftSummary }) {
  const field = useId();
  const choice = useWriterChoice(draft.id);
  const save = useSetWriter(draft.id);
  return (
    <li>
      <label htmlFor={field}>{draft.title}</label>
      <select
        id={field}
        value={choice.data?.course ?? ""}
        disabled={!choice.data || save.isPending}
        onChange={(e) => save.mutate(e.target.value ? (e.target.value as AiWriter) : null)}
      >
        <option value="">Same as for new courses</option>
        {WRITER_IDS.map((w) => (
          <option key={w} value={w}>
            {WRITERS[w].name}
          </option>
        ))}
      </select>
      {save.isError && <span role="alert">Not saved. Try again.</span>}
    </li>
  );
}
