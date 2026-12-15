// P6 real-entry user paths that can be completed without accounts or external
// services: permission declarations/revocation in Chromium, pet degradation,
// and the shared-port shim's real-browser boundary.
//
// Every case boots the production WebUI host and the built client, launches the
// real Mini App runner for a local package, and drives Chromium. The packages
// are local fixtures, not the 14 Desktop cached packages; real accounts,
// external tools, models and the OS-open seam remain unverified.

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
  await page.getByRole("button", { name: "插件" }).first().click();
  await page.getByTestId("plugin-manage-trigger").click();
  await page
    .locator('.webui-plugin-category-filter[aria-label="插件管理分类"] button', { hasText: "应用" })
    .click();
  await browserExpect(page.getByTestId(`miniapp-app-${pluginId}`)).toBeVisible();
}

async function runRowAction(page: Page, pluginId: string, name: string): Promise<void> {
  await page
    .getByTestId(`miniapp-app-${pluginId}`)
    .locator('button[aria-haspopup="menu"]')
    .click();
  await page.getByRole("menuitem", { name }).click();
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

      // Stopping and uninstalling an ordinary presentation still work.
      await runRowAction(page1, pluginId, "停止");
      await browserExpect(page1.getByTestId(`miniapp-app-status-${pluginId}`)).toHaveAttribute(
        "data-status",
        "stopped",
      );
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
