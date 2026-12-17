// Shared page helpers for the WebUI built-client browser suite.
//
// The fixtures are deterministic and in-page: every WebUI wire envelope the
// client sends lands on `window.__fixture` instead of a real server, so these
// helpers only ever talk to that fixture.
//
// Specs import `test` from here rather than from `@playwright/test`. That is
// what makes the harness-server guard below impossible to leave out: the guard
// is registered on the exported `test`, so every spec file that imports it
// inherits the guard for every test it declares, and a new spec gets it without
// restating anything. A per-test call that any test could forget is not a
// guarantee, and the suite runs against a built artifact served by whichever
// process happens to answer on the harness port.

import { expect, test as base } from "@playwright/test";
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { promisify } from "node:util";

/** The suite's `test`, carrying the harness-server guard for every test. */
export const test = base;

const windowsSocketSnapshots = new WeakMap();
const execFileAsync = promisify(execFile);

async function snapshotWindowsTcpStates() {
  const capturedAt = new Date().toISOString();
  try {
    const { stdout } = await execFileAsync("powershell.exe", [
      "-NoProfile", "-NonInteractive", "-Command",
      "$ErrorActionPreference = 'Stop'; ConvertTo-Json -InputObject @(Get-NetTCPConnection | Group-Object State | Select-Object Name,Count) -Compress",
    ], { timeout: 5_000, maxBuffer: 16_384, windowsHide: true });
    return { capturedAt, states: JSON.parse(stdout) };
  } catch (error) {
    return { capturedAt, unavailable: typeof error?.code === "string" ? error.code : "collection-failed" };
  }
}

export async function attachJsonEvidence(name, value) {
  // list reporter 不落盘 body 附件；显式写入 outputDir 供 CI artifact 保留。
  const path = test.info().outputPath(name);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2));
  await test.info().attach(name, { path, contentType: "application/json" });
}

/**
 * The pixel budget for a screenshot comparison, shared by every spec that
 * compares a baseline.
 *
 * The committed baselines are recorded under the pinned font environment in
 * `packages/webui/test/browser/fonts/`, so the glyphs are the same on every
 * machine. The pixels are not: every platform rasterizes those glyphs its own
 * way, so each baseline is recorded on the platform that compares it, and two
 * machines of one platform still differ by a handful of pixels.
 *
 * Within a platform, what remains is the rasterizer's own rounding at a
 * rounded corner: a bubble's right edge lands on a fractional pixel, and
 * whether that edge rounds up or down shifts a handful of antialiased pixels
 * from run to run. Measured over repeated runs of the browser suite, the
 * widest such shift is seven pixels on the transcript surface and one on the
 * plugin management list.
 *
 * The budget is therefore seven pixels plus a little headroom, on a capture
 * of well over a million pixels — under 0.001% of the image. A real layout
 * change moves orders of magnitude more than that: shifting one bubble edge
 * by a single pixel already changes nineteen pixels, so the budget cannot
 * hide a regression. Everything structural is asserted separately by DOM and
 * geometry checks, which are not subject to this budget.
 */
export const PIXEL_BUDGET = { maxDiffPixels: 8 };

/** Screenshot options shared by every baseline comparison. */
export const screenshotOptions = { animations: "disabled", ...PIXEL_BUDGET };

/**
 * Waits for the shell's own asset images to settle before a baseline is
 * taken.
 *
 * A screenshot records whatever is painted at that instant, and the shell
 * draws its composer mascot from a `<picture>`: the browser starts on the
 * poster PNG and upgrades to the WebP, and the upgrade aborts the first
 * request. A frame taken inside that window shows the browser's broken-image
 * placeholder instead of the picture, which is a few thousand pixels of
 * difference that says nothing about the layout under review.
 *
 * The wait is on the settled state rather than on a deadline: an image that
 * is still being fetched is not settled, and one that failed to load fails
 * the poll with a legible message instead of a cryptic pixel diff.
 */
