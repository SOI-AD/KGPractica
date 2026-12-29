import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { AiProgram } from "../../ipc/bindings/AiProgram";
import type { AiWork } from "../../ipc/bindings/AiWork";
import type { AiWriter } from "../../ipc/bindings/AiWriter";
import type { AiWriterChoice } from "../../ipc/bindings/AiWriterChoice";
import type { AppError } from "../../ipc/bindings/AppError";
import type { DraftSummary } from "../../ipc/bindings/DraftSummary";
import { getAiWriter, listAiPrograms, openAiProgram, setAiWriter } from "../../ipc/commands";

/** Who can write a course (ADR-0053), in the order they are offered. */
export const WRITERS: Record<
  AiWriter,
  { name: string; about: string; sent: string; get?: string }
> = {
  gemini: {
    name: "Gemini",
    about:
      "The easiest to start with. Google’s AI writes the course here, with no other window. You need a key; a free one works.",
    sent: "KGPractica sends this lesson plan, and later the course itself, to Google. With a free key, Google may use what you send to improve its products.",
  },
  claude_code: {
    name: "Claude Code",
    about:
      "A program from Anthropic. It opens in its own text window and writes the course there. You need a paid Claude plan.",
    sent: "Claude Code reads this course’s folder and sends what it reads to Anthropic, under your own plan.",
    get: "https://code.claude.com/docs/en/setup",
  },
  codex: {
    name: "Codex",
    about:
      "A program from OpenAI. It opens in its own text window and writes the course there. You need a ChatGPT plan that includes it.",
    sent: "Codex reads this course’s folder and sends what it reads to OpenAI, under your own plan.",
    get: "https://learn.chatgpt.com/docs/codex/cli",
  },
  other: {
    name: "Another AI tool",
    about:
      "KGPractica gives you the instructions. You paste them into a tool that can write files.",
    sent: "Your AI tool reads this course’s folder and sends what it reads to the company that runs it.",
  },
};
export const WRITER_IDS = Object.keys(WRITERS) as AiWriter[];

export const isProgram = (w: AiWriter | null): w is AiProgram =>
  w === "claude_code" || w === "codex";

/** The programs on this computer. The teacher may install one and come back. */
export function usePrograms() {
  return useQuery<AiProgram[], AppError>({
    queryKey: ["ai-programs"],
    queryFn: listAiPrograms,
    networkMode: "always",
    refetchOnWindowFocus: "always",
    retry: false,
  });
}

const choiceKey = (id: string | null) => ["ai-writer", id ?? ""] as const;

/** Who writes course `id`, or with `null` who usually does. */
export function useWriterChoice(id: string | null) {
  return useQuery<AiWriterChoice, AppError>({
    queryKey: choiceKey(id),
    queryFn: () => getAiWriter(id),
    networkMode: "always",
    retry: false,
  });
}

export function useSetWriter(id: string | null) {
  const client = useQueryClient();
  return useMutation<AiWriterChoice, AppError, AiWriter | null>({
    mutationFn: (writer) => setAiWriter(id, writer),
    networkMode: "always",
    onSuccess: (data) => {
      client.setQueryData(choiceKey(id), data);
      // The usual choice also decides for courses without their own.
      if (id === null) return client.invalidateQueries({ queryKey: ["ai-writer"] });
    },
  });
}

/** One thing to ask of the AI, in the words of each way to ask it. */
export interface Task {
  /** What happens, such as "Write the outline". */
  label: string;
  /** "Send this change to Codex", not "in Codex". */
  to?: boolean;
  /** For Gemini, when it reads better inside KGPractica. */
  here?: string | undefined;
  /** The button that copies the instructions. */
  copy: string;
  /** What to say to a program or another tool. */
  say: string;
  /** What KGPractica's own writer does. */
  work: AiWork;
}

