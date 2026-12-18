// The Connector owner: generation fencing, empty vs unavailable, and the three
// detail reads landing independently. No React: the owner is driven directly.

import { describe, expect, it } from "vitest";
import { ConnectorCloudClient } from "../../../local-runtime-v2/src/service/plugin-system/app/cloud-client.js";

import { createWebuiConnectorWorkflows } from "../../src/client/features/connectors/application/connector-workflows.js";
import {
  CONNECTOR_POLL_DELAYS_MS,
  type ConnectorPollEnvironment,
} from "../../src/client/features/connectors/application/connector-workflows.js";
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

describe("account writes sent through the workflow by default", () => {
  it("sends credential submission to the cloud and keeps the values out of the snapshot", async () => {
    let requests = 0;
    const client = new ConnectorCloudClient({
      request: async (request: { readonly path?: string }) => {
        requests += 1;
        if (request.path?.endsWith("/connect")) return { status: "connected" };
        return {};
      },
    } as never);
    const owner = createWebuiConnectorWorkflows({
      newRequestId: () => "synthetic-credential-request",
      port: { connectorApps: async (request) => {
        if (request.action === "connect") return {
          kind: "credential_required",
          connector: { provider: "gitlab", authType: "credential_mcp", credentialFields: [{ name: "TOKEN", required: true }] },
        };
        if (request.action === "connectWithCredentials") return client.connectWithCredentials(
          request.input as unknown as Parameters<typeof client.connectWithCredentials>[0],
        );
        if (request.action === "listConnected") return { apps: [] };
        throw new Error("unexpected operation");
      } },
    });
    await owner.beginConnect({ provider: "gitlab", origin: "management", appDisplayName: "GitLab" });
    expect(owner.getSnapshot().write.state).toBe("credential");
    await owner.submitCredentials({ provider: "gitlab", clientRequestId: "synthetic-credential-request",
      credentials: [{ name: "TOKEN", value: "synthetic-secret-value" }] });
    const snapshot = owner.getSnapshot();
    expect(snapshot.write).toMatchObject({ state: "succeeded", operation: "connect" });
    expect(snapshot.write.error).toBeUndefined();
    expect(JSON.stringify(snapshot)).not.toContain("synthetic-secret-value");
    expect(requests).toBeGreaterThan(0);
  });

  it("sends connect and disconnect to the cloud without a local refusal code", async () => {
    let requests = 0;
    const client = new ConnectorCloudClient(
      {
        request: async (request: { readonly method?: string; readonly path?: string }) => {
          requests += 1;
          if (request.method === "DELETE") return { status: "disconnected", revoked: true };
          if (request.path?.endsWith("/connect")) {
            return { authorization_url: "https://cloud.example.invalid/auth", status: "connecting" };
          }
          return { connector: { provider: "github", display_name: "GitHub", auth_type: "oauth_mcp" } };
        },
      } as never,
      { consoleBaseUrl: "https://agent.minimax.cn" },
    );
    const owner = createWebuiConnectorWorkflows({
      newRequestId: () => "synthetic",
      port: { connectorApps: async (request) => {
        if (request.action === "connect") return client.connect(request.input as unknown as Parameters<typeof client.connect>[0]);
        if (request.action === "disconnect") return client.disconnect((request.input as { provider: string }).provider);
        if (request.action === "listConnected") return { apps: [] };
        throw new Error("unexpected operation");
      } },
    });
    await owner.beginConnect({ provider: "github", origin: "management", appDisplayName: "GitHub" });
    expect(owner.getSnapshot().write).toMatchObject({ state: "polling", operation: "connect" });
    expect(owner.getSnapshot().write.error).toBeUndefined();
    expect(requests).toBeGreaterThanOrEqual(2);
    owner.clearWrite();
    await owner.disconnect("github");
    expect(owner.getSnapshot().write).toMatchObject({ state: "succeeded", operation: "disconnect" });
    expect(owner.getSnapshot().write.notice).toContain("已断开连接");
    expect(owner.getSnapshot().write.error).toBeUndefined();
    expect(requests).toBeGreaterThanOrEqual(3);
  });
});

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

  it("retains connection timestamps returned by the separate status read", async () => {
    const owner = createWebuiConnectorWorkflows({ port: { connectorApps: async (request) => {
      if (request.action === "getDetail") return { app: { provider: "github", connection: { connectedAtMs: 100 } } };
      if (request.action === "getStatus") return { status: "connected", connection: { lastUsedAtMs: 200, expiresAtMs: 300 } };
      return { tools: [] };
    } } });
    await owner.openDetail("github");
    expect(owner.getSnapshot().detail?.app?.connection).toMatchObject({ connectedAtMs: 100, lastUsedAtMs: 200, expiresAtMs: 300 });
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
    expect(detail?.toolsErrorCode).toBeUndefined();
  });

  it("records the 1406010011 refusal code while leaving the shared failure text unchanged", async () => {
    const owner = createWebuiConnectorWorkflows({
      port: {
        connectorApps: async (request) => {
          if (request.action === "getDetail") {
            return { app: { provider: "github", displayName: "GitHub" } };
          }
          if (request.action === "getStatus") return { status: "disconnected" };
          throw Object.assign(new Error("Plugin System Cloud rejected the declared client version"), {
            code: "CLIENT_VERSION_REJECTED",
          });
        },
      },
    });
    await owner.openDetail("github");
    const detail = owner.getSnapshot().detail;
    expect(detail).toMatchObject({
      toolsState: "error",
      toolsErrorCode: "CLIENT_VERSION_REJECTED",
    });
    // The generic code-to-copy mapping is deliberately untouched.
    expect(detail?.toolsError).toContain("市场拒绝了当前声明的客户端版本");
  });

  it("records a bare cloud 1406010011 status code on the tool failure", async () => {
    const owner = createWebuiConnectorWorkflows({
      port: {
        connectorApps: async (request) => {
          if (request.action === "getDetail") return { app: { provider: "github" } };
          if (request.action === "getStatus") return { status: "disconnected" };
          throw Object.assign(new Error("rejected"), { business: { statusCode: 1406010011 } });
        },
      },
    });
    await owner.openDetail("github");
    expect(owner.getSnapshot().detail?.toolsErrorCode).toBe("1406010011");
  });

  it("clears the tool error when the retry succeeds", async () => {
    let toolsFail = true;
    const owner = createWebuiConnectorWorkflows({
      port: {
        connectorApps: async (request) => {
          if (request.action === "getDetail") return { app: { provider: "github" } };
          if (request.action === "getStatus") return { status: "connected" };
          if (toolsFail) {
            throw Object.assign(new Error("tools failed"), { code: "CLIENT_VERSION_REJECTED" });
          }
          return { tools: [{ name: "search" }] };
        },
      },
    });
    await owner.openDetail("github");
    expect(owner.getSnapshot().detail?.toolsState).toBe("error");
    expect(owner.getSnapshot().detail?.toolsErrorCode).toBe("CLIENT_VERSION_REJECTED");
    toolsFail = false;
    await owner.openDetail("github");
    expect(owner.getSnapshot().detail).toMatchObject({
      toolsState: "ready",
      tools: [{ name: "search" }],
    });
    expect(owner.getSnapshot().detail?.toolsError).toBeUndefined();
    expect(owner.getSnapshot().detail?.toolsErrorCode).toBeUndefined();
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


function fakePollEnvironment() {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; cb: () => void }>();
  const flush = async (): Promise<void> => {
    for (let index = 0; index < 6; index += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  };
  const env: ConnectorPollEnvironment = {
    setTimeout: (cb, ms) => {
      const id = nextId++;
      timers.set(id, { at: now + ms, cb });
      return id;
    },
    clearTimeout: (handle) => {
      timers.delete(handle as number);
    },
    now: () => now,
  };
  return {
    env,
    dueAt: () => [...timers.values()].map((timer) => timer.at).sort((a, b) => a - b),
    async advance(ms: number): Promise<void> {
      now += ms;
      await flush();
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, timer]) => timer.at <= now)
          .sort((a, b) => a[1].at - b[1].at);
        if (due.length === 0) break;
        for (const [id, timer] of due) {
          if (!timers.has(id)) continue;
          timers.delete(id);
          timer.cb();
          await flush();
        }
      }
    },
  };
}

