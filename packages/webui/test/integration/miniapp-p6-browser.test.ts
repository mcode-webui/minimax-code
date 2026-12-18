// P6 real-entry user paths that can be completed without accounts or external
// services: permission declarations/revocation in Chromium, pet degradation,
// and the shared-port shim's real-browser boundary.
//
// Every case boots the production WebUI host and the built client, launches the
// real Mini App runner for a local package, and drives Chromium. The packages
// are local fixtures, not the 14 Desktop cached packages; real accounts,
// external tools, models and the OS-open seam remain unverified.

import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import {
  chromium,
  expect as browserExpect,
  type Page,
} from "@playwright/test";

import {
  LOCAL_SOURCE,
  bootRealHost,
  closeAllBootedHosts,
  connect,
  publishLocalPackage,
  rowsOf,
  waitFor,
  type Client,
} from "./miniapp-real-flow-support.js";

const TOKEN = "miniapp-real-flow-token";

afterEach(async () => {
  await closeAllBootedHosts();
});

async function createSession(client: Client, workspaceDir: string): Promise<string> {
  const created = await client.call("createSession", { name: "main", workspaceDir });
  expect(created.kind, JSON.stringify(created)).toBe("response");
  const sessionId = (created.body as { session?: { sessionId?: string } } | undefined)
    ?.session?.sessionId;
  expect(typeof sessionId).toBe("string");
  return sessionId as string;
}

async function openApplications(page: Page, pluginId: string): Promise<void> {
  await page.getByRole("button", { name: "应用", exact: true }).click();
  await browserExpect(page.getByTestId("miniapp-apps-page")).toBeVisible();
  const grid = page.getByTestId("miniapp-mode-grid");
  if ((await grid.getAttribute("aria-pressed")) !== "true") await grid.click();
  await browserExpect(page.getByTestId(`miniapp-app-${pluginId}`)).toBeVisible();
}

async function runRowAction(page: Page, pluginId: string, name: string): Promise<void> {
  await page
    .getByTestId(`miniapp-app-${pluginId}`)
    .locator('button[aria-haspopup="menu"]')
    .click();
  await page.getByRole("menuitem", { name }).click();
}

/** Opens a workspace launcher tile, falling back to its overflow entry. */
async function openLauncherTile(
  page: Page,
  kind: "files" | "miniapp-picker",
): Promise<void> {
  const tile = page.getByTestId(`workspace-launcher-tile-${kind}`);
  if (await tile.isVisible()) {
    await tile.click();
    return;
  }
  await page.getByTestId("workspace-launcher-tile-more").click();
  await page.getByTestId(`workspace-launcher-overflow-${kind}`).click();
}

/** Opens a Mini App inline in the workspace panel, the surface that carries shell host state. */
async function openInlineMiniApp(page: Page, pluginId: string): Promise<void> {
  await page
    .getByTestId("workspace-panel-controls")
    .getByRole("button", { name: "浏览器" })
    .click();
  await browserExpect(page.getByTestId("workspace-panel")).toBeVisible();
  await openLauncherTile(page, "miniapp-picker");
  await page.getByTestId(`miniapp-picker-open-${pluginId}`).click();
  await browserExpect(page.getByTestId("miniapp-view-frame")).toBeVisible();
}

async function openPermissionsPanel(page: Page, pluginId: string): Promise<void> {
  await openApplications(page, pluginId);
  await runRowAction(page, pluginId, "权限");
  await browserExpect(page.getByTestId("miniapp-permissions")).toBeVisible();
}

/** One real HTTP model endpoint whose completion response stays open until the run is aborted. */
async function startHangingModelServer(): Promise<{
  readonly url: string;
  readonly prompts: string[];
  close(): Promise<void>;
}> {
  const prompts: string[] = [];
  const held: ServerResponse[] = [];
  const isContentReview = (url: string | undefined): boolean =>
    (url ?? "").startsWith("/mavis/api/v1/content") ||
    (url ?? "").startsWith("/mavis/api/v2/content");
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let body = "";
    req.on("data", (chunk: Buffer) => {
      body += chunk.toString("utf8");
    });
    req.on("end", () => {
      if (isContentReview(req.url)) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end('{"pass":true,"safe":true,"action":1,"errorCode":0}');
        return;
      }
      prompts.push(body);
      held.push(res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("hanging model stub did not bind a TCP port");
  }
  return {
    url: `http://127.0.0.1:${address.port}/v1`,
    prompts,
    close: async () => {
      for (const response of held.splice(0)) response.destroy();
      server.closeAllConnections?.();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error === undefined ? resolve() : reject(error)));
      });
    },
  };
}

async function launchApp(
  host: Awaited<ReturnType<typeof bootRealHost>>,
  pluginId: string,
): Promise<string> {
  const client = await connect(host.url);
  try {
    const opened = await client.call("openMiniApp", { pluginId });
    expect(opened.kind, JSON.stringify(opened)).toBe("response");
    return String((opened.body as { viewUrl?: unknown }).viewUrl);
  } finally {
    client.close();
  }
}

