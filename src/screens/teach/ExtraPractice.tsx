import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { AiProgress } from "../../ipc/bindings/AiProgress";
import type { AiWork } from "../../ipc/bindings/AiWork";
import type { OutlineView } from "../../ipc/bindings/OutlineView";
import { dropPractice } from "../../ipc/commands";
import { SendButton } from "./AiWriterPanel";
import { PRACTICE_STEP } from "./drafts";
import { trySolutions } from "./solutions";
import type { Sender } from "./writer";

/** How often the AI may correct exercises before they are left out. */
const CORRECTIONS = 2;
/** Jobs whose exercises were tried, so that coming back to the page does not repeat it. */
const tried = new Set<string>();

/** What trying the new exercises found; `null` when there is nothing to say. */
export type Proof = "trying" | "failed" | { out: number } | null;

/**
 * After the AI wrote extra exercises, runs each one in the background. What fails goes back to the
 * AI, and what still fails after that is taken out, so students only get exercises that work.
 */
export function useProvePractice(
  id: string,
  mine: AiProgress | null,
  start: (work: AiWork) => void,
): Proof {
  const client = useQueryClient();
  const [proof, setProof] = useState<Proof>(null);
  const work = mine?.work.kind === "practice" ? mine.work : null;
  const round = work?.round ?? 0;
  const done = mine?.state === "done" && mine.saved > 0;
  // Corrections that could not be made leave the exercises as they were.
  const gaveUp = mine?.state === "failed" && round > 0;
  const job = work && mine && (done || gaveUp) ? `${id} ${String(mine.job_started)}` : null;
  const latest = useRef(start);
  useEffect(() => {
    latest.current = start;
  });
  useEffect(() => {
    if (job === null || tried.has(job)) return;
    tried.add(job);
    const stop = new AbortController();
    let ended = false;
    const prove = async () => {
      setProof("trying");
      const { failed } = await trySolutions(id, {
        signal: stop.signal,
        practiceOnly: true,
      });
      stop.signal.throwIfAborted();
      ended = true;
      const wrong = new Map(failed.map((f) => [`${f.module} ${f.task}`, f]));
      if (wrong.size && done && round < CORRECTIONS) {
        setProof(null);
        latest.current({
          kind: "practice",
          round: round + 1,
          solutions: [...wrong.values()].map((f) => ({
            module: f.module,
            task: f.task,
            message: `\`${f.task}\`: ${f.message}`,
          })),
        });
        return;
      }
      if (wrong.size) {
        await dropPractice(id, [...wrong.values()]);
        await client.invalidateQueries({ queryKey: ["outline", id] });
      }
      setProof({ out: wrong.size });
    };
    prove().catch(() => {
      if (!stop.signal.aborted) setProof("failed");
    });
    return () => {
      stop.abort();
      if (!ended) tried.delete(job);
    };
  }, [job, id, done, round, client]);
  return mine?.state === "running" ? null : proof;
}

function proofText(proof: Proof): string {
  if (proof === null) return "";
  if (proof === "trying") return "Trying every new exercise. This takes a moment.";
  if (proof === "failed")
    return "The new exercises could not be tried. Check the course: it tries them again.";
  const out = proof.out
    ? ` ${proof.out === 1 ? "1 exercise" : `${String(proof.out)} exercises`} did not work and ${proof.out === 1 ? "was" : "were"} left out.`
    : "";
  return `Tried: every exercise in the course’s extra practice works.${out}`;
}

/** Extra exercises that KGPractica gives to students who miss a skill (ADR-0058). */
export function ExtraPractice({
  outline,
  sender,
  proof,
}: {
  outline: OutlineView;
  sender: Sender;
  proof: Proof;
}) {
  const { practice_planned: planned, practice_written: written } = outline;
  if (planned === 0) return null;
  const all = written >= planned;
  return (
    <section className="draft-act" aria-labelledby="practice-title">
      <h3 id="practice-title">Extra practice for weak skills</h3>
      <p className="muted">
        When a student misses a skill, KGPractica gives them a new exercise for it, marked
        “Personalized to you”. The AI writes these once, for all students, with about one request
        for each module.{" "}
        {sender.mode === "here"
          ? "Then KGPractica runs every exercise, lets the AI correct what fails, and leaves out what still does not work."
          : "Then check the course: it runs every exercise."}
      </p>
      <p>
        {all
          ? "Every module that can have extra practice has it."
          : `${String(written)} of ${String(planned)} modules have it.`}
      </p>
      <p role="status">{proofText(proof)}</p>
      {!all && sender.mode && proof !== "trying" && (
        <div className="btn-row">
          <SendButton
            sender={sender}
            secondary
            task={{
              label: written ? "Write the rest" : "Write extra practice",
              copy: "Copy the instructions",
              say: PRACTICE_STEP,
              work: { kind: "practice", solutions: [], round: 0 },
            }}
          />
        </div>
      )}
    </section>
  );
}
