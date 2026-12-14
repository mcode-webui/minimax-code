// The Connector owner: generation fencing, empty vs unavailable, and the three
// detail reads landing independently. No React: the owner is driven directly.

import { describe, expect, it } from "vitest";

import { createWebuiConnectorWorkflows } from "../../src/client/features/connectors/application/connector-workflows.js";
import type { WebuiConnectorAppsRequest } from "../../src/shared/connector-apps.js";

function deferred<T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("the connected application listing", () => {
  it("reports unavailable when this host has no Connector client", async () => {
    const owner = createWebuiConnectorWorkflows({ port: {} });
    await owner.loadApps();
    expect(owner.getSnapshot().listing).toEqual({
      state: "unavailable",
      apps: [],
      keyword: "",
    });
  });

  it("loads rows and passes the trimmed search keyword", async () => {
    const requests: WebuiConnectorAppsRequest[] = [];
    const owner = createWebuiConnectorWorkflows({
      port: {
        connectorApps: async (request) => {
          requests.push(request);
          return { apps: [{ provider: "github", status: "connected" }] };
        },
      },
    });
    await owner.loadApps({ keyword: "  git  " });
    expect(requests).toEqual([{ action: "listConnected", input: { keyword: "git" } }]);
    expect(owner.getSnapshot().listing).toMatchObject({
      state: "ready",
      keyword: "git",
      apps: [{ provider: "github", status: "connected" }],
    });
  });

  it("keeps a failed read as a failed read, not an empty account", async () => {
    const owner = createWebuiConnectorWorkflows({
      port: {
        connectorApps: async () => {
          throw new Error("cloud unavailable");
        },
      },
    });
    await owner.loadApps();
    expect(owner.getSnapshot().listing.state).toBe("error");
    expect(owner.getSnapshot().listing.error).toBeTruthy();
  });

  it("drops an answer that a later search superseded", async () => {
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    const queue = [first.promise, second.promise];
    let call = 0;
    const owner = createWebuiConnectorWorkflows({
      port: {
        connectorApps: async () => queue[call++] as Promise<unknown>,
      },
    });
    const firstLoad = owner.loadApps({ keyword: "git" });
    const secondLoad = owner.loadApps({ keyword: "notion" });
    second.resolve({ apps: [{ provider: "notion", status: "connected" }] });
    await secondLoad;
    first.resolve({ apps: [{ provider: "github", status: "connected" }] });
    await firstLoad;
    expect(owner.getSnapshot().listing.apps.map((app) => app.provider)).toEqual(["notion"]);
  });
});

describe("one application's detail", () => {
  it("reads detail, status and tools, keeping an unstated status unknown", async () => {
    const actions: string[] = [];
    const owner = createWebuiConnectorWorkflows({
      port: {
        connectorApps: async (request) => {
          actions.push(request.action);
          if (request.action === "getDetail") {
            return { app: { provider: "github", displayName: "GitHub", authType: "oauth_mcp" } };
          }
          if (request.action === "getStatus") return {};
          return { tools: [{ name: "search" }] };
        },
      },
    });
    await owner.openDetail("github");
    expect(actions).toEqual(["getDetail", "getStatus", "listTools"]);
    expect(owner.getSnapshot().detail).toMatchObject({
      provider: "github",
      state: "ready",
      app: { provider: "github", displayName: "GitHub", authType: "oauth_mcp" },
      status: { key: "unknown", label: "状态未知" },
      tools: [{ name: "search" }],
      toolsState: "ready",
    });
    expect(owner.getSnapshot().detail?.toolsError).toBeUndefined();
  });

  it("records a failed tool read as a tools error rather than an empty tool list", async () => {
    const owner = createWebuiConnectorWorkflows({
      port: {
        connectorApps: async (request) => {
          if (request.action === "getDetail") {
            return { app: { provider: "github", displayName: "GitHub" } };
          }
          if (request.action === "getStatus") return { status: "connected" };
          throw new Error("tools failed");
        },
      },
    });
    await owner.openDetail("github");
    const detail = owner.getSnapshot().detail;
    expect(detail).toMatchObject({
      provider: "github",
      state: "ready",
      tools: [],
      toolsState: "error",
    });
    expect(detail?.toolsError).toBeTruthy();
  });

  it("clears the tool error when the retry succeeds", async () => {
    let toolsFail = true;
    const owner = createWebuiConnectorWorkflows({
      port: {
        connectorApps: async (request) => {
          if (request.action === "getDetail") return { app: { provider: "github" } };
          if (request.action === "getStatus") return { status: "connected" };
          if (toolsFail) throw new Error("tools failed");
          return { tools: [{ name: "search" }] };
        },
      },
    });
    await owner.openDetail("github");
    expect(owner.getSnapshot().detail?.toolsState).toBe("error");
    toolsFail = false;
    await owner.openDetail("github");
    expect(owner.getSnapshot().detail).toMatchObject({
      toolsState: "ready",
      tools: [{ name: "search" }],
    });
    expect(owner.getSnapshot().detail?.toolsError).toBeUndefined();
  });

  it("keeps a failed detail as an error while still recording the tool outcome", async () => {
    const owner = createWebuiConnectorWorkflows({
      port: {
        connectorApps: async (request) => {
          if (request.action === "getDetail") throw new Error("detail failed");
          if (request.action === "getStatus") throw new Error("status failed");
          throw new Error("tools failed");
        },
      },
    });
    await owner.openDetail("github");
    expect(owner.getSnapshot().detail).toMatchObject({
      provider: "github",
      state: "error",
      tools: [],
      toolsState: "error",
    });
    expect(owner.getSnapshot().detail?.error).toBeTruthy();
    expect(owner.getSnapshot().detail?.toolsError).toBeTruthy();
  });

  it("does not reopen a detail whose dialog was closed while the read was in flight", async () => {
    const pending = deferred<unknown>();
    const owner = createWebuiConnectorWorkflows({
      port: { connectorApps: async () => pending.promise },
    });
    const opening = owner.openDetail("github");
    owner.closeDetail();
    pending.resolve({ app: { provider: "github" } });
    await opening;
    expect(owner.getSnapshot().detail).toBeUndefined();
  });
});