describe("P6 permissions in a real host and Chromium", () => {
  it("shows declared manifest permissions in two browser clients, revokes across them and remounts the device grant", async () => {
    const host = await bootRealHost({ dev: true, serveBuiltClient: true });
    const client = await connect(host.url);
    const pluginId = "p6.permissions";
    await publishLocalPackage(host.dataDir, pluginId, {
      permissions: {
        agent: ["run"],
        session: ["read"],
        tool: ["call"],
        device: ["microphone", "camera"],
        host: ["navigation.read"],
      },
    });
    const enabled = await client.call("pluginManagement", {
      action: "enablePlugin",
      input: { pluginName: pluginId, source: LOCAL_SOURCE },
    });
    expect(enabled.kind, JSON.stringify(enabled)).toBe("response");
    await waitFor(
      async () =>
        rowsOf(await client.call("listMiniApps")).find((row) => row.pluginId === pluginId),
      `${pluginId} to appear in the catalogue`,
    );
    const sessionId = await createSession(client, host.dataDir);

    const browser = await chromium.launch({ headless: true });
    try {
      const context = await browser.newContext({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
      const page1 = await context.newPage();
      const page2 = await context.newPage();
      page1.on("dialog", (dialog) => void dialog.accept());
      page2.on("dialog", (dialog) => void dialog.accept());
      const url = `http://127.0.0.1:${host.tcpPort}/?token=${TOKEN}#session=${sessionId}`;
      await Promise.all([page1.goto(url), page2.goto(url)]);
      await Promise.all([
        browserExpect(page1.locator("#webui-root")).toBeVisible(),
        browserExpect(page2.locator("#webui-root")).toBeVisible(),
      ]);

      await openApplications(page1, pluginId);
      await openApplications(page2, pluginId);
      await runRowAction(page1, pluginId, "权限");
      await runRowAction(page2, pluginId, "权限");

      const expected = [
        "agent:run",
        "session:read",
        "tool:call",
        "device:microphone",
        "device:camera",
        "host:navigation.read",
      ];
      for (const page of [page1, page2]) {
        await browserExpect(page.getByTestId("miniapp-permissions")).toBeVisible();
        const rows = await page
          .getByTestId("miniapp-permissions")
          .locator('[role="switch"]')
          .evaluateAll((switches) =>
            switches.map((node) => ({
              label: node.getAttribute("aria-label"),
              checked: node.getAttribute("aria-checked"),
            })),
          );
        expect(rows).toEqual(expected.map((id) => ({ label: id, checked: "true" })));
      }
      const microphone1 = page1.getByTestId("miniapp-permission-device:microphone");
      const microphone2 = page2.getByTestId("miniapp-permission-device:microphone");
      await microphone1.click();
      await browserExpect(microphone1).toHaveAttribute("aria-checked", "false");
      // The second real browser client receives the runtime's pushed list.
      await browserExpect(microphone2).toHaveAttribute("aria-checked", "false", { timeout: 10_000 });

      const listed = await client.call("listMiniAppPermissions", { pluginId });
      expect(listed.kind, JSON.stringify(listed)).toBe("response");
      const readItems = (listed.body as { items?: { id: string; enabled: boolean }[] }).items ?? [];
      expect(readItems.find((item) => item.id === "device:microphone")?.enabled).toBe(false);

      // Re-enable from the other browser client and observe it in the first.
      await microphone2.click();
      await browserExpect(microphone2).toHaveAttribute("aria-checked", "true");
      await browserExpect(microphone1).toHaveAttribute("aria-checked", "true", { timeout: 10_000 });

      // An undeclared permission is a refused write, not a new switch.
      const undeclared = await client.call("setMiniAppPermission", {
        pluginId,
        permission: "device:notifications",
        enabled: false,
      });
      expect(undeclared.kind, JSON.stringify(undeclared)).toBe("error");
      expect(JSON.stringify(undeclared)).toContain("MINIAPP_PERMISSION_UNKNOWN");

      // The standalone tab's frame carries the declared device grants and is
      // rebuilt when another client revokes one of them.
      await runRowAction(page1, pluginId, "打开");
      await browserExpect(page1.getByTestId("miniapp-view-frame")).toBeVisible();
      await openApplications(page1, pluginId);
      await browserExpect(page1.getByTestId(`miniapp-app-status-${pluginId}`)).toHaveAttribute(
        "data-status",
        "running",
      );
      const popupPromise = context.waitForEvent("page");
      await runRowAction(page1, pluginId, "查看");
      const popup = await popupPromise;
      await popup.waitForLoadState("domcontentloaded");
      const frame = popup.getByTestId("miniapp-view-frame");
      await browserExpect(frame).toBeVisible();
      await browserExpect(frame).toHaveAttribute("allow", "microphone; camera");
      await frame.evaluate((element) => {
        (element as unknown as { __p6OldFrame?: boolean }).__p6OldFrame = true;
      });
      await microphone2.click();
      await browserExpect(microphone2).toHaveAttribute("aria-checked", "false");
      await browserExpect(frame).toHaveAttribute("allow", "camera", { timeout: 10_000 });
      expect(
        await frame.evaluate((element) => Boolean((element as unknown as { __p6OldFrame?: boolean }).__p6OldFrame)),
      ).toBe(false);
      await popup.close();
      await context.close();
    } finally {
      await browser.close();
      client.close();
    }
  }, 180_000);
});

describe("P6 minimax-pet degradation in a real host and Chromium", () => {
  it("opens the pet manifest as an ordinary browser presentation, degrades its window request and can be stopped and uninstalled", async () => {
    const host = await bootRealHost({ dev: true, serveBuiltClient: true });
    const client = await connect(host.url);
    const pluginId = "minimax-pet";
    const page = `<!doctype html><html><head><title>MiniMax Pet</title></head><body>
<p id="marker">pet-p6-page</p><pre id="state">pending</pre>
<script>
window.miniapp.window.update({ mode: "window", clickThrough: true, alwaysOnTop: true, skipTaskbar: true, transparent: true })
  .then(function (state) { document.getElementById("state").textContent = JSON.stringify(state); })
  .catch(function (error) { document.getElementById("state").textContent = "error:" + error.message; });
</script></body></html>`;
    await publishLocalPackage(host.dataDir, pluginId, {
      page,
      manifestExtra: {
        agentAccess: ["session.read"],
        surface: {
          path: "/pet",
          window: {
            width: 280,
            height: 340,
            minWidth: 200,
            minHeight: 200,
            resizable: true,
            frame: false,
            transparent: true,
            alwaysOnTop: true,
            skipTaskbar: true,
            clickThrough: true,
          },
        },
      },
    });
    const enabled = await client.call("pluginManagement", {
      action: "enablePlugin",
      input: { pluginName: pluginId, source: LOCAL_SOURCE },
    });
    expect(enabled.kind, JSON.stringify(enabled)).toBe("response");
    await waitFor(
      async () =>
        rowsOf(await client.call("listMiniApps")).find((row) => row.pluginId === pluginId),
      `${pluginId} to appear in the catalogue`,
    );
    const sessionId = await createSession(client, host.dataDir);

    const browser = await chromium.launch({ headless: true });
    try {
      const context = await browser.newContext({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
      const page1 = await context.newPage();
      page1.on("dialog", (dialog) => void dialog.accept());
      await page1.goto(`http://127.0.0.1:${host.tcpPort}/?token=${TOKEN}#session=${sessionId}`);
      await browserExpect(page1.locator("#webui-root")).toBeVisible();
      await openApplications(page1, pluginId);
      await browserExpect(page1.getByTestId(`miniapp-app-status-${pluginId}`)).toHaveAttribute(
        "data-status",
        "stopped",
      );
      await runRowAction(page1, pluginId, "打开");
      await browserExpect(page1.getByTestId("miniapp-view-frame")).toBeVisible();
      const popupPromise = context.waitForEvent("page");
      await page1.getByTestId("miniapp-open-standalone").click();
      const popup = await popupPromise;
      await popup.waitForLoadState("domcontentloaded");
      const frame = popup.getByTestId("miniapp-view-frame");
      await browserExpect(frame).toBeVisible();
      await browserExpect(popup.frameLocator("iframe").getByText("pet-p6-page")).toBeVisible();

      // The page asked for a browser-internal floating box. It does not get a
      // native desktop window: clickThrough is always false here, and the
      // alwaysOnTop/skipTaskbar/frame fields are not native semantics.
      await browserExpect.poll(
        () => popup.frameLocator("iframe").locator("#state").textContent(),
        { timeout: 10_000 },
      ).toContain('"mode":"window"');
      const stateText = await popup.frameLocator("iframe").locator("#state").textContent();
      expect(stateText).toContain('"mode":"window"');
      expect(stateText).toContain('"clickThrough":false');
      expect(stateText).toContain('"transparent":true');
      // The page is told which Desktop-native fields the browser tab could not
      // honour, instead of the update looking like native success.
      expect(stateText).toContain('"ignored":["clickThrough","alwaysOnTop","skipTaskbar"]');
      await browserExpect(frame).toHaveCSS("position", "fixed");
      const box = await frame.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.width).toBeGreaterThanOrEqual(160);
      expect(box!.height).toBeGreaterThanOrEqual(160);
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(1440);
      expect(box!.y + box!.height).toBeLessThanOrEqual(900);
      await popup.close();
      // The pet's floating frame stays above the page (its own rule), so the
      // row menu is reached by keyboard while it is on screen.
      await openApplications(page1, pluginId);
      const rowMenu = page1.getByTestId(`miniapp-app-${pluginId}`).locator('button[aria-haspopup="menu"]');
      await rowMenu.focus();
      await page1.keyboard.press("Enter");
      const stopItem = page1.getByRole("menuitem", { name: "停止" });
      await stopItem.focus();
      await page1.keyboard.press("Enter");
      await browserExpect(page1.getByTestId(`miniapp-app-status-${pluginId}`)).toHaveAttribute(
        "data-status",
        "stopped",
      );
      await browserExpect(page1.getByTestId("miniapp-view-frame")).toHaveCount(0);

      // With the floating frame gone, the row menu is reachable by pointer.
      await runRowAction(page1, pluginId, "卸载");
      await browserExpect(page1.getByTestId(`miniapp-app-${pluginId}`)).toHaveCount(0);
      await context.close();
    } finally {
      await browser.close();
      client.close();
    }
  }, 180_000);
});

describe("P6 per-app origin isolation in real Chromium", () => {
  it("gives each Mini App its own browser origin, isolates storage/cookies/DOM and refuses the old shared path", async () => {
    const host = await bootRealHost({ dev: true, serveBuiltClient: true });
    const client = await connect(host.url);
    const pluginA = "origin.a";
    const pluginB = "origin.b";
    const pageFor = (marker: string) =>
      `<!doctype html><html><head><title>${marker}</title></head><body><p id="marker">${marker}</p></body></html>`;
    for (const [pluginId, marker] of [
      [pluginA, "origin-a-page"],
      [pluginB, "origin-b-page"],
    ] as const) {
      await publishLocalPackage(host.dataDir, pluginId, { page: pageFor(marker) });
      const enabled = await client.call("pluginManagement", {
        action: "enablePlugin",
        input: { pluginName: pluginId, source: LOCAL_SOURCE },
      });
      expect(enabled.kind, JSON.stringify(enabled)).toBe("response");
    }
    await waitFor(
      async () => {
        const rows = rowsOf(await client.call("listMiniApps"));
        return rows.filter((row) => row.pluginId === pluginA || row.pluginId === pluginB).length === 2
          ? rows
          : undefined;
      },
      "both origin fixture Mini Apps to appear",
    );
    const viewA = await launchApp(host, pluginA);
    const viewB = await launchApp(host, pluginB);
    const originA = new URL(viewA).origin;
    const originB = new URL(viewB).origin;
    expect(new URL(viewA).port).toBe(new URL(viewB).port);
    expect(originA).not.toBe(originB);
    expect(new URL(viewA).hostname).toMatch(/\.localhost$/u);

    const browser = await chromium.launch({ headless: true });
    try {
      const context = await browser.newContext({ locale: "zh-CN", viewport: { width: 1280, height: 800 } });
      const pageA = await context.newPage();
      const pageB = await context.newPage();
      await Promise.all([pageA.goto(viewA), pageB.goto(viewB)]);
      await Promise.all([
        browserExpect(pageA.getByText("origin-a-page")).toBeVisible(),
        browserExpect(pageB.getByText("origin-b-page")).toBeVisible(),
      ]);
      expect(await pageA.evaluate(() => location.origin)).toBe(originA);
      expect(await pageB.evaluate(() => location.origin)).toBe(originB);

      // Storage is natively partitioned by the browser origin: keys are not
      // prefixed by a shim and the other app's values are unreachable.
      expect(
        await pageA.evaluate(() => {
          localStorage.clear();
          localStorage.setItem("k", "A");
          return { value: localStorage.getItem("k"), keys: Object.keys(localStorage) };
        }),
      ).toEqual({ value: "A", keys: ["k"] });
      expect(
        await pageB.evaluate(() => {
          localStorage.clear();
          localStorage.setItem("k", "B");
          return { value: localStorage.getItem("k"), keys: Object.keys(localStorage) };
        }),
      ).toEqual({ value: "B", keys: ["k"] });
      expect(await pageA.evaluate(() => localStorage.getItem("k"))).toBe("A");

      await pageA.evaluate(() => {
        document.cookie = "sid=A; Path=/";
      });
      await pageB.evaluate(() => {
        document.cookie = "sid=B; Path=/";
      });
      expect(await pageA.evaluate(() => document.cookie)).toBe("sid=A");
      expect(await pageB.evaluate(() => document.cookie)).toBe("sid=B");
      const rawCookiesA = await pageA.evaluate(() =>
        Object.getOwnPropertyDescriptor(Document.prototype, "cookie")?.get?.call(document),
      );
      expect(rawCookiesA).toContain("sid=A");
      expect(rawCookiesA).not.toContain("sid=B");

      expect(
        await pageA.evaluate(async () => {
          const cache = await caches.open("probe");
          await cache.put("/x", new Response("A"));
          return caches.keys();
        }),
      ).toEqual(["probe"]);
      expect(await pageB.evaluate(() => caches.keys())).toEqual([]);

      const databasesA = await pageA.evaluate(async () => {
        await new Promise<void>((resolve, reject) => {
          const request = indexedDB.open("probe");
          request.onupgradeneeded = () => request.result.createObjectStore("s");
          request.onsuccess = () => {
            request.result.close();
            resolve();
          };
          request.onerror = () => reject(request.error);
        });
        return (await indexedDB.databases()).map((entry) => entry.name);
      });
      expect(databasesA).toEqual(["probe"]);
      expect(
        await pageB.evaluate(async () => (await indexedDB.databases()).map((entry) => entry.name)),
      ).toEqual([]);

      await pageA.evaluate(() => {
        const state = window as unknown as { __bc: BroadcastChannel; __bcGot: boolean };
        state.__bc = new BroadcastChannel("probe");
        state.__bcGot = false;
        state.__bc.onmessage = () => {
          state.__bcGot = true;
        };
      });
      await pageB.evaluate(() => {
        const channel = new BroadcastChannel("probe");
        channel.postMessage("B");
        setTimeout(() => channel.close(), 50);
      });
      await pageA.waitForTimeout(300);
      expect(
        await pageA.evaluate(() => (window as unknown as { __bcGot?: boolean }).__bcGot),
      ).toBe(false);
      await pageA.evaluate(() => (window as unknown as { __bc?: BroadcastChannel }).__bc?.close());

      // The browser origin boundary blocks the two residual bypasses the old
      // shim could not close: cross-origin DOM reads and cross-origin fetch.
      const framed = await pageA.evaluate(async (url) => {
        const iframe = document.createElement("iframe");
        iframe.src = url;
        document.body.appendChild(iframe);
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 3000);
          iframe.onload = () => {
            clearTimeout(timer);
            resolve();
          };
        });
        let read: string | null = null;
        let errorName: string | null = null;
        try {
          read = iframe.contentDocument?.body?.textContent ?? null;
        } catch (error) {
          errorName = error instanceof Error ? error.name : String(error);
        }
        if (read === null && errorName === null) {
          try {
            read = iframe.contentWindow?.document?.body?.textContent ?? null;
          } catch (error) {
            errorName = error instanceof Error ? error.name : String(error);
          }
        }
        iframe.remove();
        return { read, errorName };
      }, viewB);
      expect(framed.read ?? "").not.toContain("origin-b-page");

      const crossFetch = await pageA.evaluate(async (url) => {
        try {
          const response = await fetch(url);
          return { ok: true, status: response.status, text: await response.text() };
        } catch (error) {
          return { ok: false, errorName: error instanceof Error ? error.name : String(error) };
        }
      }, viewB);
      expect(crossFetch.ok).toBe(false);

      // The legacy shared origin/path route is not served in per-app mode.
      const proxyPort = new URL(viewA).port;
      const shared = await fetch(
        `http://127.0.0.1:${proxyPort}/${encodeURIComponent(pluginB)}/`,
      );
      expect(shared.status).toBe(404);
      expect(await shared.text()).toContain("No Mini App owns this origin");
      await context.close();
    } finally {
      await browser.close();
      client.close();
    }
  }, 180_000);
});