/** Work that was given to a program or tool outside KGPractica, which sees nothing of it. */
export interface HandOff {
  writer: AiWriter;
  /** The program was opened; otherwise the teacher opens the tool. */
  opened: boolean;
  /** The program got the instructions as its first message, so nothing has to be pasted. */
  given: boolean;
  copied: boolean;
  text: string;
  /** A change or correction, which does not move the course to a new stage. */
  change: boolean;
  /** All that is left, so one finished module is not the end of it. */
  all: boolean;
  before: Pick<DraftSummary, "stage" | "modules_written" | "modules_planned">;
}

/** The work that was handed over is written. A module counts once its last file is there. */
export function hasArrived(work: HandOff, now: DraftSummary): boolean {
  if (work.all) return now.stage === "course";
  return (
    work.before.stage !== now.stage ||
    work.before.modules_written !== now.modules_written ||
    work.before.modules_planned !== now.modules_planned
  );
}

const handOffKey = (id: string) => ["hand-off", id] as const;

/** Kept while KGPractica is open, so it is still there after the teacher looks at another page. */
export function useHandOff(id: string) {
  const client = useQueryClient();
  const { data } = useQuery<HandOff | null>({
    queryKey: handOffKey(id),
    queryFn: () => null,
    enabled: false,
    initialData: null,
    gcTime: Infinity,
  });
  return [data, (next: HandOff | null) => client.setQueryData(handOffKey(id), next)] as const;
}

export const copyText = (text: string) =>
  navigator.clipboard.writeText(text).then(
    () => true,
    () => false,
  );

export type SendMode = "here" | "program" | "copy";

export interface Sender {
  /** How a task is given to the AI; `null` until it is chosen and connected. */
  mode: SendMode | null;
  label: (task: Task) => string;
  /** `before` runs first, such as saving what the AI will read. If it fails, nothing starts. */
  run: (task: Task, before?: () => Promise<unknown>) => void;
  disabled: boolean;
  error: string | null;
}

/** Gives a task to whoever writes this course. */
export function useSender({
  draft,
  writer,
  connected,
  busy,
  writing,
  start,
}: {
  draft: DraftSummary;
  writer: AiWriter | null;
  /** Gemini has a key. */
  connected: boolean;
  /** Gemini writes something, for any course. */
  busy: boolean;
  /** Gemini writes this course. */
  writing: boolean;
  start: (work: AiWork) => Promise<unknown>;
}): Sender {
  const programs = usePrograms();
  const [, setHandOff] = useHandOff(draft.id);
  const [error, setError] = useState<string | null>(null);
  let mode: SendMode | null = null;
  if (writer === "gemini") mode = connected ? "here" : null;
  else if (writer === "other") mode = "copy";
  else if (writer && !programs.isPending)
    mode = programs.data?.includes(writer) ? "program" : "copy";
  const send = useMutation<unknown, AppError, { task: Task; before?: () => Promise<unknown> }>({
    networkMode: "always",
    mutationFn: async ({ task, before }) => {
      if (mode === "here") {
        await before?.();
        return start(task.work);
      }
      if (!writer) return;
      // First, while the click still allows it.
      const copied = await copyText(task.say);
      await before?.();
      const given =
        mode === "program" && isProgram(writer)
          ? await openAiProgram(draft.id, writer, task.say)
          : false;
      const { stage, modules_written, modules_planned } = draft;
      setHandOff({
        writer,
        opened: mode === "program",
        given,
        copied,
        text: task.say,
        change: ["change_outline", "change_module", "change_all", "fix", "practice"].includes(
          task.work.kind,
        ),
        all: task.work.kind === "rest",
        before: { stage, modules_written, modules_planned },
      });
    },
    onMutate: () => setError(null),
    onError: (e) => setError(e.message),
  });
  return {
    mode,
    label: (task) =>
      mode === "program" && writer
        ? `${task.label} ${task.to ? "to" : "in"} ${WRITERS[writer].name}`
        : mode === "copy"
          ? task.copy
          : (task.here ?? task.label),
    run: (task, before) => send.mutate(before ? { task, before } : { task }),
    disabled: send.isPending || (mode === "here" ? busy : writing),
    error,
  };
}
