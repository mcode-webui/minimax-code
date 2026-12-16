// The Files channel's host broker and the workspace -> fileHandlers resolver.
//
// Queue/replay and discard are the properties that matter: an open clicked
// before the first page subscribes must not disappear; a replacement document,
// new run or stop must not inherit the previous document’s queue.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  createWebuiMiniAppFileOpenBroker,
} from "../../src/client/features/miniapp/application/miniapp-files-bridge.js";
import {
  webuiMiniAppFilesRequest,
  webuiMiniAppResolveWorkspaceFileOpen,
  type WebuiMiniAppFilesEvent,
  type WebuiMiniAppFilesReply,
  type MiniAppFileHandler,
  type MiniAppFileOpen,
} from "../../src/shared/contracts/miniapp-files.js";
import {
  WEBUI_MINIAPP_BRIDGE_FILES_EVENT,
  WEBUI_MINIAPP_BRIDGE_FILES_REQUEST,
} from "../../src/shared/contracts/miniapp-files.js";
import { toWebuiMiniAppSummary } from "../../src/runtime/harness/miniapp.js";
import { useWebuiMiniAppFileHandlers } from "../../src/client/features/miniapp/bindings/use-miniapp-catalogue.public.js";
import { WebuiMiniAppWorkflowsProvider } from "../../src/client/features/miniapp/bindings/use-miniapp-workflows.js";
import { createWebuiMiniAppWorkflows } from "../../src/client/features/miniapp/application/miniapp-workflows.js";

function open(handlerId = "mesh"): MiniAppFileOpen {
  return {
    handlerId,
    files: [{ path: `/workspace/model.stl`, name: "model.stl", extension: ".stl" }],
  };
}

function harness(maxPending?: number) {
  const sent: Array<WebuiMiniAppFilesEvent | WebuiMiniAppFilesReply> = [];
  const broker = createWebuiMiniAppFileOpenBroker({
    send: (message) => sent.push(message),
    ...(maxPending !== undefined ? { maxPending } : {}),
  });
  const subscribe = (requestId: string, subscriptionId: string): void =>
    broker.handleRequest({
      type: WEBUI_MINIAPP_BRIDGE_FILES_REQUEST,
      requestId,
      method: "subscribe",
      subscriptionId,
    });
  const unsubscribe = (requestId: string, subscriptionId: string): void =>
    broker.handleRequest({
      type: WEBUI_MINIAPP_BRIDGE_FILES_REQUEST,
      requestId,
      method: "unsubscribe",
      subscriptionId,
    });
  return { broker, sent, subscribe, unsubscribe };
}