describe("P6 workspace file opening through fileHandlers in a real host and Chromium", () => {
  it("delivers a workspace file to the handler page, survives refresh/remount and clears on stop", async () => {
    const opened: string[] = [];
    const host = await bootRealHost({ dev: true, serveBuiltClient: true, openExternal: {
      opener: async (target) => { opened.push(target); },
      canOpenExternally: () => true,
      audit: () => undefined,
    } });
    const client = await connect(host.url);
    const pluginId = "p6.files";
    const workspaceDir = join(host.dataDir, "workspace");
    await mkdir(workspaceDir, { recursive: true });
    await writeFile(join(workspaceDir, "model.stl"), "solid model\n");
    await writeFile(join(workspaceDir, "part.stl"), "solid part\n");
    const pageHtml = `<!doctype html><html><head><title>P6 Files</title></head><body>
<p id="marker">files-page</p><pre id="doc"></pre><pre id="path"></pre>
<pre id="events">[]</pre><pre id="errors">[]</pre>
<script>
(function () {
  var events = [];
  var errors = [];
  function render() {
    document.getElementById("events").textContent = JSON.stringify(events);
    document.getElementById("errors").textContent = JSON.stringify(errors);
  }
  document.getElementById("doc").textContent = String(Math.random());
  document.getElementById("path").textContent = location.pathname;
  window.miniapp.files.subscribe(
    function (open) { events.push(open); render(); },
    { onError: function (error) { errors.push({ code: error && error.code, message: error && error.message }); render(); } }
  );
})();
</script></body></html>`;
    await publishLocalPackage(host.dataDir, pluginId, {
      page: pageHtml,
      manifestExtra: {
        fileHandlers: [{ id: "mesh", path: "/viewer", extensions: [".stl"] }],
      },
    });
    const enabled = await client.call("pluginManagement", {
      action: "enablePlugin",
      input: { pluginName: pluginId, source: LOCAL_SOURCE },
    });
    expect(enabled.kind, JSON.stringify(enabled)).toBe("response");
    await waitFor(
      async () => rowsOf(await client.call("listMiniApps")).find((row) => row.pluginId === pluginId),
      `${pluginId} to appear in the catalogue`,
    );
    const sessionId = await createSession(client, workspaceDir);

    const browser = await chromium.launch({ headless: true });
    try {
      const context = await browser.newContext({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await page.goto(`http://127.0.0.1:${host.tcpPort}/?token=${TOKEN}#session=${sessionId}`);
      await browserExpect(page.locator("#webui-root")).toBeVisible();
      await page
        .getByTestId("workspace-panel-controls")
        .getByRole("button", { name: "浏览器" })
        .click();
      await browserExpect(page.getByTestId("workspace-panel")).toBeVisible();
      await openLauncherTile(page, "files");
      const tree = page.getByRole("complementary", { name: "工作区文件树" });
      await browserExpect(tree.getByRole("button", { name: "model.stl", exact: true })).toBeVisible();
      await tree.getByRole("button", { name: "model.stl", exact: true }).click();
      const openButton = page.getByTestId(`workspace-file-open-in-miniapp-${pluginId}`);
      await browserExpect(openButton).toBeVisible();
      await openButton.click();

      const frameElement = page.getByTestId("miniapp-view-frame");
      await browserExpect(frameElement).toBeVisible();
      const frame = page.frameLocator('[data-testid="miniapp-view-frame"]');
      await browserExpect(frame.locator("#marker")).toBeVisible();
      await browserExpect.poll(() => frame.locator("#path").textContent()).toBe("/viewer");
      await browserExpect
        .poll(() => frame.locator("#events").textContent(), { timeout: 15_000 })
        .toContain('"handlerId":"mesh"');
      const first = JSON.parse((await frame.locator("#events").textContent()) ?? "[]");
      expect(first).toEqual([
        {
          handlerId: "mesh",
          files: [
            {
              path: join(workspaceDir, "model.stl"),
              name: "model.stl",
              extension: ".stl",
            },
          ],
        },
      ]);
      expect(await frame.locator("#errors").textContent()).toBe("[]");

      // Refresh remounts the same URL: the replacement document subscribes again
      // and starts with an empty queue, not the previous document's event.
      const docBeforeRefresh = await frame.locator("#doc").textContent();
      await page.getByTestId("miniapp-refresh").click();
      await browserExpect.poll(() => frame.locator("#doc").textContent()).not.toBe(docBeforeRefresh);
      await browserExpect.poll(() => frame.locator("#events").textContent()).toBe("[]");

      // A second workspace file is queued by the new presentation and replayed once
      // its document subscribes.
      await page.getByRole("tab", { name: /model\.stl/u }).click();
      await browserExpect(tree.getByRole("button", { name: "part.stl", exact: true })).toBeVisible();
      await tree.getByRole("button", { name: "part.stl", exact: true }).click();
      await browserExpect(openButton).toBeVisible();
      await openButton.click();
      await browserExpect(frameElement).toBeVisible();
      await browserExpect
        .poll(() => frame.locator("#path").textContent(), { timeout: 15_000 })
        .toBe("/viewer");
      await browserExpect
        .poll(() => frame.locator("#events").textContent(), { timeout: 15_000 })
        .toContain('"name":"part.stl"');
      const second = JSON.parse((await frame.locator("#events").textContent()) ?? "[]");
      expect(second).toEqual([
        {
          handlerId: "mesh",
          files: [
            {
              path: join(workspaceDir, "part.stl"),
              name: "part.stl",
              extension: ".stl",
            },
          ],
        },
      ]);

      expect(opened).toEqual([]);
      // Stopping tears the page down; no stale frame or queued file open survives.
      await page.getByTestId("miniapp-stop").click();
      await browserExpect(frameElement).toHaveCount(0);

      // The separate system action reaches the same injected opener.
      await page.getByRole("tab", { name: /part\.stl/u }).click();
      await page.getByTestId("workspace-open-external").click();
      await browserExpect.poll(() => opened.length).toBe(1);
      expect(opened[0]).toBe(join(workspaceDir, "part.stl"));
      await context.close();
    } finally {
      await browser.close();
      client.close();
    }
  }, 180_000);
});

describe("P6 host UI/navigation state operations and permission failure in the real shell", () => {
  it("serves host UI/navigation state, opens settings on a user gesture, explains notifications and ends navigation on revocation", async () => {
    const host = await bootRealHost({ dev: true, serveBuiltClient: true });
    const client = await connect(host.url);
    const pluginId = "p6.shell";
    const pageHtml = `<!doctype html><html><head><title>P6 Shell</title></head><body>
<p id="marker">shell-state-page</p>
<pre id="ui-state">pending</pre><pre id="ui-events">[]</pre><pre id="ui-error"></pre>
<pre id="nav-state">pending</pre><pre id="nav-events">[]</pre><pre id="nav-error"></pre>
<pre id="open-result"></pre>
<pre id="check-nav"></pre><pre id="check-ui"></pre>
<pre id="resub-state"></pre><pre id="resub-error"></pre>
<button id="open-settings" type="button">open-settings</button>
<button id="check-nav-button" type="button">check-nav</button>
<button id="check-ui-button" type="button">check-ui</button>
<button id="resubscribe-nav" type="button">resubscribe-nav</button>
<script>
(function () {
  function set(id, value) {
    document.getElementById(id).textContent = typeof value === "string" ? value : JSON.stringify(value);
  }
  function failure(error) {
    if (error && typeof error === "object") return { code: error.code, message: error.message };
    return { message: String(error) };
  }
  var uiEvents = [];
  var navEvents = [];
  window.miniapp.host.ui.getState().then(
    function (state) { set("ui-state", state); },
    function (error) { set("ui-state", { error: failure(error) }); }
  );
  window.miniapp.host.ui.subscribe(
    function (state) { uiEvents.push(state); set("ui-events", uiEvents); },
    { onError: function (error) { set("ui-error", failure(error)); } }
  );
  window.miniapp.host.navigation.getState().then(
    function (state) { set("nav-state", state); },
    function (error) { set("nav-state", { error: failure(error) }); }
  );
  window.miniapp.host.navigation.subscribe(
    function (state) { navEvents.push(state); set("nav-events", navEvents); set("nav-state", state); },
    { onError: function (error) { set("nav-error", failure(error)); } }
  );
  document.getElementById("open-settings").addEventListener("click", function () {
    window.miniapp.host.navigation.open({ id: "settings" }).then(
      function (result) { set("open-result", { ok: true, result: result }); },
      function (error) { set("open-result", { ok: false, error: failure(error) }); }
    );
  });
  document.getElementById("check-nav-button").addEventListener("click", function () {
    window.miniapp.host.navigation.getState().then(
      function (state) { set("check-nav", { ok: true, state: state }); },
      function (error) { set("check-nav", { ok: false, error: failure(error) }); }
    );
  });
  document.getElementById("check-ui-button").addEventListener("click", function () {
    window.miniapp.host.ui.getState().then(
      function (state) { set("check-ui", { ok: true, state: state }); },
      function (error) { set("check-ui", { ok: false, error: failure(error) }); }
    );
  });
  document.getElementById("resubscribe-nav").addEventListener("click", function () {
    set("resub-error", "none");
    window.miniapp.host.navigation.subscribe(
      function (state) { set("resub-state", state); },
      { onError: function (error) { set("resub-error", failure(error)); } }
    );
  });
})();
</script></body></html>`;
    await publishLocalPackage(host.dataDir, pluginId, {
      page: pageHtml,
      permissions: {
        device: ["notifications"],
        host: ["navigation.read"],
      },
    });
    const enabled = await client.call("pluginManagement", {
      action: "enablePlugin",
      input: { pluginName: pluginId, source: LOCAL_SOURCE },
    });
    expect(enabled.kind, JSON.stringify(enabled)).toBe("response");
    await waitFor(
      async () => rowsOf(await client.call("listMiniApps")).find((row) => row.pluginId === pluginId),
      `${pluginId} to appear in the catalogue`,
    );
    const sessionId = await createSession(client, join(host.dataDir, "workspace"));

    const browser = await chromium.launch({ headless: true });
    try {
      const context = await browser.newContext({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
      const main = await context.newPage();
      const admin = await context.newPage();
      await main.goto(`http://127.0.0.1:${host.tcpPort}/?token=${TOKEN}#session=${sessionId}`);
      await browserExpect(main.locator("#webui-root")).toBeVisible();
      await openInlineMiniApp(main, pluginId);
      const frame = main.frameLocator('[data-testid="miniapp-view-frame"]');
      await browserExpect(frame.locator("#marker")).toBeVisible();

      const readJson = async (locator: ReturnType<Page["locator"]>): Promise<unknown> => {
        const text = await locator.textContent();
        return text === null ? null : JSON.parse(text);
      };
      await browserExpect.poll(() => frame.locator("#ui-state").textContent()).not.toBe("pending");
      const uiState = (await readJson(frame.locator("#ui-state"))) as {
        theme?: string;
        language?: string;
      };
      expect(uiState.theme).toBe("light");
      expect(["zh-CN", "en"]).toContain(uiState.language);
      await browserExpect.poll(() => frame.locator("#nav-state").textContent()).not.toBe("pending");
      const navigationState = (await readJson(frame.locator("#nav-state"))) as {
        key?: string;
        view?: string;
        overlay?: unknown;
      };
      expect(typeof navigationState.key).toBe("string");
      expect(["home", "conversation", "plugins", "schedule", "other"]).toContain(
        navigationState.view,
      );
      expect(
        (await main.getByTestId("miniapp-view-frame").getAttribute("allow")) ?? "",
      ).not.toContain("notifications");

      // A real user click inside the frame opens the shell's settings overlay.
      // (Playwright's headless browser reports transient activation as active on
      // every page, so the no-gesture refusal stays pinned by the host-bridge unit.)
      await frame.locator("#open-settings").click();
      await browserExpect(main.locator('[role="dialog"][aria-label="设置"]')).toBeVisible();
      await browserExpect.poll(() => frame.locator("#open-result").textContent()).toContain(
        '"status":"opened"',
      );
      await browserExpect
        .poll(async () => {
          const events = (await readJson(frame.locator("#nav-events"))) as Array<{
            overlay?: { type?: string } | null;
          }>;
          return events.at(-1)?.overlay?.type;
        })
        .toBe("settings");

      // Clicking dark mode changes the shell's document theme and pushes it to host.ui subscribers.
      await main.locator(".mavis-settings-theme-option", { hasText: "深色模式" }).click();
      await browserExpect.poll(() => main.locator("html").getAttribute("class")).toContain("dark");
      await browserExpect
        .poll(async () => {
          const events = (await readJson(frame.locator("#ui-events"))) as Array<{ theme?: string }>;
          return events.at(-1)?.theme;
        })
        .toBe("dark");
      await main.getByRole("button", { name: "返回应用" }).click();
      await browserExpect(main.locator('[role="dialog"][aria-label="设置"]')).toHaveCount(0);
      await browserExpect
        .poll(async () => {
          const events = (await readJson(frame.locator("#nav-events"))) as Array<{
            overlay?: unknown;
          }>;
          return events.at(-1)?.overlay;
        })
        .toBeNull();

      // A second browser client reads the permission panel: the notification
      // switch says it delivers through the WebUI host's browser notification
      // channel, not as a desktop OS notification.
      await admin.goto(`http://127.0.0.1:${host.tcpPort}/?token=${TOKEN}#session=${sessionId}`);
      await browserExpect(admin.locator("#webui-root")).toBeVisible();
      await openPermissionsPanel(admin, pluginId);
      await browserExpect(admin.getByTestId("miniapp-permission-host:navigation.read")).toHaveAttribute(
        "aria-checked",
        "true",
      );
      await browserExpect(admin.getByTestId("miniapp-permission-device:notifications")).toHaveAttribute(
        "aria-checked",
        "true",
      );
      const note = admin.getByTestId("miniapp-permission-note-device:notifications");
      await browserExpect(note).toBeVisible();
      await browserExpect(note).toContainText("宿主");
      await browserExpect(note).toContainText("浏览器");
      await browserExpect(note).toContainText("不是桌面系统原生通知");
      await browserExpect(
        admin.getByTestId("miniapp-permission-note-host:navigation.read"),
      ).toHaveCount(0);

      // Revoking navigation in the other client ends the framed page's live
      // subscription with permission_denied; UI preferences stay available.
      await admin.getByTestId("miniapp-permission-host:navigation.read").click();
      await browserExpect(
        admin.getByTestId("miniapp-permission-host:navigation.read"),
      ).toHaveAttribute("aria-checked", "false");
      await browserExpect
        .poll(() => frame.locator("#nav-error").textContent(), { timeout: 10_000 })
        .not.toBe("");
      const navError = (await readJson(frame.locator("#nav-error"))) as {
        code?: string;
        message?: string;
      };
      expect(`${navError.code ?? ""} ${navError.message ?? ""}`.toLowerCase()).toContain(
        "permission_denied",
      );
      await frame.locator("#check-nav-button").click();
      await browserExpect
        .poll(() => frame.locator("#check-nav").textContent(), { timeout: 10_000 })
        .not.toBe("");
      const checkedNav = (await readJson(frame.locator("#check-nav"))) as {
        ok?: boolean;
        error?: { code?: string; message?: string };
      };
      expect(checkedNav.ok).toBe(false);
      expect(
        `${checkedNav.error?.code ?? ""} ${checkedNav.error?.message ?? ""}`.toLowerCase(),
      ).toContain("permission_denied");
      await frame.locator("#check-ui-button").click();
      await browserExpect
        .poll(() => frame.locator("#check-ui").textContent(), { timeout: 10_000 })
        .not.toBe("");
      const checkedUi = (await readJson(frame.locator("#check-ui"))) as {
        ok?: boolean;
        state?: { theme?: string };
      };
      expect(checkedUi.ok).toBe(true);
      expect(checkedUi.state?.theme).toBe("dark");

      // Re-enabling in the other client allows a fresh navigation subscription.
      await admin.getByTestId("miniapp-permission-host:navigation.read").click();
      await browserExpect(
        admin.getByTestId("miniapp-permission-host:navigation.read"),
      ).toHaveAttribute("aria-checked", "true");
      await frame.locator("#resubscribe-nav").click();
      await browserExpect
        .poll(() => frame.locator("#resub-state").textContent(), { timeout: 10_000 })
        .not.toBe("");
      const resubscribed = (await readJson(frame.locator("#resub-state"))) as {
        key?: string;
        view?: string;
      };
      expect(typeof resubscribed.key).toBe("string");
      expect(["home", "conversation", "plugins", "schedule", "other"]).toContain(
        resubscribed.view,
      );
      expect(await frame.locator("#resub-error").textContent()).toBe("none");
      await context.close();
    } finally {
      await browser.close();
      client.close();
    }
  }, 180_000);
});

describe("P6 cross-runtime permission revocation in two real runtimes and Chromium", () => {
  it("converges an active run, observe and navigation subscription when another runtime sharing the data directory revokes those permissions", async () => {
    const stub = await startHangingModelServer();
    const previousBuildEnv = process.env.MAVIS_BUILD_ENV;
    const previousRegion = process.env.MAVIS_REGION;
    const dataDir = await mkdtemp(join(tmpdir(), "webui-miniapp-cross-runtime-"));
    const pluginId = "p6.crossruntime";
    const configYaml = [
      "defaultModel: custom_provider:stub/stub-model",
      "contentReview:",
      `  testBaseURL: ${stub.url.replace(/\/v1$/u, "")}`,
      "custom_provider:",
      "  stub:",
      "    name: Stub",
      "    api: openai-completions",
      "    options:",
      `      baseURL: ${stub.url}`,
      "      apiKey: stub-key",
      "    models:",
      "      stub-model:",
      "        id: stub-model",
      "        name: Stub Model",
      "        tool_call: true",
      "        limit:",
      "          context: 100000",
      "          output: 4096",
      "        modalities:",
      "          input: [text]",
      "          output: [text]",
      "",
    ].join("\n");
    const pageHtml = `<!doctype html><html><head><title>P6 Cross Runtime</title></head><body>
<p id="marker">cross-runtime-page</p>
<pre id="nav-state">pending</pre><pre id="nav-events">[]</pre><pre id="nav-error"></pre>
<pre id="observe-status">starting</pre><pre id="run-status">starting</pre>
<pre id="check-nav-result"></pre>
<button id="check-nav" type="button">check-nav</button>
<script>
(function () {
  function set(id, value) {
    document.getElementById(id).textContent = typeof value === "string" ? value : JSON.stringify(value);
  }
  function failure(error) {
    if (error && typeof error === "object") return { code: error.code, message: error.message };
    return { message: String(error) };
  }
  var navEvents = [];
  window.miniapp.host.navigation.subscribe(
    function (state) { navEvents.push(state); set("nav-events", navEvents); set("nav-state", state); },
    { onError: function (error) { set("nav-error", failure(error)); } }
  );
  document.getElementById("check-nav").addEventListener("click", function () {
    window.miniapp.host.navigation.getState().then(
      function (state) { set("check-nav-result", { ok: true, state: state }); },
      function (error) { set("check-nav-result", { ok: false, error: failure(error) }); }
    );
  });
  set("observe-status", "subscribing");
  window.miniapp.session.observe({ all: true }, { onEvent: function () {} }).then(
    function () { set("observe-status", "resolved"); },
    function (error) { set("observe-status", { rejected: failure(error) }); }
  );
  set("run-status", "running");
  window.miniapp.agent.run({ text: "hold the cross-runtime run open" }).then(
    function (result) { set("run-status", { resolved: result }); },
    function (error) { set("run-status", { rejected: failure(error) }); }
  );
})();
</script></body></html>`;
    await publishLocalPackage(dataDir, pluginId, {
      page: pageHtml,
      permissions: {
        agent: ["run"],
        session: ["read"],
        host: ["navigation.read"],
      },
    });
    process.env.MAVIS_BUILD_ENV = "test";
    process.env.MAVIS_REGION = "cn";
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    let clientA: Client | undefined;
    let clientB: Client | undefined;
    try {
      // Two real hosts over the same data directory: the account and its SQLite
      // records are shared, while each process keeps its own in-memory gateways.
      const hostA = await bootRealHost({
        dataDir,
        configYaml,
        removeDataDirOnClose: true,
      });
      const hostB = await bootRealHost({
        dataDir,
        configYaml,
        removeDataDirOnClose: true,
        dev: true,
        serveBuiltClient: true,
      });
      clientA = await connect(hostA.url);
      clientB = await connect(hostB.url);
      const sessionId = await createSession(clientB, join(dataDir, "workspace"));

      browser = await chromium.launch({ headless: true });
      const context = await browser.newContext({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await page.goto(`http://127.0.0.1:${hostB.tcpPort}/?token=${TOKEN}#session=${sessionId}`);
      await browserExpect(page.locator("#webui-root")).toBeVisible();
      await openInlineMiniApp(page, pluginId);
      const frame = page.frameLocator('[data-testid="miniapp-view-frame"]');
      await browserExpect(frame.locator("#marker")).toBeVisible();
      await browserExpect.poll(() => frame.locator("#nav-state").textContent()).not.toBe("pending");
      await browserExpect
        .poll(() => stub.prompts.some((body) => body.includes("hold the cross-runtime run open")), {
          timeout: 30_000,
        })
        .toBe(true);
      expect(await frame.locator("#run-status").textContent()).toBe("running");
      expect(await frame.locator("#observe-status").textContent()).toBe("subscribing");

      for (const permission of ["agent:run", "session:read", "host:navigation.read"]) {
        const revoked = await clientA.call("setMiniAppPermission", {
          pluginId,
          permission,
          enabled: false,
        });
        expect(revoked.kind, JSON.stringify(revoked)).toBe("response");
      }

      await browserExpect
        .poll(() => frame.locator("#run-status").textContent(), { timeout: 20_000 })
        .not.toBe("running");
      const runOutcome = JSON.parse((await frame.locator("#run-status").textContent()) ?? "null") as {
        resolved?: { status?: string };
        rejected?: unknown;
      };
      expect(runOutcome.resolved?.status).toBe("aborted");
      await browserExpect
        .poll(() => frame.locator("#observe-status").textContent(), { timeout: 20_000 })
        .toBe("resolved");
      await browserExpect
        .poll(() => frame.locator("#nav-error").textContent(), { timeout: 20_000 })
        .not.toBe("");
      const navError = JSON.parse((await frame.locator("#nav-error").textContent()) ?? "null") as {
        code?: string;
        message?: string;
      };
      expect(`${navError.code ?? ""} ${navError.message ?? ""}`.toLowerCase()).toContain(
        "permission_denied",
      );
      await frame.locator("#check-nav").click();
      await browserExpect
        .poll(() => frame.locator("#check-nav-result").textContent(), { timeout: 10_000 })
        .not.toBe("");
      const checkedNav = JSON.parse(
        (await frame.locator("#check-nav-result").textContent()) ?? "null",
      ) as { ok?: boolean; error?: { code?: string; message?: string } };
      expect(checkedNav.ok).toBe(false);
      expect(
        `${checkedNav.error?.code ?? ""} ${checkedNav.error?.message ?? ""}`.toLowerCase(),
      ).toContain("permission_denied");

      const listed = await clientB.call("listMiniAppPermissions", { pluginId });
      expect(listed.kind, JSON.stringify(listed)).toBe("response");
      const items = (listed.body as { items?: { id: string; enabled: boolean }[] } | undefined)
        ?.items ?? [];
      for (const permission of ["agent:run", "session:read", "host:navigation.read"]) {
        expect(
          items.find((item) => item.id === permission)?.enabled,
          `${permission} on the second runtime`,
        ).toBe(false);
      }
      await context.close();
    } finally {
      if (browser) await browser.close();
      clientA?.close();
      clientB?.close();
      if (previousBuildEnv === undefined) delete process.env.MAVIS_BUILD_ENV;
      else process.env.MAVIS_BUILD_ENV = previousBuildEnv;
      if (previousRegion === undefined) delete process.env.MAVIS_REGION;
      else process.env.MAVIS_REGION = previousRegion;
      await stub.close();
    }
  }, 240_000);
});

describe("P6 host-delivered notifications in a real browser", () => {
  it("delivers while device:notifications is on, revokes and denies when off, and updates the open page", async () => {
    const host = await bootRealHost({ dev: true, serveBuiltClient: true });
    const client = await connect(host.url);
    const pluginId = "p6.notifications";
    const pageHtml = `<!doctype html><html><head><title>P6 Notifications</title></head><body>
<p id="marker">notifications-page</p><pre id="doc-id"></pre>
<pre id="permission">pending</pre><pre id="shown-count">0</pre><pre id="closed-count">0</pre>
<pre id="title-shown"></pre><pre id="error"></pre><pre id="host-show-result"></pre>
<button id="notify" type="button">notify</button>
<button id="request" type="button">request</button>
<button id="host-show" type="button">host-show</button>
<script>
(function () {
  document.getElementById("doc-id").textContent = String(Math.random());
  function set(id, value) {
    document.getElementById(id).textContent = typeof value === "string" ? value : JSON.stringify(value);
  }
  var shown = 0;
  var closed = 0;
  function updatePermission() { set("permission", Notification.permission); }
  updatePermission();
  setInterval(updatePermission, 100);
  document.getElementById("request").addEventListener("click", function () {
    Notification.requestPermission().then(
      function (permission) { set("permission", permission); },
      function (error) { set("error", "request:" + (error && error.message ? error.message : error)); }
    );
  });
  document.getElementById("notify").addEventListener("click", function () {
    try {
      var notification = new Notification("hello from page", { body: "body-text" });
      notification.onshow = function () {
        shown += 1;
        set("shown-count", String(shown));
        set("title-shown", notification.title + "|" + notification.body);
      };
      notification.onclose = function () {
        closed += 1;
        set("closed-count", String(closed));
      };
      notification.onerror = function (event) {
        set("error", "notify:" + (event && event.error && event.error.message ? event.error.message : "error"));
      };
    } catch (error) {
      set("error", "throw:" + (error && error.message ? error.message : error));
    }
  });
  document.getElementById("host-show").addEventListener("click", function () {
    window.miniapp.host.notifications.show({ title: "host api", body: "via bridge" }).then(
      function (result) { set("host-show-result", { ok: true, result: result }); },
      function (error) {
        set("host-show-result", {
          ok: false,
          error: { code: error && error.code, message: error && error.message }
        });
      }
    );
  });
})();
</script></body></html>`;
    await publishLocalPackage(host.dataDir, pluginId, {
      page: pageHtml,
      permissions: { device: ["notifications"] },
    });
    const enabled = await client.call("pluginManagement", {
      action: "enablePlugin",
      input: { pluginName: pluginId, source: LOCAL_SOURCE },
    });
    expect(enabled.kind, JSON.stringify(enabled)).toBe("response");
    await waitFor(
      async () => rowsOf(await client.call("listMiniApps")).find((row) => row.pluginId === pluginId),
      `${pluginId} to appear in the catalogue`,
    );
    const sessionId = await createSession(client, join(host.dataDir, "workspace"));
    const origin = `http://127.0.0.1:${host.tcpPort}`;
    const url = `${origin}/?token=${TOKEN}#session=${sessionId}`;
    // New headless Chromium supports the real Notification API; Playwright's
    // default headless shell reports Notification.permission as denied.
    const browser = await chromium.launch({ headless: true, channel: "chromium" });
    try {
      const context = await browser.newContext({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
      await context.grantPermissions(["notifications"], { origin });
      const main = await context.newPage();
      const admin = await context.newPage();
      await main.goto(url);
      await browserExpect(main.locator("#webui-root")).toBeVisible();
      expect(await main.evaluate(() => Notification.permission)).toBe("granted");
      await openInlineMiniApp(main, pluginId);
      const frame = main.frameLocator('[data-testid="miniapp-view-frame"]');
      await browserExpect(frame.locator("#marker")).toBeVisible();
      const docId = await frame.locator("#doc-id").textContent();
      await browserExpect.poll(() => frame.locator("#permission").textContent()).toBe("granted");

      await browserExpect(frame.locator("#notify")).toBeVisible();
      const clickInFrame = (selector: string) =>
        frame.locator(selector).evaluate((element) => (element as HTMLElement).click());
      await clickInFrame("#notify");
      await browserExpect.poll(() => frame.locator("#shown-count").textContent(), { timeout: 10_000 }).toBe("1");
      expect(await frame.locator("#title-shown").textContent()).toBe("hello from page|body-text");
      await clickInFrame("#host-show");
      await browserExpect
        .poll(() => frame.locator("#host-show-result").textContent(), { timeout: 10_000 })
        .toContain('"ok":true');

      // Another real client turns the runtime switch off: the open page keeps its
      // document, observes the denied permission, and its active notification is
      // closed by the host.
      await admin.goto(url);
      await browserExpect(admin.locator("#webui-root")).toBeVisible();
      await openPermissionsPanel(admin, pluginId);
      const toggle = admin.getByTestId("miniapp-permission-device:notifications");
      await browserExpect(toggle).toHaveAttribute("aria-checked", "true");
      await toggle.click();
      await browserExpect(toggle).toHaveAttribute("aria-checked", "false");
      await browserExpect.poll(() => frame.locator("#permission").textContent(), { timeout: 10_000 }).toBe("denied");
      await browserExpect.poll(() => frame.locator("#closed-count").textContent(), { timeout: 10_000 }).toBe("1");
      expect(await frame.locator("#doc-id").textContent()).toBe(docId);

      // The standard constructor throws while denied; the explicit bridge API rejects.
      await clickInFrame("#notify");
      await browserExpect.poll(() => frame.locator("#error").textContent(), { timeout: 10_000 }).toContain("permission denied");
      await clickInFrame("#host-show");
      await browserExpect
        .poll(() => frame.locator("#host-show-result").textContent(), { timeout: 10_000 })
        .toContain('"ok":false');
      expect(await frame.locator("#host-show-result").textContent()).toContain("permission_denied");
      await clickInFrame("#request");
      await browserExpect.poll(() => frame.locator("#permission").textContent(), { timeout: 10_000 }).toBe("denied");

      // Turning it back on updates the same open document and allows delivery again.
      await toggle.click();
      await browserExpect(toggle).toHaveAttribute("aria-checked", "true");
      await browserExpect.poll(() => frame.locator("#permission").textContent(), { timeout: 10_000 }).toBe("granted");
      expect(await frame.locator("#doc-id").textContent()).toBe(docId);
      await clickInFrame("#notify");
      await browserExpect.poll(() => frame.locator("#shown-count").textContent(), { timeout: 10_000 }).toBe("2");
      await context.close();
    } finally {
      await browser.close();
      client.close();
    }
  }, 180_000);
});

describe("P6 microphone and camera switches in a real browser", () => {
  it("allows getUserMedia only while the matching runtime switch delegates the iframe grant", async () => {
    const host = await bootRealHost({ dev: true, serveBuiltClient: true });
    const client = await connect(host.url);
    const pluginId = "p6.media";
    const pageHtml = `<!doctype html><html><head><title>P6 Media Permissions</title></head><body>
<p id="marker">media-page</p><pre id="doc-id"></pre>
<pre id="audio-result"></pre><pre id="video-result"></pre>
<button id="audio" type="button">audio</button>
<button id="video" type="button">video</button>
<script>
(function () {
  document.getElementById("doc-id").textContent = String(Math.random());
  function set(id, value) {
    document.getElementById(id).textContent = typeof value === "string" ? value : JSON.stringify(value);
  }
  function tryMedia(kind, constraints) {
    set(kind + "-result", "pending");
    navigator.mediaDevices.getUserMedia(constraints).then(
      function (stream) {
        var tracks = stream.getTracks().map(function (track) { return track.kind; });
        stream.getTracks().forEach(function (track) { track.stop(); });
        set(kind + "-result", { ok: true, tracks: tracks });
      },
      function (error) {
        set(kind + "-result", {
          ok: false,
          name: error && error.name,
          message: error && error.message
        });
      }
    );
  }
  document.getElementById("audio").addEventListener("click", function () { tryMedia("audio", { audio: true }); });
  document.getElementById("video").addEventListener("click", function () { tryMedia("video", { video: true }); });
})();
</script></body></html>`;
    await publishLocalPackage(host.dataDir, pluginId, {
      page: pageHtml,
      permissions: { device: ["microphone", "camera"] },
    });
    const enabled = await client.call("pluginManagement", {
      action: "enablePlugin",
      input: { pluginName: pluginId, source: LOCAL_SOURCE },
    });
    expect(enabled.kind, JSON.stringify(enabled)).toBe("response");
    await waitFor(
      async () => rowsOf(await client.call("listMiniApps")).find((row) => row.pluginId === pluginId),
      `${pluginId} to appear in the catalogue`,
    );
    const sessionId = await createSession(client, join(host.dataDir, "workspace"));
    const origin = `http://127.0.0.1:${host.tcpPort}`;
    const url = `${origin}/?token=${TOKEN}#session=${sessionId}`;
    const browser = await chromium.launch({
      headless: true,
      args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
    });
    try {
      const context = await browser.newContext({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
      await context.grantPermissions(["microphone", "camera"]);
      const main = await context.newPage();
      const admin = await context.newPage();
      await main.goto(url);
      await browserExpect(main.locator("#webui-root")).toBeVisible();
      await openInlineMiniApp(main, pluginId);
      const frame = main.frameLocator('[data-testid="miniapp-view-frame"]');
      await browserExpect(frame.locator("#marker")).toBeVisible();
      await browserExpect(main.getByTestId("miniapp-view-frame")).toHaveAttribute(
        "allow",
        "microphone; camera",
      );
      const readResult = async (locator: ReturnType<Page["locator"]>) =>
        JSON.parse((await locator.textContent()) ?? "null") as {
          ok?: boolean;
          tracks?: string[];
          name?: string;
          message?: string;
        };
      const waitResult = async (kind: "audio" | "video") => {
        const locator = frame.locator(`#${kind}-result`);
        await browserExpect.poll(() => locator.textContent(), { timeout: 10_000 }).not.toBe("pending");
        return readResult(locator);
      };
      await frame.locator("#audio").click();
      expect(await waitResult("audio")).toMatchObject({ ok: true, tracks: ["audio"] });
      await frame.locator("#video").click();
      expect(await waitResult("video")).toMatchObject({ ok: true, tracks: ["video"] });

      await admin.goto(url);
      await browserExpect(admin.locator("#webui-root")).toBeVisible();
      await openPermissionsPanel(admin, pluginId);
      const microphone = admin.getByTestId("miniapp-permission-device:microphone");
      const camera = admin.getByTestId("miniapp-permission-device:camera");
      await browserExpect(microphone).toHaveAttribute("aria-checked", "true");
      await browserExpect(camera).toHaveAttribute("aria-checked", "true");

      // Revoking microphone replaces the frame without the microphone grant; its
      // request is denied while camera keeps working.
      const firstDocId = await frame.locator("#doc-id").textContent();
      await microphone.click();
      await browserExpect(microphone).toHaveAttribute("aria-checked", "false");
      await browserExpect(main.getByTestId("miniapp-view-frame")).toHaveAttribute("allow", "camera", {
        timeout: 10_000,
      });
      await browserExpect.poll(() => frame.locator("#doc-id").textContent(), { timeout: 10_000 }).not.toBe(firstDocId);
      await frame.locator("#audio").click();
      const deniedAudio = await waitResult("audio");
      expect(deniedAudio.ok).toBe(false);
      expect(deniedAudio.name).toBe("NotAllowedError");
      expect(deniedAudio.message).toContain("permission_denied");
      await frame.locator("#video").click();
      expect(await waitResult("video")).toMatchObject({ ok: true, tracks: ["video"] });

      // Revoking camera leaves no device grant at all.
      await camera.click();
      await browserExpect(camera).toHaveAttribute("aria-checked", "false");
      await browserExpect
        .poll(() => main.getByTestId("miniapp-view-frame").getAttribute("allow"), { timeout: 10_000 })
        .toBeNull();
      await frame.locator("#video").click();
      const deniedVideo = await waitResult("video");
      expect(deniedVideo.ok).toBe(false);
      expect(deniedVideo.name).toBe("NotAllowedError");
      expect(deniedVideo.message).toContain("permission_denied");

      // Granting microphone back remounts with the grant and allows it again.
      await microphone.click();
      await browserExpect(microphone).toHaveAttribute("aria-checked", "true");
      await browserExpect(main.getByTestId("miniapp-view-frame")).toHaveAttribute("allow", "microphone", {
        timeout: 10_000,
      });
      await frame.locator("#audio").click();
      expect(await waitResult("audio")).toMatchObject({ ok: true, tracks: ["audio"] });
      await context.close();
    } finally {
      await browser.close();
      client.close();
    }
  }, 180_000);
});