export async function waitForLocalImages(page) {
  await expect.poll(() => page.locator('img[src^="/assets/"]').evaluateAll((images) =>
    images
      .filter((image) => !image.complete || image.naturalWidth === 0)
      .map((image) => ({
        src: new URL(image.currentSrc || image.src).pathname,
        complete: image.complete,
        naturalWidth: image.naturalWidth,
        loading: image.loading,
      })),
  ), { message: "Local images must load before geometry and screenshot checks" }).toEqual([]);
}

export async function configureFixture(page, setup) {
  await page.addInitScript({ content: `window.__WEBUI_FIXTURE_SETUP__ ??= []; window.__WEBUI_FIXTURE_SETUP__.push((${setup.toString()}));` });
}

function expectedServerId() {
  return test.info().config.metadata.webuiBrowserServerId;
}

/** The harness server must report this run's server id. Needs no document. */
async function assertHarnessServerHealth(page) {
  const origin = test.info().config.metadata.webuiBrowserOrigin;
  if (typeof origin !== "string" || !origin) {
    throw new Error("The WebUI browser suite has no configured harness origin");
  }
  const health = await page.request.get(new URL("/health", origin).toString());
  expect(await health.json()).toEqual({ status: "ok", serverId: expectedServerId() });
}

/** The harness server and the page must both report this run's server id. */
async function assertHarnessServer(page) {
  await assertHarnessServerHealth(page);
  // The fixture HTML sets this synchronously before page.goto resolves.
  expect(await page.evaluate(() => window.__WEBUI_TEST_SERVER_ID__)).toBe(expectedServerId());
}

// The server half runs before the test body, so a run aimed at the wrong server
// fails fast instead of after a full timeout. The page half only exists once a
// document has loaded, and specs load it at their own moment (some configure
// fixtures first, some call `page.goto` directly), so it runs after the body has
// navigated -- which is also what covers the tests that never reach `openApp`.
test.beforeEach(async ({ page }) => {
  if (process.platform === "win32") {
    page.on("requestfailed", (request) => {
      if (windowsSocketSnapshots.has(page) || request.failure()?.errorText !== "net::ERR_NO_BUFFER_SPACE") return;
      windowsSocketSnapshots.set(page, snapshotWindowsTcpStates());
    });
  }
  await assertHarnessServerHealth(page);
});

test.afterEach(async ({ page }) => {
  const snapshot = windowsSocketSnapshots.get(page);
  if (snapshot) {
    await attachJsonEvidence("windows-tcp-no-buffer-space.json", await snapshot);
  }
  expect(await page.evaluate(() => window.__WEBUI_TEST_SERVER_ID__)).toBe(expectedServerId());
});