const GITHUB_ROW = { provider: "github", displayName: "GitHub", status: "disconnected" };
const GITHUB_CONNECTED = { provider: "github", displayName: "GitHub", status: "connected" };

describe("starting a connection", () => {
  it("opens the server-issued OAuth URL and polls status to connected", async () => {
    const clock = fakePollEnvironment();
    const actions: string[] = [];
    let statusCalls = 0;
    let listCalls = 0;
    const owner = createWebuiConnectorWorkflows({
      pollEnvironment: clock.env,
      newRequestId: () => "req-1",
      port: {
        connectorApps: async (request) => {
          actions.push(request.action);
          if (request.action === "connect") {
            return {
              kind: "oauth",
              authorizationUrl: "https://example.invalid/auth",
              status: "connecting",
            };
          }
          if (request.action === "getStatus") {
            statusCalls += 1;
            return { status: statusCalls === 1 ? "connecting" : "connected" };
          }
          if (request.action === "listConnected") {
            listCalls += 1;
            return { apps: [listCalls === 1 ? GITHUB_ROW : GITHUB_CONNECTED] };
          }
          return {};
        },
      },
    });
    await owner.loadApps();
    await owner.beginConnect({ provider: "github", origin: "management", appDisplayName: "GitHub" });
    expect(actions).toContain("connect");
    expect(owner.getSnapshot().write).toMatchObject({
      provider: "github",
      state: "polling",
      clientRequestId: "req-1",
      authorizationUrl: "https://example.invalid/auth",
    });
    // Desktop waits the first delay before the first status read.
    expect(clock.dueAt()).toEqual([1_000]);
    await clock.advance(1_000);
    expect(statusCalls).toBe(1);
    expect(owner.getSnapshot().write.state).toBe("polling");
    expect(clock.dueAt()).toEqual([3_000]);
    await clock.advance(2_000);
    expect(statusCalls).toBe(2);
    expect(owner.getSnapshot().write).toMatchObject({ provider: "github", state: "succeeded" });
    expect(owner.getSnapshot().listing.apps[0]).toMatchObject({ status: "connected" });
  });

  it("times out after the eight scheduled attempts", async () => {
    const clock = fakePollEnvironment();
    let statusCalls = 0;
    const owner = createWebuiConnectorWorkflows({
      pollEnvironment: clock.env,
      newRequestId: () => "req-1",
      port: {
        connectorApps: async (request) => {
          if (request.action === "connect") {
            return { kind: "oauth", authorizationUrl: "https://example.invalid/auth" };
          }
          if (request.action === "getStatus") {
            statusCalls += 1;
            return { status: "connecting" };
          }
          return { apps: [] };
        },
      },
    });
    await owner.beginConnect({ provider: "github", origin: "management", appDisplayName: "GitHub" });
    for (const delay of CONNECTOR_POLL_DELAYS_MS) await clock.advance(delay);
    expect(statusCalls).toBe(CONNECTOR_POLL_DELAYS_MS.length);
    expect(owner.getSnapshot().write).toMatchObject({ state: "failed" });
    expect(owner.getSnapshot().write.error).toContain("授权超时");
  });

  it("probes immediately on focus and times out after three resumed probes", async () => {
    const clock = fakePollEnvironment();
    let statusCalls = 0;
    const owner = createWebuiConnectorWorkflows({
      pollEnvironment: clock.env,
      newRequestId: () => "req-1",
      port: {
        connectorApps: async (request) => {
          if (request.action === "connect") {
            return { kind: "oauth", authorizationUrl: "https://example.invalid/auth" };
          }
          if (request.action === "getStatus") {
            statusCalls += 1;
            return { status: "connecting" };
          }
          return { apps: [] };
        },
      },
    });
    await owner.beginConnect({ provider: "github", origin: "management", appDisplayName: "GitHub" });
    await clock.advance(1_000);
    expect(statusCalls).toBe(1);
    owner.notifyResume();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(statusCalls).toBe(2);
    owner.notifyResume();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(statusCalls).toBe(3);
    owner.notifyResume();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(statusCalls).toBe(4);
    expect(owner.getSnapshot().write.state).toBe("failed");
  });

  it("stops polling when the write is cleared", async () => {
    const clock = fakePollEnvironment();
    let statusCalls = 0;
    const owner = createWebuiConnectorWorkflows({
      pollEnvironment: clock.env,
      newRequestId: () => "req-1",
      port: {
        connectorApps: async (request) => {
          if (request.action === "connect") {
            return { kind: "oauth", authorizationUrl: "https://example.invalid/auth" };
          }
          if (request.action === "getStatus") {
            statusCalls += 1;
            return { status: "connected" };
          }
          return { apps: [] };
        },
      },
    });
    await owner.beginConnect({ provider: "github", origin: "management", appDisplayName: "GitHub" });
    owner.clearWrite();
    expect(owner.getSnapshot().write.state).toBe("idle");
    await clock.advance(30_000);
    expect(statusCalls).toBe(0);
  });

  it("stops at the credential step and submits fields without storing the values", async () => {
    const requests: unknown[] = [];
    const owner = createWebuiConnectorWorkflows({
      newRequestId: () => "req-2",
      port: {
        connectorApps: async (request) => {
          requests.push(request);
          if (request.action === "connect") {
            return {
              kind: "credential_required",
              connector: {
                provider: "gitlab",
                authType: "credential_mcp",
                credentialFields: [
                  { name: "GITLAB_API_URL", label: "GitLab API URL", required: true },
                  { name: "TOKEN", label: "Token", required: true },
                ],
              },
            };
          }
          if (request.action === "connectWithCredentials") {
            return { kind: "credential", status: "connected" };
          }
          return { apps: [] };
        },
      },
    });
    await owner.beginConnect({ provider: "gitlab", origin: "management", appDisplayName: "GitLab" });
    const write = owner.getSnapshot().write;
    expect(write.state).toBe("credential");
    expect(write.credential?.fields.map((field) => field.name)).toEqual([
      "GITLAB_API_URL",
      "TOKEN",
    ]);
    expect(requests.some((request) => (request as { action?: string }).action === "connectWithCredentials")).toBe(false);
    await owner.submitCredentials({
      provider: "gitlab",
      clientRequestId: "req-2",
      credentials: [
        { name: "GITLAB_API_URL", value: "https://gitlab.example.com" },
        { name: "TOKEN", value: "synthetic-secret-value" },
      ],
    });
    expect(owner.getSnapshot().write).toMatchObject({ provider: "gitlab", state: "succeeded" });
    expect(JSON.stringify(owner.getSnapshot())).not.toContain("synthetic-secret-value");
    const submitted = requests.find(
      (request) => (request as { action?: string }).action === "connectWithCredentials",
    ) as { input?: { credentials?: unknown } };
    expect(submitted.input?.credentials).toEqual([
      { name: "GITLAB_API_URL", value: "https://gitlab.example.com" },
      { name: "TOKEN", value: "synthetic-secret-value" },
    ]);
  });

  it("keeps credential entry on failure and permits a redacted retry", async () => {
    let attempts = 0;
    const pending = deferred<unknown>();
    const owner = createWebuiConnectorWorkflows({
      newRequestId: () => "req-retry",
      port: { connectorApps: async (request) => {
        if (request.action === "connect") return {
          kind: "credential_required",
          connector: { provider: "gitlab", authType: "credential_mcp", credentialFields: [{ name: "TOKEN", required: true }] },
        };
        if (request.action === "connectWithCredentials") {
          attempts += 1;
          if (attempts === 1) return pending.promise;
          return { kind: "credential", status: "connected" };
        }
        return { apps: [] };
      } },
    });
    await owner.beginConnect({ provider: "gitlab", origin: "management", appDisplayName: "GitLab" });
    const input = { provider: "gitlab", clientRequestId: "req-retry", credentials: [{ name: "TOKEN", value: "synthetic-secret-value" }] };
    const first = owner.submitCredentials(input);
    expect(owner.getSnapshot().write).toMatchObject({ state: "connecting", credential: { provider: "gitlab" } });
    pending.reject(new Error("synthetic-secret-value"));
    await first;
    expect(owner.getSnapshot().write).toMatchObject({ state: "credential", credential: { provider: "gitlab" } });
    expect(owner.getSnapshot().write.error).toContain("重试");
    expect(JSON.stringify(owner.getSnapshot())).not.toContain("synthetic-secret-value");
    await owner.submitCredentials(input);
    expect(owner.getSnapshot().write.state).toBe("succeeded");
    expect(attempts).toBe(2);
  });

  it("accepts a platform-managed status directly", async () => {
    const actions: string[] = [];
    const owner = createWebuiConnectorWorkflows({
      newRequestId: () => "req-3",
      port: {
        connectorApps: async (request) => {
          actions.push(request.action);
          if (request.action === "connect") {
            return { kind: "platform_managed", status: "connected" };
          }
          return { apps: [] };
        },
      },
    });
    await owner.beginConnect({ provider: "github", origin: "management", appDisplayName: "GitHub" });
    expect(owner.getSnapshot().write.state).toBe("succeeded");
    expect(actions).toEqual(["connect", "listConnected"]);
  });
});

