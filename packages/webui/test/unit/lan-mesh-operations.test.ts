// Unit tests for M1 LAN mesh wire operation descriptors and registry bindings.

import { describe, expect, it } from "vitest";
import { createOperationRegistry } from "../../src/server/operation/operations.js";
import type { WebuiOperationPort } from "../../src/server/operation/bind-handlers.js";

function stubPort(): WebuiOperationPort {
  return new Proxy({} as Record<string, unknown>, {
    get(_target, key) {
      if (typeof key !== "string") return undefined;
      return async () => ({ ok: true });
    },
  }) as unknown as WebuiOperationPort;
}

describe("LAN mesh wire operations", () => {
  it("registers all 7 M1 operations and validates inputs strictly", () => {
    const registry = createOperationRegistry(stubPort());
    const names = [
      "lanMesh.getSettings",
      "lanMesh.setSettings",
      "lanMesh.listDevices",
      "lanMesh.getPairingQr",
      "lanMesh.requestPair",
      "lanMesh.respondPair",
      "lanMesh.unpair",
    ];
    for (const name of names) {
      expect(registry.has(name), name).toBe(true);
    }

    expect(registry.get("lanMesh.setSettings")!.operation.validate({ enabled: true }).ok).toBe(
      true,
    );
    expect(registry.get("lanMesh.setSettings")!.operation.validate({ enabled: "yes" }).ok).toBe(
      false,
    );
    expect(
      registry.get("lanMesh.requestPair")!.operation.validate({ port: 99999 }).ok,
    ).toBe(false);
    expect(
      registry.get("lanMesh.respondPair")!.operation.validate({ requestId: "r1", approve: true })
        .ok,
    ).toBe(true);
    expect(
      registry.get("lanMesh.respondPair")!.operation.validate({ requestId: "" }).ok,
    ).toBe(false);
    expect(registry.get("lanMesh.unpair")!.operation.validate({ deviceId: "d1" }).ok).toBe(true);
  });

  it("fails closed with capability_unavailable when optional port methods are absent", async () => {
    const registry = createOperationRegistry({} as WebuiOperationPort);
    await expect(
      registry.get("lanMesh.listDevices")!.handle({ requestId: "req-1" }, undefined),
    ).rejects.toThrow("runtime host does not expose LAN mesh discovery");
  });
});
