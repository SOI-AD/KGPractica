import { useMutation, useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import type { AiProgram } from "../../ipc/bindings/AiProgram";
import type { AppError } from "../../ipc/bindings/AppError";
import { listAiPrograms, openAiProgram, openExternalUrl } from "../../ipc/commands";
import { Button } from "../../ui/components/Button";

const PROGRAMS: Record<AiProgram, { name: string; get: string }> = {
  claude_code: { name: "Claude Code", get: "https://code.claude.com/docs/en/setup" },
  codex: { name: "Codex", get: "https://learn.chatgpt.com/docs/codex/cli" },
};

/**
 * Go on in the teacher's own Claude Code or Codex (ADR-0052): copies what to say and opens the
 * program in the course's folder. The teacher pastes it there; KGPractica does not see the rest.
 */
export function AiPrograms({
  id,
  text,
  disabled = false,
  before,
}: {
  id: string;
  /** What to say to the program. */
  text: string;
  disabled?: boolean;
  /** Runs first, such as saving what the program will read. If it fails, nothing opens. */
  before?: () => Promise<unknown>;
}) {
  const [noBrowser, setNoBrowser] = useState(false);
  const installed = useQuery<AiProgram[], AppError>({
    queryKey: ["ai-programs"],
    queryFn: listAiPrograms,
    networkMode: "always",
    // The teacher may install one and come back.
    refetchOnWindowFocus: "always",
    retry: false,
  });
  const open = useMutation<boolean, AppError, AiProgram>({
    networkMode: "always",
    mutationFn: async (program) => {
      const copied = await navigator.clipboard.writeText(text).then(
        () => true,
        () => false,
      );
      await before?.();
      await openAiProgram(id, program);
      return copied;
    },
  });
  if (!installed.data) return null;
  const all = Object.keys(PROGRAMS) as AiProgram[];
  const missing = all.filter((p) => !installed.data.includes(p));
  return (
    <div className="ai-programs">
      {installed.data.length > 0 && (
        <div className="btn-row">
          {installed.data.map((p) => (
            <Button key={p} disabled={disabled || open.isPending} onClick={() => open.mutate(p)}>
              Continue in {PROGRAMS[p].name}
            </Button>
          ))}
        </div>
      )}
      <p role="status">
        {open.isSuccess &&
          (open.data
            ? `${PROGRAMS[open.variables].name} opened in its own window, and the text is copied. Paste it there and press Enter. When it is done, come back here.`
            : `${PROGRAMS[open.variables].name} opened in its own window. The text could not be copied: copy it from here and paste it there.`)}
      </p>
      {open.isError && <p role="alert">{open.error.message}</p>}
      <p className="muted">
        {installed.data.length > 0
          ? "It uses your own Claude or ChatGPT plan, and you sign in there. What it reads is sent to that company, so leave out student data and confidential papers."
          : "With a Claude or ChatGPT plan you can also continue in its own program."}
        {missing.map((p) => (
          <span key={p}>
            {" "}
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setNoBrowser(false);
                openExternalUrl(PROGRAMS[p].get).catch(() => setNoBrowser(true));
              }}
            >
              How to get {PROGRAMS[p].name}
            </button>
          </span>
        ))}
      </p>
      {noBrowser && <p role="alert">The page could not be opened.</p>}
    </div>
  );
}

/** Step 5 of the template, with what the teacher wrote. */
export function changeText(request: string, module = ""): string {
  const place = module ? ` for the module \`${module}\`` : "";
  return `Read AGENTS.md and do step 5${place}. The teacher asks:\n\n${request.trim()}\n`;
}

/** A change in the teacher's own words, for the teacher's own program (step 5 of the template). */
export function AskProgram({ id }: { id: string }) {
  const [request, setRequest] = useState("");
  const field = useId();
  return (
    <div className="ai-change">
      <label htmlFor={field}>What should change in the course?</label>
      <textarea
        id={field}
        rows={3}
        maxLength={2000}
        value={request}
        onChange={(e) => setRequest(e.target.value)}
      />
      <AiPrograms id={id} text={changeText(request)} disabled={!request.trim()} />
    </div>
  );
}