describe("disconnecting", () => {
  it("ends the connection, reloads the list and reports an incomplete GitHub revocation", async () => {
    let listCalls = 0;
    const owner = createWebuiConnectorWorkflows({
      port: {
        connectorApps: async (request) => {
          if (request.action === "disconnect") return { status: "disconnected", revoked: false };
          if (request.action === "listConnected") {
            listCalls += 1;
            return { apps: [listCalls === 1 ? GITHUB_CONNECTED : GITHUB_ROW] };
          }
          return {};
        },
      },
    });
    await owner.loadApps();
    await owner.disconnect("github");
    expect(owner.getSnapshot().write).toMatchObject({ provider: "github", state: "succeeded" });
    expect(owner.getSnapshot().write.notice).toBe(
      "已在 MiniMax 断开 GitHub 连接，但 GitHub 侧撤销未完成。如需撤销访问，请前往 GitHub 设置操作。",
    );
    expect(owner.getSnapshot().listing.apps[0]).toMatchObject({ status: "disconnected" });
  });

  it.each([{}, { status: "unknown" }, { status: "connected" }])("does not claim success without a disconnected status: %j", async (response) => {
    const owner = createWebuiConnectorWorkflows({
      port: { connectorApps: async () => response },
    });
    await owner.disconnect("example");
    expect(owner.getSnapshot().write).toMatchObject({
      state: "failed",
      error: "断开未完成：云端未报告已断开。",
    });
  });

  it("keeps a failure visible when the cloud did not report disconnected", async () => {
    const owner = createWebuiConnectorWorkflows({
      port: {
        connectorApps: async (request) => {
          if (request.action === "disconnect") return { status: "connected" };
          return { apps: [] };
        },
      },
    });
    await owner.disconnect("github");
    expect(owner.getSnapshot().write).toMatchObject({ state: "failed" });
    expect(owner.getSnapshot().write.error).toContain("断开未完成");
  });
});

