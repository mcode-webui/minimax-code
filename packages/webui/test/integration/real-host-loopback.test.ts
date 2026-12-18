// The real-host loopback path: the production WebUI chain, end to end, in one
// process and against a real runtime host in an isolated data directory.
//
// `loopback-harness-path.test.ts` proves the network entrance, the registry, the
// dispatcher, the envelope and shutdown — but with a scripted stand-in behind the
// port, so it cannot say whether the real host answers. This file closes that
// half for everything that does not need a model: it boots the production
// assembly (`createWebuiRuntimeHost`, whose default factory is the real
// `createLocalRuntimeHostV2`), derives the port with the real
// `createHarnessPortFromHost`, registers the real operation registry, starts a
// real `WebuiService` on a real loopback socket, and drives it with a real `ws`
// client. No service, adapter, host or result in this path is replaced.
//
// What this file does NOT establish, and must not be read as establishing: a
// model turn. A fresh data directory carries no provider credential, and driving
// a turn to a repeatable model response needs a controlled model transport,
// which is the next slice. The boundary is stated here rather than implied by a
// green run.
//
// The data directory is a temporary one. The `version` assertion pins that the
// isolated path reached the host, so a run can never fall back to the operator's
// own `~/.minimax` without failing.
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chromium, expect as browserExpect } from "@playwright/test";
import { WebSocket } from "ws";
import type { RawData } from "ws";

import { createWebuiRuntimeHost } from "../../src/runtime/assembly.js";
import { createHarnessPortFromHost } from "../../src/runtime/harness/adapter.js";
import { WebuiTerminalManager } from "../../src/runtime/index.js";
import {
  WebuiService,
  createOperationRegistry,
} from "../../src/server/index.js";
import { WEBUI_PROTOCOL_VERSION } from "../../src/shared/envelope.js";
import { decodeWebuiOperationResult } from "../../src/shared/operation-codecs.js";
import { removeRealHostDataDir } from "./remove-real-host-data-dir.js";
import { DatabaseClient } from "../../../local-runtime-v2/src/infra/db/client.js";
import { ConnectorCloudClient } from "../../../local-runtime-v2/src/service/plugin-system/app/cloud-client.js";
import { PluginDesktopFacade } from "../../../local-runtime-v2/src/service/plugin-system/plugin/runtime/desktop-facade.js";
import { createCliManagementApplication } from "../../../local-runtime-v2/src/application/cli-management-application.js";
import { createLocalRuntimeHostV2 } from "../../../local-runtime-v2/src/runtime.js";

const CREDENTIAL_TOKEN = "real-host-loopback-token";

/**
 * The isolated data directory's config file, written before boot so the harness
 * does not copy the developer's own config in (see `bootRealHost`). Its content is
 * asserted after boot, so "the operator's config was not read" is a checked
 * property of the run rather than a comment.
 */
const CONFIG_MARKER_TEXT =
  "# webui real-host-loopback fixture — no provider entry, no credential.\n";

interface Booted {
  readonly service: WebuiService;
  readonly url: string;
  readonly tcpPort: number;
  readonly dataDir: string;
  readonly workspaceDir: string;
  readonly port: ReturnType<typeof createHarnessPortFromHost>;
  close(): Promise<void>;
}

const booted: Booted[] = [];
const previousDataDir = process.env.MINIMAX_DATA_DIR;

/**
 * Every case in this file runs offline.
 *
 * The real host fetches the official MiniMax model catalog on demand, and
 * that request is asynchronous: the host it was booted for can still be
 * waiting on it when the next case has already booted its own host in a
 * different data directory. The catalog is then persisted through
 * `replaceLocalManagedMinimaxProvider`, which resolves the config path at
 * write time — so the late write lands in whichever directory the process
 * points at by then, and a case finds its own fixture file replaced by the
 * previous case's model catalog.
 *
 * Nothing in this file is about the network, so the network is cut at the
 * door: a case that cannot reach a remote catalog cannot have one written
 * into its directory, whatever the runner's network happens to allow.
 */
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline catalog")));
});