describe("the Files open broker", () => {
  it("queues opens before subscribe, replays once, and streams afterwards", () => {
    const h = harness();
    h.broker.deliver(open("mesh"));
    expect(h.broker.pendingCount()).toBe(1);
    expect(h.sent).toHaveLength(0);

    h.subscribe("sub-1", "files-1");
    expect(h.sent[0]).toEqual({
      type: "mcode:miniapp:files-result",
      requestId: "sub-1",
      result: { success: true },
    });
    // The replay follows the accept reply in the same order.
    expect(h.sent.slice(1)).toEqual([
      { type: WEBUI_MINIAPP_BRIDGE_FILES_EVENT, open: open("mesh") },
    ]);
    expect(h.broker.pendingCount()).toBe(0);

    h.broker.deliver(open("scene"));
    expect(h.sent.at(-1)).toEqual({
      type: WEBUI_MINIAPP_BRIDGE_FILES_EVENT,
      open: open("scene"),
    });
  });

  it("preserves an initial open but discards an old document queue when the next document starts", () => {
    const h = harness();
    const start = (documentId: string) => h.broker.handleRequest({ type: WEBUI_MINIAPP_BRIDGE_FILES_REQUEST, method: "document-start", documentId });
    h.broker.deliver(open("first"));
    start("document-1");
    h.subscribe("first", "files-1");
    expect(h.sent.filter((message) => message.type === WEBUI_MINIAPP_BRIDGE_FILES_EVENT)).toEqual([{ type: WEBUI_MINIAPP_BRIDGE_FILES_EVENT, open: open("first") }]);
    h.unsubscribe("unsub", "files-1");
    h.broker.deliver(open("stale"));
    start("document-2");
    h.subscribe("second", "files-2");
    expect(h.sent.filter((message) => message.type === WEBUI_MINIAPP_BRIDGE_FILES_EVENT)).toHaveLength(1);
    h.broker.deliver(open("fresh"));
    expect(h.sent.at(-1)).toMatchObject({ open: open("fresh") });
  });

  it("fails closed if the previous document startup message was missed", () => {
    const h = harness();
    h.broker.documentLoaded();
    h.broker.deliver(open("old"));
    h.broker.handleRequest({ type: WEBUI_MINIAPP_BRIDGE_FILES_REQUEST, method: "document-start", documentId: "new-document" });
    h.subscribe("new", "files-new");
    expect(h.sent.filter((message) => message.type === WEBUI_MINIAPP_BRIDGE_FILES_EVENT)).toHaveLength(0);
  });

  it("keeps at most the configured pending opens, dropping the oldest", () => {
    const h = harness(2);
    h.broker.deliver(open("one"));
    h.broker.deliver(open("two"));
    h.broker.deliver(open("three"));
    expect(h.broker.pendingCount()).toBe(2);
    h.subscribe("sub-1", "files-1");
    const replayed = h.sent.filter(
      (message): message is WebuiMiniAppFilesEvent =>
        message.type === WEBUI_MINIAPP_BRIDGE_FILES_EVENT,
    );
    expect(replayed.map((message) => message.open.handlerId)).toEqual(["two", "three"]);
  });

  it("drops unconsumed opens on same-URL reload and accepts new ones", () => {
    const h = harness();
    h.broker.deliver(open("old"));
    h.broker.documentReplaced();
    expect(h.broker.pendingCount()).toBe(0);
    h.broker.deliver(open("new"));
    h.subscribe("sub-2", "files-2");
    expect(h.sent.filter((message) => message.type === WEBUI_MINIAPP_BRIDGE_FILES_EVENT)).toEqual([{ type: WEBUI_MINIAPP_BRIDGE_FILES_EVENT, open: open("new") }]);
  });

  it("does not replay an already delivered open after reload or stop", () => {
    const h = harness();
    h.broker.deliver(open("mesh"));
    h.subscribe("first", "files-1");
    h.broker.documentReplaced();
    h.subscribe("second", "files-2");
    expect(h.sent.filter((message) => message.type === WEBUI_MINIAPP_BRIDGE_FILES_EVENT)).toHaveLength(1);
    h.broker.dispose();
    h.broker.deliver(open("after-stop"));
    expect(h.broker.pendingCount()).toBe(0);
  });

  it("drops the queue on a different document or a new run", () => {
    const h = harness();
    h.broker.deliver(open("mesh"));
    h.broker.documentReplaced();
    expect(h.broker.pendingCount()).toBe(0);

    h.broker.deliver(open("scene"));
    h.broker.runChanged();
    expect(h.broker.pendingCount()).toBe(0);
    expect(h.broker.isSubscribed()).toBe(false);
  });

  it("queues opens again after the page unsubscribes and rejects a second simultaneous id", () => {
    const h = harness();
    h.subscribe("sub-1", "files-1");
    h.unsubscribe("sub-2", "files-1");
    expect(h.broker.isSubscribed()).toBe(false);
    h.broker.deliver(open("mesh"));
    expect(h.broker.pendingCount()).toBe(1);

    h.subscribe("sub-3", "files-1");
    h.subscribe("sub-4", "files-2");
    expect(h.sent.at(-1)).toEqual({
      type: "mcode:miniapp:files-result",
      requestId: "sub-4",
      result: { success: false, code: "invalid_request" },
    });
  });

  it("keeps two presentations' queues isolated", () => {
    const first = harness();
    const second = harness();
    first.broker.deliver(open("first"));
    second.broker.deliver(open("second"));
    first.subscribe("sub-1", "files-1");
    expect(first.sent.at(-1)).toMatchObject({ open: open("first") });
    expect(second.broker.pendingCount()).toBe(1);
    expect(second.sent).toHaveLength(0);
    second.subscribe("sub-2", "files-2");
    expect(second.sent.at(-1)).toMatchObject({ open: open("second") });
  });

  it("ignores malformed file opens", () => {
    const h = harness();
    h.broker.deliver({ handlerId: "bad id", files: [] } as never);
    expect(h.broker.pendingCount()).toBe(0);
  });
});

describe("reading Files requests", () => {
  it("accepts only valid subscribe/unsubscribe envelopes", () => {
    expect(
      webuiMiniAppFilesRequest({
        type: WEBUI_MINIAPP_BRIDGE_FILES_REQUEST,
        requestId: "r",
        method: "subscribe",
        subscriptionId: "files-1",
      }),
    ).toEqual({
      type: WEBUI_MINIAPP_BRIDGE_FILES_REQUEST,
      requestId: "r",
      method: "subscribe",
      subscriptionId: "files-1",
    });
    expect(webuiMiniAppFilesRequest({ type: WEBUI_MINIAPP_BRIDGE_FILES_REQUEST, requestId: "r", method: "subscribe", subscriptionId: "bad id" })).toBeUndefined();
    expect(webuiMiniAppFilesRequest({ type: WEBUI_MINIAPP_BRIDGE_FILES_REQUEST, requestId: "", method: "unsubscribe", subscriptionId: "files-1" })).toBeUndefined();
    expect(webuiMiniAppFilesRequest(null)).toBeUndefined();
  });
});