describe("disconnect results and live detail refresh", () => {
  it("marks the write as disconnect, reports success, and refreshes the open detail without re-reading tools", async () => {
    let disconnected = false;
    const actions: string[] = [];
    const owner = createWebuiConnectorWorkflows({
      port: {
        connectorApps: async (request) => {
          actions.push(request.action);
          if (request.action === "disconnect") {
            disconnected = true;
            return { status: "disconnected", revoked: true };
          }
          if (request.action === "getDetail") {
            return {
              app: {
                provider: "github",
                displayName: "GitHub",
                status: disconnected ? "disconnected" : "connected",
                connection: { status: disconnected ? "disconnected" : "connected" },
              },
            };
          }
          if (request.action === "getStatus") {
            return { status: disconnected ? "disconnected" : "connected" };
          }
          if (request.action === "listTools") return { tools: [{ name: "search" }] };
          if (request.action === "listConnected") {
            return {
              apps: [
                {
                  provider: "github",
                  displayName: "GitHub",
                  status: disconnected ? "disconnected" : "connected",
                },
              ],
            };
          }
          return {};
        },
      },
    });
    await owner.openDetail("github");
    expect(owner.getSnapshot().detail?.status?.key).toBe("connected");
    await owner.disconnect("github");
    const write = owner.getSnapshot().write;
    expect(write).toMatchObject({
      provider: "github",
      state: "succeeded",
      operation: "disconnect",
    });
    expect(write.notice).toBe("GitHub 已断开连接");
    expect(write.notice).not.toContain("连接成功");
    expect(owner.getSnapshot().detail?.status?.key).toBe("disconnected");
    expect(owner.getSnapshot().detail?.app?.status).toBe("disconnected");
    expect(owner.getSnapshot().detail?.tools).toEqual([{ name: "search" }]);
    expect(actions.filter((action) => action === "listTools")).toHaveLength(1);
    expect(owner.getSnapshot().listing.apps[0]).toMatchObject({ status: "disconnected" });
  });

  it("converges the dialog and listing on the disconnect answer when follow-up reads still say connected", async () => {
    let listCalls = 0;
    const actions: string[] = [];
    const owner = createWebuiConnectorWorkflows({
      port: {
        connectorApps: async (request) => {
          actions.push(request.action);
          if (request.action === "disconnect") {
            return { status: "disconnected", revoked: true };
          }
          // Every read lags behind the disconnect and still reports the old connection.
          if (request.action === "getDetail") {
            return {
              app: {
                provider: "github",
                displayName: "GitHub",
                status: "connected",
                connection: {
                  status: "connected",
                  connectedAtMs: 1_700_000_000_000,
                  expiresAtMs: 1_800_000_000_000,
                },
                actions: { canConnect: false, canDisconnect: true },
              },
            };
          }
          if (request.action === "getStatus") {
            return {
              status: "connected",
              connection: {
                status: "connected",
                connectedAtMs: 1_700_000_000_000,
                expiresAtMs: 1_800_000_000_000,
              },
            };
          }
          if (request.action === "listTools") return { tools: [{ name: "search" }] };
          if (request.action === "listConnected") {
            listCalls += 1;
            return {
              apps: [
                {
                  provider: "github",
                  displayName: "GitHub",
                  status: "connected",
                  actions: { canDisconnect: true },
                },
              ],
            };
          }
          return {};
        },
      },
    });
    await owner.openDetail("github");
    await owner.loadApps();
    await owner.disconnect("github");
    const snapshot = owner.getSnapshot();
    expect(snapshot.write).toMatchObject({ state: "succeeded", operation: "disconnect" });
    expect(snapshot.detail?.status?.key).toBe("disconnected");
    expect(snapshot.detail?.app?.status).toBe("disconnected");
    expect(snapshot.detail?.app?.connection).toEqual({ status: "disconnected" });
    expect(snapshot.detail?.app?.actions).toMatchObject({ canConnect: true, canDisconnect: false });
    // A stale connected row is not a connected application any more.
    expect(snapshot.listing.apps.some((app) => app.provider === "github")).toBe(false);
    expect(actions.filter((action) => action === "listTools")).toHaveLength(1);
    expect(listCalls).toBe(2);
  });

  it("settles the listing locally first and waits for the post-disconnect list read", async () => {
    let releaseList!: (value: unknown) => void;
    const pendingList = new Promise<unknown>((resolve) => {
      releaseList = resolve;
    });
    let listCalls = 0;
    const owner = createWebuiConnectorWorkflows({
      port: {
        connectorApps: async (request) => {
          if (request.action === "disconnect") return { status: "disconnected", revoked: true };
          if (request.action === "listConnected") {
            listCalls += 1;
            return listCalls === 1
              ? { apps: [{ provider: "github", displayName: "GitHub", status: "connected" }] }
              : pendingList;
          }
          return {};
        },
      },
    });
    await owner.loadApps();
    const disconnecting = owner.disconnect("github");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(owner.getSnapshot().write).toMatchObject({ state: "succeeded", operation: "disconnect" });
    // The row is already converged before the list read lands.
    expect(owner.getSnapshot().listing.apps[0]).toMatchObject({
      status: "disconnected",
      actions: { canConnect: true, canDisconnect: false },
    });
    releaseList({ apps: [] });
    await disconnecting;
    expect(owner.getSnapshot().listing.apps).toEqual([]);
  });

  it("does not reopen a closed detail when the disconnect refresh answers", async () => {
    let releaseDetail!: (value: unknown) => void;
    const pendingDetail = new Promise<unknown>((resolve) => {
      releaseDetail = resolve;
    });
    let detailReads = 0;
    const owner = createWebuiConnectorWorkflows({
      port: {
        connectorApps: async (request) => {
          if (request.action === "getDetail") {
            detailReads += 1;
            if (detailReads > 1) return pendingDetail;
            return { app: { provider: "github", displayName: "GitHub", status: "connected" } };
          }
          if (request.action === "getStatus") return { status: "connected" };
          if (request.action === "disconnect") return { status: "disconnected", revoked: true };
          if (request.action === "listTools") return { tools: [] };
          return { apps: [] };
        },
      },
    });
    await owner.openDetail("github");
    const disconnecting = owner.disconnect("github");
    owner.closeDetail();
    releaseDetail({ app: { provider: "github", status: "disconnected" } });
    await disconnecting;
    expect(owner.getSnapshot().write.state).toBe("succeeded");
    expect(owner.getSnapshot().detail).toBeUndefined();
  });

  it("refreshes an open detail after a successful connect too", async () => {
    let connected = false;
    const owner = createWebuiConnectorWorkflows({
      port: {
        connectorApps: async (request) => {
          if (request.action === "connect") {
            connected = true;
            return { kind: "oauth", status: "connected" };
          }
          if (request.action === "getDetail") {
            return {
              app: {
                provider: "github",
                displayName: "GitHub",
                status: connected ? "connected" : "disconnected",
              },
            };
          }
          if (request.action === "getStatus") {
            return { status: connected ? "connected" : "disconnected" };
          }
          if (request.action === "listTools") return { tools: [] };
          if (request.action === "listConnected") {
            return { apps: [{ provider: "github", status: "connected" }] };
          }
          return {};
        },
      },
    });
    await owner.openDetail("github");
    expect(owner.getSnapshot().detail?.app?.status).toBe("disconnected");
    await owner.beginConnect({
      provider: "github",
      origin: "management",
      appDisplayName: "GitHub",
    });
    expect(owner.getSnapshot().write).toMatchObject({
      provider: "github",
      state: "succeeded",
      operation: "connect",
    });
    expect(owner.getSnapshot().detail?.app?.status).toBe("connected");
  });

  it("keeps a failed disconnect as a disconnect failure with its reason", async () => {
    const owner = createWebuiConnectorWorkflows({
      port: {
        connectorApps: async (request) => {
          if (request.action === "disconnect") {
            throw new Error("云端拒绝断开：暂时不可用");
          }
          return {};
        },
      },
    });
    await owner.disconnect("github");
    const write = owner.getSnapshot().write;
    expect(write).toMatchObject({
      provider: "github",
      state: "failed",
      operation: "disconnect",
    });
    expect(write.error).toContain("云端拒绝断开：暂时不可用");
    expect(write.error).not.toContain("连接成功");
  });
});

