import { describe, expect, it } from "vitest";

import { createHarnessPortFromHost } from "../../src/runtime/harness/adapter.js";
import type { WebuiRuntimeHostHandle } from "../../src/runtime/harness/host-contract.js";

const NODE = {
  nodeId: "file-1",
  path: "/notes.txt",
  name: "notes.txt",
  type: "file" as const,
  sizeBytes: 5,
  mimeType: "text/plain",
  updatedAt: 1_700_000_000_000,
  readonly: false,
};

describe("Space harness adapter", () => {
  it("forwards metadata, content and upload calls to the runtime cliService", async () => {
    const calls: unknown[] = [];
    const host = {
      apiHost: { close: async () => undefined },
      cliService: {
        space: async (request: unknown) => {
          calls.push(request);
          const action = (request as { action: string }).action;
          if (action === "list") {
            return { action: "list", dir: "/", items: [NODE], hasMore: false, nextOffset: 1 };
          }
          if (action === "readContent") {
            return {
              action: "content",
              node: NODE,
              mimeType: "text/plain",
              fileName: "notes.txt",
              sizeBytes: 5,
              bytes: new TextEncoder().encode("hello"),
            };
          }
          if (action === "uploadBytes") {
            return { action: "upload", node: { ...NODE, nodeId: "uploaded-1" }, overwritten: false };
          }
          return { action: "quota", quota: { usedBytes: 0, quotaBytes: 1, availableBytes: 1, maxFileBytes: 1 } };
        },
      },
    } as unknown as WebuiRuntimeHostHandle;
    const port = createHarnessPortFromHost(host);

    await expect(port.space!({ action: "list", spacePath: "/" })).resolves.toEqual({
      action: "list",
      dir: "/",
      items: [NODE],
      hasMore: false,
      nextOffset: 1,
    });
    expect(calls[0]).toEqual({ action: "list", spacePath: "/" });

    await expect(port.spaceContent!({ nodeId: "file-1" })).resolves.toEqual({
      node: NODE,
      mimeType: "text/plain",
      fileName: "notes.txt",
      sizeBytes: 5,
      bytes: new TextEncoder().encode("hello"),
    });
    expect(calls[1]).toEqual({ action: "readContent", nodeId: "file-1" });

    await expect(
      port.uploadSpaceFile!({
        name: "notes.txt",
        parentPath: "/",
        onConflict: "rename",
        bytes: new Uint8Array([1, 2]),
      }),
    ).resolves.toMatchObject({
      action: "upload",
      node: { nodeId: "uploaded-1" },
      overwritten: false,
    });
    expect(calls[2]).toEqual({
      action: "uploadBytes",
      name: "notes.txt",
      parentPath: "/",
      onConflict: "rename",
      bytes: new Uint8Array([1, 2]),
    });
  });

  it("refuses Space calls when the host has no Space member", async () => {
    const host = {
      apiHost: { close: async () => undefined },
      cliService: {},
    } as unknown as WebuiRuntimeHostHandle;
    const port = createHarnessPortFromHost(host);
    await expect(port.space!({ action: "quota" })).rejects.toMatchObject({
      code: "capability_unavailable",
    });
    await expect(port.spaceContent!({ nodeId: "file-1" })).rejects.toMatchObject({
      code: "capability_unavailable",
    });
  });
});