describe("resolving a workspace file to a declared handler", () => {
  const handler: MiniAppFileHandler = {
    id: "mesh",
    path: "/mesh",
    extensions: [".stl", ".3mf"],
  };

  it("builds the absolute open for the matching extension", () => {
    expect(
      webuiMiniAppResolveWorkspaceFileOpen({
        workspaceDir: "/home/user/project",
        path: "parts/Model.STL",
        handler,
      }),
    ).toEqual({
      handlerId: "mesh",
      files: [{
        path: "/home/user/project/parts/Model.STL",
        name: "Model.STL",
        extension: ".stl",
      }],
    });
  });

  it("accepts a resolved path inside the workspace and rejects one outside", () => {
    expect(
      webuiMiniAppResolveWorkspaceFileOpen({
        workspaceDir: "/home/user/project",
        path: "parts/model.stl",
        resolvedPath: "/home/user/project/real/model.stl",
        handler,
      }),
    ).toMatchObject({
      files: [{ path: "/home/user/project/real/model.stl", extension: ".stl" }],
    });
    expect(
      webuiMiniAppResolveWorkspaceFileOpen({
        workspaceDir: "/home/user/project",
        path: "parts/model.stl",
        resolvedPath: "/home/user/other/model.stl",
        handler,
      }),
    ).toBeNull();
  });

  it("refuses traversal, mismatched extensions, backslashes and relative roots", () => {
    expect(
      webuiMiniAppResolveWorkspaceFileOpen({ workspaceDir: "/home/user/project", path: "../secret.stl", handler }),
    ).toBeNull();
    expect(
      webuiMiniAppResolveWorkspaceFileOpen({ workspaceDir: "/home/user/project", path: "model.obj", handler }),
    ).toBeNull();
    expect(
      webuiMiniAppResolveWorkspaceFileOpen({ workspaceDir: "/home/user/project", path: "parts\\model.stl", handler }),
    ).toBeNull();
    expect(
      webuiMiniAppResolveWorkspaceFileOpen({ workspaceDir: "relative/project", path: "model.stl", handler }),
    ).toBeNull();
    expect(
      webuiMiniAppResolveWorkspaceFileOpen({
        workspaceDir: "/home/user/project",
        path: "model.stl",
        resolvedPath: "/home/user/project/../other/model.stl",
        handler,
      }),
    ).toBeNull();
  });
});


describe("the WebUI summary's file handlers", () => {
  it("carries declared fileHandlers field-by-field to the client contract", () => {
    const summary = toWebuiMiniAppSummary({
      pluginId: "mesh.viewer",
      fileHandlers: [{ id: "mesh", path: "/viewer", extensions: [".stl"] }],
      runtime: { kind: "process", status: "stopped" },
    });
    expect(summary.fileHandlers).toEqual([{ id: "mesh", path: "/viewer", extensions: [".stl"] }]);
    expect(toWebuiMiniAppSummary({
      pluginId: "plain.app",
      runtime: { kind: "process", status: "stopped" },
    }).fileHandlers).toBeUndefined();
  });
});


describe("the workspace file-handler hook", () => {
  it("matches only enabled Mini Apps whose declared handlers accept the extension", async () => {
    const workflows = createWebuiMiniAppWorkflows({
      port: {
        listMiniApps: async () => ({
          miniApps: [
            {
              pluginId: "mesh.viewer",
              displayName: "Mesh Viewer",
              fileHandlers: [{ id: "mesh", path: "/viewer", extensions: [".stl", ".glb"] }],
              runtime: { kind: "process", status: "running" },
              detached: false,
              presentationRevision: 0,
            },
            {
              pluginId: "disabled.viewer",
              enabled: false,
              fileHandlers: [{ id: "mesh", path: "/viewer", extensions: [".stl"] }],
              runtime: { kind: "process", status: "stopped" },
              detached: false,
              presentationRevision: 0,
            },
            {
              pluginId: "pdf.viewer",
              fileHandlers: [{ id: "pdf", path: "/viewer", extensions: [".pdf"] }],
              runtime: { kind: "process", status: "stopped" },
              detached: false,
              presentationRevision: 0,
            },
          ],
        }),
        openMiniApp: async () => ({ pluginId: "mesh.viewer", viewUrl: "http://127.0.0.1:49152" }),
        stopMiniApp: async () => ({ success: true as const }),
      },
    });
    await workflows.loadListing();
    function Probe({ filePath }: { readonly filePath: string }) {
      const { matches } = useWebuiMiniAppFileHandlers(filePath);
      return createElement("span", {
        "data-matches": matches
          .map((match) => `${match.pluginId}:${match.handler.id}`)
          .join(","),
      });
    }
    const markup = renderToStaticMarkup(
      createElement(WebuiMiniAppWorkflowsProvider, {
        workflows,
        children: createElement(Probe, { filePath: "parts/model.stl" }),
      }),
    );
    expect(markup).toContain('data-matches="mesh.viewer:mesh"');
    const pdfMarkup = renderToStaticMarkup(
      createElement(WebuiMiniAppWorkflowsProvider, {
        workflows,
        children: createElement(Probe, { filePath: "docs/report.stl" }),
      }),
    );
    expect(pdfMarkup).toContain('data-matches="mesh.viewer:mesh"');
    const noneMarkup = renderToStaticMarkup(
      createElement(WebuiMiniAppWorkflowsProvider, {
        workflows,
        children: createElement(Probe, { filePath: "README.md" }),
      }),
    );
    expect(noneMarkup).toContain('data-matches=""');
  });
});