describe("OAuth waiting for GitHub App installation", () => {
  it("bounds waiting probes, pauses the timer, and probes again on return", async () => {
    const clock = fakePollEnvironment();
    let statusCalls = 0;
    let connected = false;
    const owner = createWebuiConnectorWorkflows({
      pollEnvironment: clock.env,
      newRequestId: () => "req-wait",
      port: {
        connectorApps: async (request) => {
          if (request.action === "connect") {
            return {
              kind: "oauth",
              authorizationUrl: "https://example.invalid/auth",
              status: "connecting",
            };
          }
          if (request.action === "getStatus") {
            statusCalls += 1;
            return connected
              ? { status: "connected", connection: { status: "connected" } }
              : { status: "github_app_installation_required" };
          }
          if (request.action === "listConnected") {
            return {
              apps: [{ provider: "github", displayName: "GitHub", status: "connected" }],
            };
          }
          return {};
        },
      },
    });
    await owner.beginConnect({
      provider: "github",
      origin: "management",
      appDisplayName: "GitHub",
    });
    expect(clock.dueAt()).toEqual([1000]);
    await clock.advance(1000);
    expect(statusCalls).toBe(1);
    expect(owner.getSnapshot().write).toMatchObject({
      provider: "github",
      state: "polling",
      operation: "connect",
      waiting: "github_app_installation_required",
    });
    // Waiting consumes the same bounded schedule (8 attempts) and then pauses
    // without reporting 授权超时.
    for (const delay of CONNECTOR_POLL_DELAYS_MS.slice(1)) await clock.advance(delay);
    expect(statusCalls).toBe(CONNECTOR_POLL_DELAYS_MS.length);
    expect(clock.dueAt()).toEqual([]);
    expect(owner.getSnapshot().write).toMatchObject({
      state: "polling",
      operation: "connect",
      waiting: "github_app_installation_required",
    });
    expect(owner.getSnapshot().write.error).toBeUndefined();
    await clock.advance(60_000);
    expect(statusCalls).toBe(CONNECTOR_POLL_DELAYS_MS.length);

    // A return probe while still waiting stays paused for another explicit return.
    owner.notifyResume();
    await clock.advance(0);
    expect(statusCalls).toBe(CONNECTOR_POLL_DELAYS_MS.length + 1);
    expect(clock.dueAt()).toEqual([]);
    expect(owner.getSnapshot().write.state).toBe("polling");

    connected = true;
    owner.notifyResume();
    await clock.advance(0);
    expect(statusCalls).toBe(CONNECTOR_POLL_DELAYS_MS.length + 2);
    expect(owner.getSnapshot().write).toMatchObject({
      provider: "github",
      state: "succeeded",
      operation: "connect",
    });
    expect(owner.getSnapshot().write.waiting).toBeUndefined();
    expect(owner.getSnapshot().write.error).toBeUndefined();
    expect(owner.getSnapshot().listing.apps[0]).toMatchObject({ status: "connected" });
  });

  it("treats a connect answer's waiting reason beside error or needs_reconnect as in progress", async () => {
    for (const status of ["error", "needs_reconnect"] as const) {
      const clock = fakePollEnvironment();
      const owner = createWebuiConnectorWorkflows({
        pollEnvironment: clock.env,
        newRequestId: () => `req-${status}`,
        port: {
          connectorApps: async (request) => {
            if (request.action === "connect") {
              return {
                kind: "oauth",
                status,
                errorReason: "github_app_installation_required",
              };
            }
            return { status: "github_app_installation_required" };
          },
        },
      });
      await owner.beginConnect({
        provider: "github",
        origin: "management",
        appDisplayName: "GitHub",
      });
      expect(owner.getSnapshot().write).toMatchObject({
        state: "polling",
        operation: "connect",
        waiting: "github_app_installation_required",
      });
      expect(owner.getSnapshot().write.error).toBeUndefined();
      expect(clock.dueAt()).toEqual([1000]);
    }
  });

  it("keeps a credential answer's waiting reason instead of refusing it", async () => {
    const clock = fakePollEnvironment();
    const owner = createWebuiConnectorWorkflows({
      pollEnvironment: clock.env,
      newRequestId: () => "req-credential-wait",
      port: {
        connectorApps: async (request) => {
          if (request.action === "connect") {
            return {
              kind: "credential_required",
              connector: {
                provider: "gitlab",
                authType: "credential_mcp",
                credentialFields: [{ name: "TOKEN", required: true }],
              },
            };
          }
          if (request.action === "connectWithCredentials") {
            return {
              kind: "credential",
              status: "error",
              errorReason: "github_app_installation_required",
            };
          }
          return { status: "github_app_installation_required" };
        },
      },
    });
    await owner.beginConnect({
      provider: "gitlab",
      origin: "management",
      appDisplayName: "GitLab",
    });
    await owner.submitCredentials({
      provider: "gitlab",
      clientRequestId: "req-credential-wait",
      credentials: [{ name: "TOKEN", value: "synthetic-secret" }],
    });
    expect(owner.getSnapshot().write).toMatchObject({
      provider: "gitlab",
      state: "polling",
      operation: "connect",
      waiting: "github_app_installation_required",
    });
    expect(owner.getSnapshot().write.error).toBeUndefined();
    expect(clock.dueAt()).toEqual([1000]);
  });

  it("treats a waiting status reason beside a generic error as in progress", async () => {
    const clock = fakePollEnvironment();
    let statusCalls = 0;
    const owner = createWebuiConnectorWorkflows({
      pollEnvironment: clock.env,
      newRequestId: () => "req-reason",
      port: {
        connectorApps: async (request) => {
          if (request.action === "connect") {
            return { kind: "oauth", authorizationUrl: "https://example.invalid/auth" };
          }
          if (request.action === "getStatus") {
            statusCalls += 1;
            return {
              status: "error",
              statusReason: "github_app_installation_required",
            };
          }
          return { apps: [] };
        },
      },
    });
    await owner.beginConnect({
      provider: "github",
      origin: "management",
      appDisplayName: "GitHub",
    });
    await clock.advance(1000);
    expect(statusCalls).toBe(1);
    expect(owner.getSnapshot().write).toMatchObject({
      state: "polling",
      waiting: "github_app_installation_required",
    });
    expect(owner.getSnapshot().write.error).toBeUndefined();
  });
});
