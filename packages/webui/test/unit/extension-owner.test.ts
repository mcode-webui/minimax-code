import { describe, expect, it } from "vitest";

import { createWebuiExtensionOwner, webuiExtensionErrorText } from "../../src/client/features/extension/application/extension-owner.js";
import type { WebuiExtensionRequest, WebuiExtensionResponse } from "../../src/shared/contracts/extension.js";

function view(label: string): WebuiExtensionResponse {
  return {
    band: {
      rows: [
        {
          pluginId: "sprint-board",
          title: "Sprint Board",
          tree: { type: "Text", props: {}, children: [label] },
          renderSeq: 1,
        },
      ],
    },
    panes: [],
    commands: [],
    diagnostics: [],
  };
}

describe("WebUI extension owner", () => {
  it("reads a band, presses a handle and publishes the updated view", async () => {
    const calls: WebuiExtensionRequest[] = [];
    const owner = createWebuiExtensionOwner({
      port: {
        extension: async (request) => {
          calls.push(request);
          return request.action === "press" ? view("Count 1") : view("Count 0");
        },
      },
    });
    const states: string[] = [];
    owner.subscribe(() => states.push(JSON.stringify(owner.getSnapshot().band)));
    await owner.read("session-1");
    expect(owner.getSnapshot()).toMatchObject({
      status: "ready",
      sessionId: "session-1",
      band: { rows: [{ pluginId: "sprint-board", title: "Sprint Board" }] },
    });
    await owner.press("session-1", "sprint-board", 3);
    expect(calls[1]).toEqual({
      action: "press",
      sessionId: "session-1",
      pluginId: "sprint-board",
      handle: 3,
    });
    expect(JSON.stringify(owner.getSnapshot().band)).toContain("Count 1");
    expect(states.length).toBeGreaterThanOrEqual(2);
    await owner.press("session-1", "sprint-board", 4, { gesture: "input", value: "Grace" });
    expect(calls[2]).toEqual({
      action: "press",
      sessionId: "session-1",
      pluginId: "sprint-board",
      handle: 4,
      gesture: "input",
      value: "Grace",
    });
  });

  it("clears on no session, reports capability unavailable, and maps error text", async () => {
    const owner = createWebuiExtensionOwner({ port: {} });
    await owner.read("session-1");
    expect(owner.getSnapshot()).toMatchObject({
      status: "error",
      error: { code: "capability_unavailable" },
    });
    expect(webuiExtensionErrorText({ code: "capability_unavailable", message: "x" })).toContain("扩展服务");
    expect(webuiExtensionErrorText({ code: "EXTENSION_HANDLE_UNKNOWN", message: "x" })).toContain("失效");
    await owner.read(undefined);
    expect(owner.getSnapshot()).toMatchObject({ status: "idle", band: null, panes: [] });
  });

  it("closes a pane and keeps state when a press fails", async () => {
    let failPress = false;
    const owner = createWebuiExtensionOwner({
      port: {
        extension: async (request) => {
          if (request.action === "press" && failPress) throw { code: "EXTENSION_HANDLER_FAILED", message: "boom" };
          return {
            band: null,
            panes: request.action === "closePane" ? [] : [
              {
                pluginId: "sprint-board",
                paneId: "board",
                title: "Board",
                tree: "hello",
                renderSeq: 1,
              },
            ],
            commands: [],
            diagnostics: [],
          };
        },
      },
    });
    await owner.read("session-1");
    expect(owner.getSnapshot().panes).toHaveLength(1);
    failPress = true;
    await owner.press("session-1", "sprint-board", 1);
    expect(owner.getSnapshot()).toMatchObject({
      status: "ready",
      error: { code: "EXTENSION_HANDLER_FAILED" },
    });
    expect(owner.getSnapshot().panes).toHaveLength(1);
    await owner.closePane("session-1", "sprint-board", "board");
    expect(owner.getSnapshot().panes).toEqual([]);
  });
});
