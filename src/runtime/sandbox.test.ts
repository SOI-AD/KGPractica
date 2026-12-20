import { describe, expect, it } from "vitest";
import { BLOCKED_GLOBALS, lockDownNetwork } from "./sandbox";

describe("lockDownNetwork", () => {
  it("blocks every listed global, including ones the scope did not have", () => {
    const scope: Record<string, unknown> = {};
    lockDownNetwork(scope);
    for (const name of BLOCKED_GLOBALS) {
      expect(() => (scope[name] as () => void)(), name).toThrow(/is not available/);
      expect(Reflect.deleteProperty(scope, name), name).toBe(false);
    }
  });

  it("leaves no original on the prototype chain", () => {
    const original = () => "network";
    const base = { fetch: original };
    const middle: object = Object.create(base, {
      indexedDB: { get: () => "storage", configurable: true },
    }) as object;
    lockDownNetwork(Object.create(middle) as object);
    expect(base.fetch).not.toBe(original);
    expect(() => base.fetch()).toThrow(/is not available/);
    expect(() => (middle as { indexedDB: () => void }).indexedDB()).toThrow(/is not available/);
  });

  it("blocks starting another worker, which would have an unblocked scope", () => {
    expect(BLOCKED_GLOBALS).toEqual(
      expect.arrayContaining(["Worker", "SharedWorker", "BroadcastChannel"]),
    );
  });
});