afterEach(async () => {
  for (const entry of booted.splice(0)) await entry.close();
  if (previousDataDir === undefined) delete process.env.MINIMAX_DATA_DIR;
  else process.env.MINIMAX_DATA_DIR = previousDataDir;
});

/**
 * The production wiring of `scripts/run-webui-server.mjs`, with two deliberate
 * differences: the data directory is temporary, and `mcodeTools.prepare` is
 * stubbed — mcode-tools is a side capability the harness acquires alongside the
 * host, not part of the request path under test, and leaving it real would try
 * to install and launch a broker.
 */
async function bootRealHost(options: { readonly dev?: boolean; readonly serveBuiltClient?: boolean; readonly connectorClient?: ConnectorCloudClient; readonly syntheticAuth?: boolean } = {}): Promise<Booted> {
  const dataDir = await mkdtemp(join(tmpdir(), "webui-real-host-"));
  const workspaceDir = join(dataDir, "workspace");
  await mkdir(workspaceDir, { recursive: true });
  // Write the config file before the host boots. `ensureConfigFile()`
  // (`packages/config/src/config.ts:1799-1805`) copies the developer's own
  // `<home>/.minimax/config.yaml` into a derived data directory that has none —
  // deliberately, so a worktree daemon inherits the developer's keys — which is
  // the one path that would pull an operator's provider entries and api key into
  // this run. A file that already exists skips the copy, and the assertion in the
  // first case checks the file is still this one.
  await writeFile(join(dataDir, "config.yaml"), CONFIG_MARKER_TEXT, {
    mode: 0o600,
  });
  // Point the config resolution at this directory too — `MINIMAX_DATA_DIR` is what
  // `getDataDir()`/`getConfigPath()` read, and `@mavis/config` caches its snapshot
  // per process, so it has to be reset for each case.
  process.env.MINIMAX_DATA_DIR = dataDir;
  (await import("@mavis/config")).resetConfig();

  const assembled = await createWebuiRuntimeHost({
    dataDir,
    appVersion: "real-host-loopback",
    mcodeTools: {
      prepare: async () => ({
        requested: false,
        ready: false,
        category: "disabled" as const,
        ensureCommandPath: () => undefined,
        dispose: async () => undefined,
      }),
    },
    ...(options.syntheticAuth
      ? {
          factory: async (forwarded) =>
            await createLocalRuntimeHostV2({
              ...forwarded,
              authContextGetter: () => ({
                accessToken: "synthetic-access-token",
                realUserID: "synthetic-user",
              }),
            }),
        }
      : {}),
  });
  let host = assembled.host;
  if (options.connectorClient) {
    // Only the cloud boundary is synthetic; preserve the real management dispatcher,
    // desktop facade, runtime adapter and WebUI operation registry.
    const plugins = new PluginDesktopFacade({ connectorApps: options.connectorClient } as never);
    const management = createCliManagementApplication({ application: { plugins } } as never);
    if (!assembled.host.cliService) throw new Error("real host has no CLI service");
    const cliService = Object.create(assembled.host.cliService) as NonNullable<typeof assembled.host.cliService>;
    cliService.connectorApps = management.connectorApps;
    host = { ...assembled.host, cliService };
  }
  const port = createHarnessPortFromHost(host);
  const terminal = new WebuiTerminalManager();
  const service = new WebuiService({
    port,
    operations: createOperationRegistry(port, terminal),
    terminal,
    tcpPort: 0,
    credential: { token: CREDENTIAL_TOKEN },
    ...(options.dev ? { dev: true } : {}),
    ...(options.serveBuiltClient ? { clientDir: resolve("dist-webui/client") } : {}),
  });
  const info = await service.start();
  const entry: Booted = {
    service,
    url: `ws://127.0.0.1:${info.tcpPort}/?token=${info.credential.token}`,
    tcpPort: info.tcpPort,
    dataDir,
    workspaceDir,
    port,
    close: async () => {
      await service.close().catch(() => undefined);
      await assembled.host.apiHost.close().catch(() => undefined);
      await removeRealHostDataDir(dataDir);
    },
  };
  booted.push(entry);
  return entry;
}

