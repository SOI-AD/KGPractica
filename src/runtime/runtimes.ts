import pythonWorkerUrl from "./python/worker.ts?worker&url";
import sqlWorkerUrl from "./sql/worker.ts?worker&url";
import regexWorkerUrl from "./regex/worker.ts?worker&url";
import cWorkerUrl from "./c/worker.ts?worker&url";
import { assetUrl } from "../content/assetUrl";
import { C_PACK_NAME } from "./c/version";
import { RUN_TIME_LIMIT_MS, OUTPUT_LIMIT_CHARS } from "./protocol";
import { RuntimeClient } from "./client";
import type { WorkerLike } from "./client";
import type { RuntimeKind } from "./protocol";

const WORKERS: Record<RuntimeKind, { url: string; dir: string; label: string }> = {
  python: { url: pythonWorkerUrl, dir: "pyodide", label: "Python" },
  sql: { url: sqlWorkerUrl, dir: "sqljs", label: "SQL" },
  regex: { url: regexWorkerUrl, dir: "regex", label: "Regular expressions" },
  c: { url: cWorkerUrl, dir: "clang", label: "C" },
};

export function runtimeLabel(kind: RuntimeKind): string {
  return WORKERS[kind].label;
}

/**
 * Starts a module worker from a `blob:` URL that imports the real script. A worker created from
 * a blob inherits the page's Content-Security-Policy, so course code in it can't reach the
 * network or load remote scripts (ADR-0015).
 */
export function blobWorker(url: string, name: string): WorkerLike {
  const absolute = new URL(url, document.baseURI).href;
  const blob = new Blob([`import ${JSON.stringify(absolute)};\n`], { type: "text/javascript" });
  const blobUrl = URL.createObjectURL(blob);
  try {
    return new Worker(blobUrl, { type: "module", name }) as unknown as WorkerLike;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

const clients = new Map<RuntimeKind, RuntimeClient>();

/**
 * The active course's Python packages (ADR-0023). Changing them restarts Python, so code always
 * runs with exactly the active course's packages.
 */
export function setPythonPackages(urls: string[]): void {
  if (urls.length === 0 && !clients.has("python")) return;
  runtime("python").setPackages(urls);
}

/** A supervised worker of its own, without any course's packages. `reset()` ends it. */
export function newRuntime(kind: RuntimeKind): RuntimeClient {
  const { url, dir } = WORKERS[kind];
  const isC = kind === "c";
  return new RuntimeClient(
    () => blobWorker(url, `kgpractica-${kind}`),
    new URL(`runtimes/${dir}/`, document.baseURI).href,
    // C compiles first: 60 s to compile, then the usual run limit (ADR-0015). Loading the
    // compiler's ~100 MB of data takes longer than starting Python.
    {
      runMs: RUN_TIME_LIMIT_MS,
      loadMs: isC ? 180_000 : 60_000,
      outputChars: OUTPUT_LIMIT_CHARS,
      ...(isC ? { compileMs: 60_000 } : {}),
    },
    undefined,
    // The installed runtime pack, served by the asset protocol.
    isC ? assetUrl("_runtime", `${C_PACK_NAME}/`) : undefined,
  );
}

/** One supervised worker per language for the whole app, started on first use. */
export function runtime(kind: RuntimeKind): RuntimeClient {
  let client = clients.get(kind);
  if (!client) {
    client = newRuntime(kind);
    clients.set(kind, client);
  }
  return client;
}
