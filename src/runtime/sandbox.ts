/**
 * Removes network and persistent-storage access from a runtime worker after its engine has
 * loaded (ADR-0015). These stubs are defense in depth, not the boundary: Python code can get back
 * to JavaScript. What keeps programs off the network is the app's Content-Security-Policy, which
 * the worker inherits because it is started from a `blob:` URL. It never has IPC access.
 */
export const BLOCKED_GLOBALS = [
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "EventSource",
  "WebTransport",
  "importScripts",
  "indexedDB",
  "caches",
  // A nested worker would start with a fresh, unblocked global scope.
  "Worker",
  "SharedWorker",
  "BroadcastChannel",
] as const;

export function lockDownNetwork(scope: object = globalThis): void {
  for (const name of BLOCKED_GLOBALS) {
    const stub = function unavailable(): never {
      throw new Error(`${name} is not available to programs in KGPractica`);
    };
    const blocked = { value: stub, writable: false, configurable: false };
    Object.defineProperty(scope, name, blocked);
    // Browsers define `fetch`, `indexedDB` and others on the scope's prototypes, where the
    // originals would still be reachable behind the stub.
    for (
      let proto: unknown = Object.getPrototypeOf(scope);
      typeof proto === "object" && proto !== null;
      proto = Object.getPrototypeOf(proto)
    ) {
      if (Object.hasOwn(proto, name)) Object.defineProperty(proto, name, blocked);
    }
  }
}