interface Client {
  readonly ws: WebSocket;
  readonly closed: Promise<{ code: number }>;
  call(operation: string, body?: unknown): Promise<Record<string, unknown>>;
  close(): void;
}

function connect(url: string): Promise<Client> {
  const ws = new WebSocket(url);
  ws.on("error", () => undefined);
  const closed = new Promise<{ code: number }>((resolve) => {
    ws.once("close", (code) => resolve({ code }));
  });
  let counter = 0;
  const call = (operation: string, body?: unknown) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      const requestId = `r${(counter += 1)}`;
      const onMessage = (raw: RawData) => {
        let frame: Record<string, unknown>;
        try {
          frame = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
        } catch (error) {
          reject(error);
          return;
        }
        if (frame.requestId !== requestId) return;
        ws.off("message", onMessage);
        resolve(frame);
      };
      ws.on("message", onMessage);
      const frame: Record<string, unknown> = {
        protocolVersion: WEBUI_PROTOCOL_VERSION,
        kind: "request",
        requestId,
        operation,
      };
      if (body !== undefined) frame.body = body;
      ws.send(JSON.stringify(frame));
    });
  return once(ws, "open").then(() => ({
    ws,
    closed,
    call,
    close: () => ws.close(),
  }));
}

describe("real host over the loopback service", () => {
  it("sends production-default connector writes and official uninstall to the cloud", async () => {
    // This case boots the production assembly (no connector client override, no
    // account-write environment switch) and replaces only the external network
    // boundary, so the default wiring of initializePluginService and
    // PluginDesktopFacade is what answers. A synthetic auth context lets the
    // cloud requests reach the stubbed network instead of stopping at login.
    const outbound: { readonly url: string; readonly method: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      outbound.push({ url, method });
      const pathname = new URL(url).pathname;
      if (method === "GET" && /\/connectors\/github$/u.test(pathname)) {
        return Response.json({ connector: { provider: "github", display_name: "GitHub", auth_type: "oauth_mcp" } });
      }
      if (method === "POST" && /\/connectors\/github\/connect$/u.test(pathname)) {
        return Response.json({ authorization_url: "https://cloud.example.invalid/auth", status: "connecting" });
      }
      if (method === "DELETE" && /\/connectors\/github$/u.test(pathname)) {
        return Response.json({ status: "disconnected", revoked: true });
      }
      if (method === "POST" && /\/connectors\/gitlab\/connect$/u.test(pathname)) {
        return Response.json({ status: "connected" });
      }
      if (method === "POST" && /\/plugins\/official\/uninstall$/u.test(pathname)) {
        return Response.json({ source: 1, install_exists: false, enabled: false });
      }
      return Response.json({});
    }));
    const host = await bootRealHost({ dev: true, serveBuiltClient: true, syntheticAuth: true });
    const client = await connect(host.url);
    try {
      const connectFrame = await client.call("connectorApps", {
        action: "connect",
        input: { provider: "github", origin: "management", appDisplayName: "GitHub", clientRequestId: "req-a4-connect" },
      });
      expect(connectFrame).toMatchObject({ kind: "response" });
      const disconnectFrame = await client.call("connectorApps", {
        action: "disconnect",
        input: { provider: "github" },
      });
      expect(disconnectFrame).toMatchObject({ kind: "response" });
      const credentialsFrame = await client.call("connectorApps", {
        action: "connectWithCredentials",
        input: { provider: "gitlab", clientRequestId: "req-a4-credentials", credentials: [{ name: "TOKEN", value: "synthetic-secret" }] },
      });
      expect(credentialsFrame).toMatchObject({ kind: "response" });
      const uninstallFrame = await client.call("pluginManagement", {
        action: "uninstallPlugin",
        input: { pluginName: "github", source: 1 },
      });
      expect(uninstallFrame).not.toMatchObject({ kind: "error", code: "OFFICIAL_PLUGIN_UNINSTALL_DISABLED" });
      const writes = outbound.filter((entry) => entry.method !== "GET" && entry.method !== "HEAD");
      expect(writes.some((entry) => entry.method === "POST" && /\/connectors\/github\/connect/u.test(entry.url))).toBe(true);
      expect(writes.some((entry) => entry.method === "DELETE" && /\/connectors\/github(?:\?|$)/u.test(entry.url))).toBe(true);
      expect(writes.some((entry) => entry.method === "POST" && /\/connectors\/gitlab\/connect/u.test(entry.url))).toBe(true);
      expect(writes.some((entry) => entry.method === "POST" && /\/plugins\/github\/uninstall/u.test(entry.url))).toBe(true);
      for (const frame of [connectFrame, disconnectFrame, credentialsFrame, uninstallFrame]) {
        expect(String((frame as { code?: unknown }).code ?? "")).not.toMatch(/DISABLED/u);
      }
    } finally {
      client.close();
    }
  }, 120_000);

  it("sends connector writes through the mounted UI and runtime binding without leaking credentials", async () => {
    const requests: { method: string; path: string }[] = [];
    let githubConnected = true;
    const connector = { provider: "gitlab", display_name: "GitLab", status: "disconnected", auth_type: "credential_mcp", actions: { can_connect: true, can_disconnect: false }, credential_fields: [{ name: "TOKEN", label: "Token", type: "password", required: true }] };
    const transport = { request: async (request: { method?: string; path: string }) => {
      const method = request.method ?? "GET";
      requests.push({ method, path: request.path });
      if (method === "GET" && request.path.endsWith("/connected/list")) {
        return { apps: [connector, { provider: "github", display_name: "GitHub", status: githubConnected ? "connected" : "disconnected", actions: { can_disconnect: githubConnected } }] };
      }
      if (method === "GET" && request.path.endsWith("/gitlab")) return { connector };
      if (method === "POST" && request.path.endsWith("/gitlab/connect")) return { status: "connected" };
      if (method === "DELETE" && request.path.endsWith("/github")) {
        githubConnected = false;
        return { status: "disconnected", revoked: false };
      }
      throw new Error(`unexpected synthetic request: ${method} ${request.path}`);
    } };
    const cloud = new ConnectorCloudClient(transport as never);
    const host = await bootRealHost({ dev: true, serveBuiltClient: true, connectorClient: cloud });
    const created = await host.port.createSession({ name: "main", workspaceDir: host.workspaceDir });
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
      const responses: string[] = [];
      page.on("websocket", (socket) => socket.on("framereceived", ({ payload }) => responses.push(String(payload))));
      await page.goto(`http://127.0.0.1:${host.tcpPort}/?token=${CREDENTIAL_TOKEN}#session=${created.session?.sessionId}`);
      await page.getByRole("button", { name: "插件" }).first().click();
      await page.getByTestId("plugin-manage-trigger").click();
      await page.locator('.webui-plugin-category-filter[aria-label="插件管理分类"] button', { hasText: "应用" }).click();
      const apps = page.getByTestId("connector-apps-page");
      await apps.locator(".webui-plugin-row", { hasText: "GitLab" }).getByRole("button", { name: "待连接", exact: true }).click();
      const dialog = page.getByTestId("connector-credential-dialog");
      await browserExpect(dialog).toBeVisible();
      const secret = "synthetic-connector-secret";
      await dialog.getByTestId("connector-credential-field-TOKEN").fill(secret);
      await dialog.getByRole("button", { name: "提交连接" }).click();
      await browserExpect(dialog).toBeHidden();
      expect(requests.some((request) => request.method === "POST" && request.path.endsWith("/gitlab/connect"))).toBe(true);
      expect(responses.join("\n")).not.toContain(secret);
      const snapshot = await apps.evaluate((element) => {
        const key = Object.keys(element).find((name) => name.startsWith("__reactFiber$"));
        let fiber = key ? (element as unknown as Record<string, any>)[key] : undefined;
        while (fiber) {
          const owner = fiber.memoizedProps?.workflows;
          if (owner && typeof owner.getSnapshot === "function" && "write" in owner.getSnapshot()) return owner.getSnapshot();
          fiber = fiber.return;
        }
        throw new Error("connector owner not found in mounted tree");
      });
      expect(snapshot.write.state).toBe("succeeded");
      expect(JSON.stringify(snapshot)).not.toContain(secret);
      await apps.locator(".webui-plugin-row", { hasText: "GitHub" }).getByRole("button", { name: "断开连接", exact: true }).click();
      await browserExpect(page.getByTestId("connector-app-write-notice")).toHaveText(
        "已在 MiniMax 断开 GitHub 连接，但 GitHub 侧撤销未完成。如需撤销访问，请前往 GitHub 设置操作。",
      );
      expect(requests.some((request) => request.method === "DELETE" && request.path.endsWith("/github"))).toBe(true);
      await page.close();
    } finally {
      await browser.close();
    }
  }, 120_000);
  it("renders Agents management with a retired Builtin in the real host database", async () => {
    const host = await bootRealHost({ dev: true, serveBuiltClient: true });
    const database = new DatabaseClient({ dataDir: host.dataDir });
    try {
      database.rawDb.prepare(`INSERT INTO agents (
        agent_name, agent_role, framework_type, creation_source, main_session_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`).run("retired-builtin", "retired-builtin", "mavis", "builtin", "retired-builtin-history", 1, 1);
    } finally {
      database.close();
    }
    const client = await connect(host.url);
    try {
      const frame = await client.call("pluginManagement", {
        action: "listAgents",
        input: { limit: 100, include: "identity,persona,system_prompt,model" },
      });
      expect(frame).toMatchObject({ kind: "response" });
      const result = decodeWebuiOperationResult("pluginManagement", frame.body) as { agents: { name: string }[] };
      expect(result.agents.some((agent) => agent.name === "mavis")).toBe(true);
      expect(result.agents.some((agent) => agent.name === "retired-builtin")).toBe(false);
      // `bunny` is a seeded builtin in this roster now, so the retired probe uses a
      // name no current definition owns.
      expect(result.agents.some((agent) => agent.name === "bunny")).toBe(true);
      const browser = await chromium.launch({ headless: true });
      try {
        const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
        const errors: string[] = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(`http://127.0.0.1:${host.tcpPort}/?token=${CREDENTIAL_TOKEN}`);
        await page.getByRole("button", { name: "插件", exact: true }).first().click();
        await page.getByTestId("plugin-manage-trigger").click();
        await page.locator(".webui-plugin-category-filter button", { hasText: "Agents" }).click();
        await browserExpect(page.getByTestId("webui-agent-detail-name")).toHaveText("mavis");
        await browserExpect(page.getByText("Agent configuration agent.md: Agent configuration is missing.", { exact: false })).toHaveCount(0);
        await browserExpect(page.getByRole("button", { name: "retired-builtin", exact: true })).toHaveCount(0);
        await browserExpect(page.locator(".webui-agent-list-item")).toHaveCount(5);
        await page.locator(".webui-agent-list-item").filter({ hasText: "Worker" }).click();
        await browserExpect(page.getByTestId("webui-agent-detail-name")).toHaveText("worker");
        expect(errors).toEqual([]);
        if (process.env.WEBUI_AGENT_REVIEW_DIR) {
          await mkdir(process.env.WEBUI_AGENT_REVIEW_DIR, { recursive: true });
          await page.screenshot({ path: join(process.env.WEBUI_AGENT_REVIEW_DIR, "agents-management.png"), fullPage: true });
        }
      } finally {
        await browser.close();
      }
      const preserved = new DatabaseClient({ dataDir: host.dataDir });
      try {
        expect(preserved.rawDb.prepare("SELECT main_session_id FROM agents WHERE agent_name = ?").get("retired-builtin"))
          .toEqual({ main_session_id: "retired-builtin-history" });
      } finally {
        preserved.close();
      }
    } finally {
      client.close();
    }
  }, 120_000);

  it("lists builtin models on first boot without a reachable model catalog", async () => {
    // The scope is pinned to a test preset instead of being left unset. The
    // WebUI assembly resolves an unset scope to cn/prod, whose managed base
    // URL is the real production endpoint
    // (`https://agent.minimax.cn/mavis/api/v1/llm/v1`,
    // `packages/config/src/config.ts`), and the managed runtime fetches the
    // official model catalog from it on demand. A runner with internet would
    // therefore fetch that catalog and persist it into this data directory —
    // the one write the fixture below forbids — while a machine without it
    // would not. The test preset's endpoint does not resolve, so the first
    // boot has no remote catalog either way, and the case stops depending on
    // the machine's network.
    vi.stubEnv("MAVIS_REGION", "cn");
    vi.stubEnv("MAVIS_BUILD_ENV", "test");
    vi.stubEnv("__MAVIS_RUNTIME_MANAGED", undefined);
    let client: Client | undefined;
    try {
      const host = await bootRealHost();
      client = await connect(host.url);
      const frame = await client.call("listModels");
      expect(frame.kind).toBe("response");
      const models = decodeWebuiOperationResult("listModels", frame.body);
      expect(models.some((model) => model.providerId === "minimax" && model.enabled !== false)).toBe(true);
      expect(await readFile(join(host.dataDir, "config.yaml"), "utf8")).toBe(CONFIG_MARKER_TEXT);
    } finally {
      client?.close();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      (await import("@mavis/config")).resetConfig();
    }
    // The deadline is the file's own: this case boots the real host and calls
    // an operation over the loopback service, exactly as its four siblings do,
    // and they all run on 120s. This one alone fell back to Vitest's 5s
    // default, which a cold Windows runner does not always clear — the host
    // boot, the service start and the catalog read all have to fit inside it.
    // The assertions are unchanged.
  }, 120_000);

  it("answers a session round trip from the real host in an isolated data directory", async () => {
    const host = await bootRealHost();
    const client = await connect(host.url);

    // The isolated data directory reached the real host: a run that fell back
    // to the operator's own `~/.minimax` fails right here.
    const version = await client.call("version");
    expect(version.kind).toBe("response");
    expect(version.body).toMatchObject({
        version: "real-host-loopback",
        dataDir: host.dataDir,
      });

    // The config file the host booted with is still this file: the harness did
    // not copy the developer's own `<home>/.minimax/config.yaml` into the
    // isolated directory (which is what would bring an operator's providers and
    // api key into the run).
    expect(await readFile(join(host.dataDir, "config.yaml"), "utf8")).toBe(
        CONFIG_MARKER_TEXT,
      );

    const created = await client.call("createSession", {
        name: "main",
        workspaceDir: host.workspaceDir,
      });
    expect(created.kind).toBe("response");
    const session = (
      created.body as {
        session?: { sessionId?: string; workspaceDir?: string };
      }
    ).session;
    expect(typeof session?.sessionId).toBe("string");
    expect(session?.workspaceDir).toBe(host.workspaceDir);

    // Read back through a second operation: the session really landed in the
    // host's store, rather than being a value the first response carried.
    const listed = await client.call("listSessions", { name: "main" });
    const sessions = (listed.body as { sessions?: readonly { sessionId?: string }[] }).sessions;
    expect(sessions?.map((entry) => entry.sessionId)).toContain(
      session?.sessionId,
    );

    const messages = await client.call("getMessages", {
      id: session?.sessionId,
    });
    expect(messages.kind).toBe("response");
    expect(
      (messages.body as { messages?: readonly unknown[] }).messages,
    ).toEqual([]);

    await writeFile(
      join(host.workspaceDir, "canvas-input.txt"),
      "synthetic canvas input\n",
    );
    const canvas = await client.call("applyCanvas", {
      sessionId: session?.sessionId,
      operation: {
        schemaVersion: 1,
        operationId: "webui-canvas-add",
        mutations: [
          {
            kind: "add_file",
            nodeId: "webui-file",
            relativePath: "canvas-input.txt",
            layout: { x: 0, y: 0, width: 100, height: 100, zIndex: 0 },
          },
        ],
      },
    });
    expect(canvas.kind).toBe("response");
    expect(canvas.body).toMatchObject({
      operationId: "webui-canvas-add",
      document: {
        sessionId: session?.sessionId,
        nodes: [{ id: "webui-file" }],
      },
    });
    const persistedCanvas = await client.call("readCanvas", {
      sessionId: session?.sessionId,
    });
    expect(persistedCanvas.kind).toBe("response");
    expect(persistedCanvas.body).toMatchObject({
      nodes: [{ id: "webui-file" }],
    });

    // Exercise the production MCP service through the host adapter, operation
    // registry, WebuiService and a real loopback WebSocket. The client boundary
    // decoder is the same production codec used by the mounted WebUI client.
    const mcpList = await client.call("pluginManagement", {
      action: "listMcpServers",
    });
    expect(mcpList.kind).toBe("response");
    expect(
      decodeWebuiOperationResult("pluginManagement", mcpList.body),
    ).toEqual({ servers: [] });
    client.close();
    await client.closed;
  }, 120_000);

  it("renders and submits MCP management through the built client and production runtime", async () => {
    const host = await bootRealHost({ dev: true, serveBuiltClient: true });
    const created = await host.port.createSession({ name: "main", workspaceDir: host.workspaceDir });
    const sessionId = created.session?.sessionId;
    expect(sessionId).toBeTruthy();

    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({
        locale: "zh-CN",
        viewport: { width: 1440, height: 900 },
      });
      const requests: Record<string, unknown>[] = [];
      const responses: Record<string, unknown>[] = [];
      page.on("websocket", (socket) => {
        socket.on("framesent", ({ payload }) => {
          try {
            const frame = JSON.parse(String(payload)) as Record<string, unknown>;
            if (frame.kind === "request") requests.push(frame);
          } catch { /* Non-JSON protocol frames are not operation requests. */ }
        });
        socket.on("framereceived", ({ payload }) => {
          try {
            responses.push(JSON.parse(String(payload)) as Record<string, unknown>);
          } catch { /* Non-JSON protocol frames are not operation responses. */ }
        });
      });
      await page.goto(`http://127.0.0.1:${host.tcpPort}/?token=${CREDENTIAL_TOKEN}#session=${sessionId}`);
      const root = page.locator("#webui-root");
      const startupFallback = page.getByTestId("webui-startup-fallback");
      await browserExpect.poll(async () => await root.isVisible() || await startupFallback.isVisible())
        .toBe(true);
      if (await startupFallback.isVisible()) {
        throw new Error(`Built WebUI startup failed: ${await startupFallback.innerText()}`);
      }
      await page.getByRole("button", { name: "插件" }).first().click();
      await page.getByTestId("plugin-manage-trigger").click();
      await page.locator('.webui-plugin-category-filter button', { hasText: "MCP" }).click();
      await browserExpect(page.getByPlaceholder("搜索MCP...")).toBeVisible();
      await browserExpect(page.getByText("暂无内容")).toBeVisible();
      await browserExpect(page.getByText(/pluginManagement returned a body/u)).toHaveCount(0);

      const listRequest = requests.find((frame) =>
        frame.operation === "pluginManagement" &&
        (frame.body as { action?: string } | undefined)?.action === "listMcpServers",
      );
      expect(listRequest).toBeDefined();
      await browserExpect.poll(() => responses.some((frame) =>
        frame.requestId === listRequest?.requestId && frame.kind === "response" &&
        JSON.stringify(frame.body).includes('"servers":[]'),
      )).toBe(true);

      await page.getByTestId("plugin-create-trigger").click();
      await page.getByRole("menuitem", { name: "添加 MCP server" }).click();
      const dialog = page.getByRole("dialog", { name: "MCP Server" });
      await browserExpect(dialog).toBeVisible();
      const geometry = await dialog.evaluate((node) => {
        const backdrop = node.parentElement!;
        const backdropRect = backdrop.getBoundingClientRect();
        const rect = node.getBoundingClientRect();
        const surface = node as HTMLElement;
        const fields = node.querySelector(".webui-mcp-form-fields")!;
        const controls = [...fields.querySelectorAll("input:not([type=checkbox]), select")];
        return {
          backdropFixed: getComputedStyle(backdrop).position === "fixed",
          backdropCoversViewport: backdropRect.left <= 0 && backdropRect.top <= 0 &&
            backdropRect.right >= innerWidth && backdropRect.bottom >= innerHeight,
          // Centred in the mask, not in the window: the mask is what the surface
          // is laid out inside, and a scrollbar makes the window's centre differ
          // from it by a few pixels. The layout box is what centring is about —
          // the surface is measured while its enter motion is still running, and
          // `getBoundingClientRect` would carry that movement.
          centered: Math.abs(surface.offsetLeft + surface.offsetWidth / 2 - (backdropRect.left + backdropRect.width / 2)) < 3 &&
            Math.abs(surface.offsetTop + surface.offsetHeight / 2 - (backdropRect.top + backdropRect.height / 2)) < 3,
          insideViewport: rect.left >= 0 && rect.top >= 0 &&
            rect.right <= innerWidth && rect.bottom <= innerHeight,
          fieldsGrid: getComputedStyle(fields).display === "grid",
          controlsAligned: controls.length >= 3 && controls.every((control) => {
            const input = control.getBoundingClientRect();
            // The field contract owns the label, so the label is the control's
            // sibling rather than its ancestor: the field block holds both.
            const field = control.closest(".webui-field")!;
            const label = field.querySelector(".webui-field-label")!.getBoundingClientRect();
            return Math.abs(input.left - label.left) < 3 && Math.abs(input.width - label.width) < 3;
          }),
        };
      });
      expect(geometry).toEqual({
        backdropFixed: true,
        backdropCoversViewport: true,
        centered: true,
        insideViewport: true,
        fieldsGrid: true,
        controlsAligned: true,
      });
      await dialog.getByLabel("名称").fill("synthetic-disabled-mcp");
      await dialog.getByLabel("命令").fill("synthetic-mcp-command");
      await dialog.getByLabel("启用").uncheck();
      await dialog.getByRole("button", { name: "添加服务器" }).click();
      await browserExpect(dialog).toHaveCount(0);
      await browserExpect(page.locator(".webui-plugin-row").filter({ hasText: "synthetic-disabled-mcp" }))
        .toBeVisible();
      await browserExpect(page.getByText(/pluginManagement returned a body/u)).toHaveCount(0);

      const createRequest = requests.find((frame) =>
        frame.operation === "pluginManagement" &&
        (frame.body as { action?: string } | undefined)?.action === "createMcpServer",
      );
      expect(createRequest?.body).toMatchObject({
        action: "createMcpServer",
        input: {
          name: "synthetic-disabled-mcp",
          enabled: false,
          config: { transport: "stdio", command: "synthetic-mcp-command" },
        },
      });
    } finally {
      await browser.close();
    }
  }, 120_000);

  it("answers with the registry's own error frame for a body the validator rejects", async () => {
      const host = await bootRealHost();
      const client = await connect(host.url);

      // `isGoalEnabled` takes no body; a body is refused by its descriptor
      // before any host call. The frame the service writes is the registry's,
      // not a stub's.
      const refused = await client.call("isGoalEnabled", {});
      expect(refused.kind).toBe("error");
      expect(refused.code).toBe("invalid_body");
      expect(String(refused.message)).toContain("isGoalEnabled");

      client.close();
      await client.closed;
    }, 120_000);

  it("refuses a fresh connection once the service is closed", async () => {
      const host = await bootRealHost();
      const client = await connect(host.url);
      await client.call("version");
      client.close();
      await client.closed;

      await host.service.close();

      // `events.once` rejects when the socket errors while waiting for `open`,
      // which is the refusal ECONNREFUSED this asserts — same idiom as
      // `loopback-harness-path.test.ts`.
      const refused = new WebSocket(host.url);
      refused.on("error", () => undefined);
      await expect(once(refused, "open")).rejects.toThrow();
    }, 120_000);
});
