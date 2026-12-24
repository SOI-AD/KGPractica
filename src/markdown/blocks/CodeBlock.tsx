import { useState } from "react";
import { highlight } from "../../ui/syntax";
import { CheckIcon, CopyIcon, PlayIcon } from "../../ui/icons";
import { TraceLauncher } from "../../viz/python/TraceLauncher";
import { datasetFromMeta, SqlTraceBlock } from "../../viz/sql/SqlTraceBlock";
import { MermaidDiagram } from "./MermaidDiagram";
import { TryIt } from "./TryIt";
import { useInActivity, useProctored } from "../proctored";

const LANGUAGE_NAMES: Record<string, string> = {
  python: "Python",
  py: "Python",
  sql: "SQL",
  c: "C",
  cpp: "C++",
  text: "Text",
  output: "Output",
  console: "Console",
  shell: "Shell",
  json: "JSON",
};

export function languageName(lang: string): string {
  return LANGUAGE_NAMES[lang] ?? lang.toUpperCase();
}

/**
 * Fenced code with a language label and Copy. Python examples also offer Try it, which runs
 * only when the learner presses Run, in the sandboxed worker (ADR-0015, ADR-0016). In a proctored
 * checkpoint the code is shown only (ADR-0030).
 */
export function CodeBlock({ lang, meta, source }: { lang: string; meta: string; source: string }) {
  const [copied, setCopied] = useState(false);
  const [trying, setTrying] = useState(false);
  const proctored = useProctored();
  const inActivity = useInActivity();
  if (lang === "mermaid") return <MermaidDiagram source={source} />;
  const words = meta.split(/\s+/);
  const trace =
    !proctored && !inActivity && words.includes("trace") && (lang === "python" || lang === "sql");
  const runnable =
    !proctored &&
    !inActivity &&
    (lang === "python" || lang === "py") &&
    !trace &&
    !words.includes("no-run");
  const isOutput = lang === "output" || lang === "console" || lang === "text";

  async function copy() {
    try {
      await navigator.clipboard.writeText(source);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <figure className={`code-block${isOutput ? " code-output" : ""}`}>
      <figcaption className="code-head">
        <span className="code-lang">{lang ? languageName(lang) : "Code"}</span>
        <span className="code-actions">
          {runnable && !trying && (
            <button type="button" className="code-action" onClick={() => setTrying(true)}>
              <PlayIcon /> Try it
            </button>
          )}
          {!proctored && (
            <button type="button" className="code-action" onClick={() => void copy()}>
              {copied ? <CheckIcon /> : <CopyIcon />}
              <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
            </button>
          )}
        </span>
      </figcaption>
      {/* Long lines scroll; the region must be keyboard-focusable (WCAG 2.1.1). */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <pre tabIndex={0}>
        <code className={lang ? `language-${lang}` : undefined}>{highlight(source, lang)}</code>
      </pre>
      {trying && <TryIt source={source} onClose={() => setTrying(false)} />}
      {trace && lang === "python" && <TraceLauncher code={source} />}
      {trace && lang === "sql" && <SqlTraceBlock source={source} dataset={datasetFromMeta(meta)} />}
    </figure>
  );
}