export async function openApp(page, hash = "#session=A", options = {}) {
  await page.goto(`/${hash}`);
  await assertHarnessServer(page);
  await expect(page.locator("#webui-root")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__fixture.requests.some((request) => request.operation === "listSessions"))).toBe(true);
  const loadedFonts = await page.evaluate(async () => {
    const faces = await Promise.all([
      document.fonts.load('14px "HarmonyOS Sans"'),
      document.fonts.load('14px "Hack"'),
      // The wordmark is a web font the client carries, and its font-display
      // is block: until that face is ready the mark is not painted at all.
      // A screenshot taken inside that window records a blank mark, so the
      // face has to be settled before the client is measured.
      document.fonts.load('14px "MiniMax Wordmark"'),
    ]);
    await document.fonts.ready;
    return faces.map((fonts) => fonts.length);
  });
  expect(
    loadedFonts,
    "the pinned browser fonts and the bundled wordmark face must load before measuring the client",
  ).toEqual([1, 1, 1]);
  // Register the frame wait before advancing a deliberately frozen test clock.
  await page.evaluate(() => {
    window.__webuiInitialLayoutReady = new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  if (options.advanceClockForLayout) await page.clock.runFor(34);
  await page.evaluate(() => window.__webuiInitialLayoutReady);
}

/** Capture real CSS interpolation before driver round trips can consume it. */
export async function pauseNextTransition(locator, property) {
  await locator.evaluate((element, property) => {
    element.__webuiTestTransition = undefined;
    const capture = (event) => {
      if (event.target !== element || event.propertyName !== property) return;
      element.removeEventListener("transitionrun", capture);
      const transitions = element.getAnimations().filter((animation) => animation instanceof CSSTransition);
      if (!transitions.some((animation) => animation.transitionProperty === property)) throw new Error(`The ${property} transition did not start`);
      // Width and flex-basis jointly determine the used size. Sample every
      // coupled property at the same progress instead of freezing only width.
      for (const transition of transitions) {
        const duration = transition.effect.getTiming().duration;
        if (typeof duration !== "number" || duration <= 0) throw new Error("The transition must have a finite positive duration");
        transition.pause();
        transition.currentTime = duration / 2;
      }
      element.__webuiTestTransition = transitions;
    };
    element.addEventListener("transitionrun", capture);
  }, property);
}

export async function transitionMidpointSize(locator, dimension) {
  await expect.poll(() => locator.evaluate((element) => Boolean(element.__webuiTestTransition))).toBe(true);
  return locator.evaluate((element, dimension) => element.getBoundingClientRect()[dimension], dimension);
}

export async function finishCapturedTransition(locator) {
  await locator.evaluate(async (element) => {
    const transition = element.__webuiTestTransition;
    if (!transition) throw new Error("No captured transition to finish");
    for (const animation of transition) animation.finish();
    await Promise.all(transition.map((animation) => animation.finished));
  });
}

export async function switchSession(page, sessionId) {
  await page.evaluate((id) => { window.location.hash = `session=${id}`; }, sessionId);
}

export async function startTurn(page, sessionId, text) {
  const composer = page.getByPlaceholder("输入消息…（输入 / 唤起命令）");
  await composer.fill(text);
  await page.getByRole("button", { name: "发送" }).click();
  await expect.poll(() => page.evaluate((id) => window.__fixture.requests.some((request) => request.operation === "sendMessage" && request.body.id === id), sessionId)).toBe(true);
}

/** Deliver one `WebuiStreamFrame` (cursor + dataJson) to a session's stream. */
export async function emitStream(page, sessionId, streamFrame) {
  await page.evaluate(
    ([id, frame]) => window.__fixture.emitStream(id, frame),
    [sessionId, streamFrame],
  );
}

/** Deliver one `agent_message` frame for a session's stream. */
export async function emitAgentMessage(page, sessionId, agentMessage, cursor) {
  await emitStream(page, sessionId, {
    ...(cursor === undefined ? {} : { cursor }),
    dataJson: JSON.stringify({ type: "agent_message", agent_message: agentMessage }),
  });
}

export async function dropStream(page, sessionId) {
  await page.evaluate((id) => window.__fixture.dropStream(id), sessionId);
}

export function livePulse(page) {
  return page.locator('[data-webui-thinking-live-status="true"]');
}

export function liveIndicator(page) {
  return page.getByText("思考中…");
}

export function assistantBody(page, messageId) {
  return page.locator(`[data-webui-assistant-body="${messageId}"]`);
}

/** Count of `operation` requests the fixture has recorded, optionally filtered. */
export function requestCount(page, operation) {
  return page.evaluate(
    (op) => window.__fixture.requests.filter((request) => request.operation === op).length,
    operation,
  );
}

/**
 * A launcher shortcut for a kind, opened wherever it currently is.
 *
 * The shortcut row holds as many shortcuts as it fits and moves the rest into
 * the overflow menu, so a shortcut that is top-level at one width is behind
 * the overflow at another. A test that names the shortcut it wants opens it
 * through whichever door it is behind, rather than pinning a width and
 * hoping the row still fits: the row capacity is a function of the panel
 * width, not of the shortcut.
 */
export async function openLauncherTile(page, kind) {
  const shortcut = page.getByTestId(`workspace-launcher-tile-${kind}`);
  if (await shortcut.isVisible()) {
    await shortcut.click();
    return;
  }
  await page.getByTestId("workspace-launcher-tile-more").click();
  await page.getByTestId(`workspace-launcher-overflow-${kind}`).click();
}
