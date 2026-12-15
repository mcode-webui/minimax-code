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

describe("P6 shared-port isolation in real Chromium", () => {
  it("keeps ordinary shim surfaces scoped, refuses cross-app routed requests, and records the residual same-origin bypasses", async () => {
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
    expect(new URL(viewA).origin).toBe(new URL(viewB).origin);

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

      // Covered by the shim: localStorage and document.cookie are namespaced.
      expect(
        await pageA.evaluate(() => {
          localStorage.clear();
          localStorage.setItem("k", "A");
          return localStorage.getItem("k");
        }),
      ).toBe("A");
      expect(
        await pageB.evaluate(() => {
          localStorage.clear();
          localStorage.setItem("k", "B");
          return localStorage.getItem("k");
        }),
      ).toBe("B");
      expect(await pageA.evaluate(() => localStorage.getItem("k"))).toBe("A");

      await pageA.evaluate(() => {
        document.cookie = "sid=A; Path=/";
      });
      await pageB.evaluate(() => {
        document.cookie = "sid=B; Path=/";
      });
      expect(await pageA.evaluate(() => document.cookie)).toBe("sid=A");
      expect(await pageB.evaluate(() => document.cookie)).toBe("sid=B");

      // Residual same-origin risk: the raw cookie getter sees both namespaced
      // cookies, and the shared jar is not an origin boundary.
      const rawCookies = await pageA.evaluate(() =>
        Object.getOwnPropertyDescriptor(Document.prototype, "cookie")?.get?.call(document),
      );
      expect(rawCookies).toContain("mcode.origin.a.sid=A");
      expect(rawCookies).toContain("mcode.origin.b.sid=B");

      // Covered by the shim: CacheStorage, IndexedDB and BroadcastChannel.
      const cacheA = await pageA.evaluate(async () => {
        const cache = await caches.open("probe");
        await cache.put("/x", new Response("A"));
        return caches.keys();
      });
      expect(cacheA).toEqual(["probe"]);
      expect(await pageB.evaluate(() => caches.keys())).toEqual([]);
      await pageB.evaluate(() => caches.delete("probe"));
      expect(await pageA.evaluate(() => caches.keys())).toEqual(["probe"]);

      const dbA = await pageA.evaluate(async () => {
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
      expect(dbA).toEqual(["probe"]);
      expect(
        await pageB.evaluate(async () => (await indexedDB.databases()).map((entry) => entry.name)),
      ).toEqual([]);

      await pageA.evaluate(() => {
        (window as unknown as { __bc?: BroadcastChannel; __bcGot?: boolean }).__bc = new BroadcastChannel("probe");
        const state = window as unknown as { __bc: BroadcastChannel; __bcGot: boolean };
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

      // Service Worker registration is refused on the shared origin.
      const serviceWorker = await pageA.evaluate(async () => {
        let registerError: string | undefined;
        try {
          await navigator.serviceWorker.register("/sw.js");
        } catch (error) {
          registerError = error instanceof Error ? error.message : String(error);
        }
        return {
          registerError,
          registrations: (await navigator.serviceWorker.getRegistrations()).length,
        };
      });
      expect(serviceWorker).toEqual({ registerError: "service_worker_unavailable", registrations: 0 });

      // Covered by the shim: same-origin fetch routes to the page's own app,
      // and a page-supplied route header cannot redirect it to the other app.
      expect(await pageA.evaluate(async () => (await fetch("/api/echo")).text())).toContain(
        "origin-a-page",
      );
      expect(await pageB.evaluate(async () => (await fetch("/api/echo")).text())).toContain(
        "origin-b-page",
      );
      expect(
        await pageA.evaluate(async () =>
          (
            await fetch("/api/echo", {
              headers: { "x-mcode-miniapp-route": "origin.b" },
            })
          ).text(),
        ),
      ).toContain("origin-a-page");

      // The proxy refuses a wrapped request that tries to cross the path prefix.
      const crossRoute = await pageA.evaluate(async () => {
        const response = await fetch("/origin.b/api/echo");
        return { status: response.status, body: await response.text() };
      });
      expect(crossRoute.status).toBe(403);
      expect(crossRoute.body).toContain("Mini App route conflict");

      // Residual same-origin risk: a same-origin frame still exposes the other
      // Mini App's document to the page. This is why the shim is not reported
      // as a security boundary.
      const framed = await pageA.evaluate(async () => {
        const iframe = document.createElement("iframe");
        iframe.src = "/origin.b/";
        document.body.appendChild(iframe);
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("frame load timed out")), 5000);
          iframe.onload = () => {
            clearTimeout(timer);
            resolve();
          };
        });
        const text = iframe.contentDocument?.body?.textContent ?? "";
        iframe.remove();
        return text;
      });
      expect(framed).toContain("origin-b-page");
      await context.close();
    } finally {
      await browser.close();
      client.close();
    }
  }, 180_000);
});
