// Pin affordance, end to end against the built client.
//
// The unit suite (`rail-pin-affordance.test.ts`) proves the markup carries the
// two things a pinned row has to say. It cannot prove either of the claims that
// only exist once CSS is applied:
//
//   1. The mark is *visible*. `renderToStaticMarkup` happily emits an element
//      inside a `display: none` subtree, so "the attribute is in the markup"
//      and "the user can see the pin" are different statements. Playwright's
//      visibility check is the one that distinguishes them.
//   2. The pin glyph actually renders as the slashed variant. The two states
//      are two different 20x20 path strings; a clip path that resolves against
//      the wrong element, or an id collision between two pinned rows, clips
//      the slash away and leaves a plain pin on screen.
//
// Pin state lives in localStorage (`LeftRail.tsx`, the same overlay keys the
// app reads at boot), so each test seeds it before the app loads rather than
// clicking through the menu. Seeding is the only way to reach the pinned state
// in a fixture whose transport is read-only.

import { expect } from "@playwright/test";

import { configureFixture, openApp, test } from "./harness.mjs";

const SESSION_PINS = "mavis-webui-session-pins:v1";
const PROJECT_PINS = "mavis-webui-project-pins:v1";
const WORKSPACE = "/synthetic/workspace";

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => console.error("BROWSER_PAGE_ERROR", error.stack ?? error.message));
  page.on("console", (message) => { if (message.type() === "error") console.error("BROWSER_CONSOLE_ERROR", message.text()); });
});

/** Seeds the pin overlays before the app boots, the way a returning user has them. */
async function seedPins(page, { sessions = {}, projects = {} } = {}) {
  await page.addInitScript(
    ([sessionKey, sessionValue, projectKey, projectValue]) => {
      window.localStorage.setItem(sessionKey, sessionValue);
      window.localStorage.setItem(projectKey, projectValue);
    },
    [SESSION_PINS, JSON.stringify(sessions), PROJECT_PINS, JSON.stringify(projects)],
  );
}

function sessionRow(page, sessionId) {
  return page.locator(`[data-webui-session-link="${sessionId}"]`);
}

/**
 * The row element, which holds both the link and the hover-only action strip.
 *
 * Not the link: `.webui-session-row-actions` is a *sibling* of the `<a>`, so
 * anything located under `[data-webui-session-link]` cannot see the pin button
 * at all. `>` keeps this on the immediate row rather than any ancestor.
 */
function rowOf(page, sessionId) {
  return page.locator(`div:has(> [data-webui-session-link="${sessionId}"])`);
}

/**
 * The right padding of an element, in pixels.
 *
 * A title that reserves the room for the row actions with padding keeps that
 * room inside its own box, so the visible text ends that far in from the
 * element's right edge. Zero when the element reserves nothing.
 */
function rightPadding(paddingRight) {
  return Number.parseFloat(String(paddingRight)) || 0;
}

/**
 * The state of the pin glyph in a row's action button, read from the glyph's
 * own class.
 *
 * The filled pin is the pinned state and the outline the unpinned one, and
 * the class is what says which: the hand-drawn glyph said it through the id
 * of the clip path it carried, and the tabler glyph says it through its
 * class.
 */
async function pinGlyphState(page, sessionId) {
  const className = await rowOf(page, sessionId)
    .locator('[data-webui-rail-action="pin"] svg')
    .first()
    .getAttribute("class");
  if (!className) return "none";
  if (className.includes("tabler-icon-pin-filled")) return "pinned";
  return className.includes("tabler-icon-pin") ? "unpinned" : "none";
}

async function pinButtonLabel(page, sessionId) {
  return rowOf(page, sessionId).locator('[data-webui-rail-action="pin"]').first().getAttribute("aria-label");
}

test("a pinned session row has one pin action and no duplicate pin marker", async ({ page }) => {
  await seedPins(page, { sessions: { A: true } });
  await openApp(page, "#session=A");

  const row = rowOf(page, "A");
  await row.hover();
  await expect(row.locator('[data-webui-pin-mark="true"]')).toHaveCount(0);
  await expect(row.locator('[data-webui-rail-action="pin"][aria-label^="取消置顶"]')).toHaveCount(1);
});

test("hovering a child session keeps its avatar and reserves the menu's room in the title", async ({ page }) => {
  await openApp(page, "#session=A");

  const parentDisclosure = page.getByRole("button", { name: "展开子会话：Synthetic session A" });
  await expect(parentDisclosure).toBeVisible();
  await parentDisclosure.click();

  const childRow = page.locator(".webui-project-child-session-row")
    .filter({ has: page.locator('[data-webui-session-link="C"]') });
  const child = childRow.locator('[data-webui-session-link="C"]');
  await expect(child).toBeVisible();
  await childRow.hover();

  const avatar = child.locator(".webui-agent-avatar");
  const title = child.locator(".webui-project-child-session-title");
  const action = childRow.locator(".webui-session-row-actions");
  await expect(avatar).toBeVisible();
  await expect(action.getByRole("button", { name: "子任务 C 更多操作" })).toBeVisible();
  expect(await avatar.evaluate((element) => getComputedStyle(element).clipPath)).toBe("none");
  // The room for the row action is reserved with padding, so the title ends in
  // an ellipsis instead of being cut away, and a title shorter than the
  // reserve keeps its words.
  await expect.poll(() => title.evaluate((element) => getComputedStyle(element).paddingRight)).toBe("28px");
  const { titleBounds, actionBounds } = await childRow.evaluate((row) => {
    const rect = (selector) => {
      const { x, width } = row.querySelector(selector).getBoundingClientRect();
      return { x, width };
    };
    return { titleBounds: rect(".webui-project-child-session-title"), actionBounds: rect(".webui-session-row-actions") };
  });
  expect(titleBounds).not.toBeNull();
  expect(actionBounds).not.toBeNull();
  expect(titleBounds.x + titleBounds.width - 28).toBeLessThanOrEqual(actionBounds.x);
});

test("a running session title keeps its space before hover actions", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openApp(page, "#session=A");
  await expect.poll(() => page.evaluate(() => window.__fixture.requests.some(
    (request) => request.operation === "watchEvents",
  ))).toBe(true);
  await page.evaluate(() => window.__fixture.emitEvent({
    type: "session.start",
    payload: { sessionId: "A", turnId: "rail-hover-layout" },
    timestamp: 1_700_000_000_300,
    source: "synthetic",
  }));

  const row = rowOf(page, "A");
  const metadata = row.locator(".webui-rail-session-meta");
  const label = row.locator(".webui-project-session-card > span:first-child");
  const actions = row.locator(".webui-session-row-actions");
  const spinner = metadata.locator(".webui-rail-spinner");
  await expect(spinner).toBeVisible();
  expect(await spinner.evaluate((element) => {
    const style = getComputedStyle(element);
    return { animationName: style.animationName, width: style.width, duration: style.animationDuration };
  })).toEqual({ animationName: "webui-feedback-spin", width: "10px", duration: "1.2s" });
  const before = await metadata.boundingBox();
  const labelBeforeHover = await label.evaluate((element) => {
    const style = getComputedStyle(element);
    const bounds = element.getBoundingClientRect();
    return { paddingRight: style.paddingRight, boundsRight: bounds.right };
  });
  const metadataBeforeHover = await metadata.boundingBox();
  await row.hover();
  await page.waitForTimeout(150);
  const after = await metadata.boundingBox();
  const labelLayout = await label.evaluate((element) => {
    const style = getComputedStyle(element);
    const bounds = element.getBoundingClientRect();
    return {
      paddingRight: style.paddingRight,
      boundsRight: bounds.right,
      transitionProperty: style.transitionProperty,
      transitionDuration: style.transitionDuration,
    };
  });
  const actionsBounds = await actions.boundingBox();
  const metaDisplay = await metadata.evaluate((element) => getComputedStyle(element).display);
  const actionStyle = await actions.evaluate((element) => {
    const style = getComputedStyle(element);
    return { opacity: style.opacity, transitionProperty: style.transitionProperty };
  });

  expect(before).not.toBeNull();
  expect(after).toBeNull();
  // The space for the hover actions is kept by padding the title's first
  // span, not by clipping it: the padding is inside the span's own box, so
  // the title's text ends that far short of the actions and the row's own
  // layout does not move while it answers a hover. A title shorter than the
  // reserve keeps its words, which a clip would have erased.
  const padBefore = rightPadding(labelBeforeHover.paddingRight);
  const padAfter = rightPadding(labelLayout.paddingRight);
  const contentRightBefore = labelBeforeHover.boundsRight - padBefore;
  const contentRightAfter = labelLayout.boundsRight - padAfter;
  expect(padBefore).toBe(0);
  expect(contentRightBefore).toBeLessThanOrEqual(metadataBeforeHover.x);
  expect(padAfter).toBe(88);
  expect(contentRightAfter).toBeLessThanOrEqual(actionsBounds.x);
  expect(actionsBounds.x - contentRightAfter).toBeLessThanOrEqual(8);
  expect(labelLayout.transitionProperty).toContain("padding-right");
  expect(metaDisplay).toBe("none");
  expect(actionStyle.opacity).toBe("1");
  expect(actionStyle.transitionProperty).toContain("opacity");

  await row.locator('[data-webui-session-link="A"]').click({ position: { x: 15, y: 15 } });
  await page.mouse.move(0, 0);
  await expect(spinner).toBeVisible();
  await expect(metadata).toBeVisible();
  await expect.poll(() => label.evaluate((element) => getComputedStyle(element).paddingRight)).toBe(labelBeforeHover.paddingRight);
  await expect.poll(() => actions.evaluate((element) => getComputedStyle(element).opacity)).toBe("0");
  await page.screenshot({ path: test.info().outputPath("selected-running-session.png") });

  await page.keyboard.press("Tab");
  await expect.poll(() => actions.evaluate((element) => getComputedStyle(element).opacity)).toBe("1");
  await expect(metadata).toBeHidden();
});

test("the pin button offers the unpin glyph on a pinned row", async ({ page }) => {
  await seedPins(page, { sessions: { A: true } });
  await openApp(page, "#session=A");

  // Wrong when: the label says 取消置顶 and the drawing does not change, which
  // is the state this whole change started from.
  expect(await pinGlyphState(page, "A")).toBe("pinned");
  expect(await pinButtonLabel(page, "A")).toBe("取消置顶：Synthetic session A");
});

test("the pin button offers the pin glyph on a row that is not pinned", async ({ page }) => {
  await seedPins(page, { sessions: { A: true } });
  await openApp(page, "#session=A");

  expect(await pinGlyphState(page, "B")).toBe("unpinned");
  expect(await pinButtonLabel(page, "B")).toBe("置顶：Synthetic session B");
});

test("two pinned rows each draw their own pin glyph", async ({ page }) => {
  // A and the child C. A shared clipPath id would make the second row's slash
  // clip against the first row's element -- visually identical here because the
  // two definitions match, which is exactly why it needs asserting on ids. The
  // tabler glyph carries no such id, so the rule that is left is the one that
  // still holds: each row has an element of its own.
  await seedPins(page, { sessions: { A: true, B: true } });
  await openApp(page, "#session=A");

  const glyphs = page.locator('[data-webui-rail-action="pin"] svg[class*="tabler-icon-pin"]');
  await expect(glyphs).toHaveCount(2);
  // Two separate elements, not one element counted twice.
  expect(await glyphs.evaluateAll((nodes) => new Set(nodes).size)).toBe(2);
});

test("a pinned project row keeps the folder icon without an extra pin glyph", async ({ page }) => {
  await seedPins(page, { projects: { [WORKSPACE]: true } });
  await openApp(page, "#session=A");

  const projectRow = page.locator(`[data-webui-project-link="${WORKSPACE}"]`);
  await expect(projectRow.locator("svg").first()).toBeVisible();
  await expect(projectRow.locator('[data-webui-project-pin-mark="true"]')).toHaveCount(0);
});

test("section chevrons follow their labels and project folders match pinned session icon size and color", async ({ page }) => {
  await seedPins(page, { sessions: { A: true } });
  await openApp(page, "#session=A");

  const headers = page.locator('[data-webui-rail-section-header="true"]');
  await expect(headers).toHaveCount(2);
  for (const header of await headers.all()) {
    const alignment = await header.evaluate((element) => {
      const label = element.querySelector("span").getBoundingClientRect();
      const icon = element.querySelector("svg").getBoundingClientRect();
      return {
        gap: Math.round(icon.left - label.right),
        marginLeft: getComputedStyle(element.querySelector("svg")).marginLeft,
      };
    });
    expect(alignment.gap).toBe(8);
    expect(alignment.marginLeft).toBe("0px");
  }

  const iconStyles = await page.evaluate(() => {
    const pinned = document.querySelector(".webui-pinned-session-card > svg");
    const folder = document.querySelector(".webui-project-card > .webui-project-folder-icon");
    const pinnedStyle = getComputedStyle(pinned);
    const folderStyle = getComputedStyle(folder);
    return {
      pinnedSize: [pinnedStyle.width, pinnedStyle.height],
      folderSize: [folderStyle.width, folderStyle.height],
      pinnedColor: pinnedStyle.color,
      folderColor: folderStyle.color,
    };
  });
  expect(iconStyles.folderSize).toEqual(iconStyles.pinnedSize);
  expect(iconStyles.folderColor).toBe(iconStyles.pinnedColor);
});

test("repeatedly collapsing the pinned section keeps the session page mounted", async ({ page }) => {
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const pinnedProjects = Object.fromEntries(
    Array.from({ length: 24 }, (_, index) => [`/synthetic/project-${index}`, true]),
  );
  await seedPins(page, { sessions: { A: true }, projects: pinnedProjects });
  await configureFixture(page, () => {
    window.__fixture.setProjects([
      {
        projectId: 1,
        projectKind: "workspace",
        workspaceDir: "/synthetic/workspace",
        pinned: false,
        hidden: false,
        orderIndex: 0,
        recentAtMs: 1_700_000_000_001,
        latestActivityAtMs: 1_700_000_000_001,
        sessionCount: 2,
      },
      ...Array.from({ length: 80 }, (_, index) => ({
        projectId: index + 2,
        projectKind: "workspace",
        workspaceDir: `/synthetic/project-${index}`,
        pinned: false,
        hidden: false,
        orderIndex: index + 1,
        recentAtMs: 1_700_000_000_000 - index,
        latestActivityAtMs: 1_700_000_000_000 - index,
        sessionCount: 0,
      })),
    ]);
  });
  await openApp(page, "#session=A");

  const pinnedHeader = page.locator('[data-webui-rail-section-id="pinned"]');
  for (let index = 0; index < 20; index += 1) {
    await pinnedHeader.click();
  }

  await expect(page.locator('[data-webui-session-link="A"]')).toBeVisible();
  await expect(page.getByPlaceholder("输入消息…（输入 / 唤起命令）")).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test("a child row becomes visible once its parent is expanded", async ({ page }) => {
  await openApp(page, "#session=A");

  // Closed first: the disclosure stays mounted for its collapse transition,
  // but the shared owner removes it from accessibility and interaction.
  const childDisclosure = page.locator('[data-webui-project-child-sessions="A"]').locator("xpath=../..");
  await expect(childDisclosure).toHaveAttribute("aria-hidden", "true");
  await expect(childDisclosure).toHaveAttribute("inert", "");
  await expect.poll(() => childDisclosure.evaluate((element) => element.getBoundingClientRect().height)).toBe(0);

  await page.locator(".webui-session-disclosure").first().click();

  // This is the row shape the unit suite cannot reach. `childrenExpanded` is
  // internal `useState` with no prop, so this opens it through the real control.
  await expect(sessionRow(page, "C")).toBeVisible();
});

test("left rail expanders share the pinned animation and parent rows keep their filled disclosure", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openApp(page, "#session=A");

  const pinnedContent = page.locator('[data-webui-pinned-section="true"]').locator("xpath=../..");
  const projectContent = page.locator('[data-webui-project-sessions="/synthetic/workspace"]').locator("xpath=../..");
  const childDisclosure = page.locator(".webui-session-disclosure").first();
  const childContent = page.locator('[data-webui-project-child-sessions="A"]').locator("xpath=../..");

  const pinnedTransition = await pinnedContent.evaluate((element) => {
    const style = getComputedStyle(element);
    return [style.transitionProperty, style.transitionDuration, style.transitionTimingFunction];
  });
  const projectTransition = await projectContent.evaluate((element) => {
    const style = getComputedStyle(element);
    return [style.transitionProperty, style.transitionDuration, style.transitionTimingFunction];
  });
  expect(projectTransition).toEqual(pinnedTransition);
  expect(await childContent.evaluate((element) => {
    const style = getComputedStyle(element);
    return [style.transitionProperty, style.transitionDuration, style.transitionTimingFunction];
  })).toEqual(pinnedTransition);

  // The parent row's disclosure is the filled caret; the project row's is the
  // outline chevron. The hand-drawn glyph said so through the path it drew,
  // and the tabler glyph says it through its class and its fill.
  const disclosure = childDisclosure.locator("svg").first();
  expect(await disclosure.getAttribute("class")).toContain("tabler-icon-caret-right-filled");
  expect(await disclosure.getAttribute("fill")).toBe("currentColor");

  await childDisclosure.click();
  await expect(childContent).not.toHaveAttribute("aria-hidden", "true");
  await expect(page.locator('[data-webui-session-link="C"]')).toBeVisible();

  await childDisclosure.click();
  await expect(childContent).toHaveAttribute("aria-hidden", "true");
  await expect.poll(() => childContent.evaluate((element) => element.getBoundingClientRect().height)).toBe(0);
});

test("projects show six rows initially and reveal the next batch with 更多", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setProjects(Array.from({ length: 8 }, (_, index) => ({
      projectId: index + 1,
      projectKind: "workspace",
      workspaceDir: `/synthetic/project-${index}`,
      pinned: false,
      hidden: false,
      orderIndex: index,
      recentAtMs: 1_700_000_000_000 - index,
      latestActivityAtMs: 1_700_000_000_000 - index,
      sessionCount: 0,
    })));
  });
  await openApp(page, "#session=A");

  const projectRows = page.locator('[data-webui-projects-section] [data-webui-project-link]');
  await expect(projectRows).toHaveCount(6);
  const more = page.locator('[data-webui-projects-section]').getByRole("button", { name: "显示更多项目" });
  await expect(more).toHaveText("更多");
  await more.click();
  await expect(projectRows).toHaveCount(8);
  await expect(more).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Load more" })).toHaveCount(0);
});

test("runtime pinned sessions, projects and agents render in one mixed order", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setProjects([
      {
        projectId: 1,
        projectKind: "workspace",
        workspaceDir: "/synthetic/workspace",
        pinned: false,
        hidden: false,
        orderIndex: 0,
        recentAtMs: 1_700_000_000_001,
        latestActivityAtMs: 1_700_000_000_001,
        sessionCount: 2,
      },
      {
        projectId: 2,
        projectKind: "workspace",
        workspaceDir: "/synthetic/other",
        pinned: false,
        hidden: false,
        orderIndex: 1,
        recentAtMs: 1_700_000_000_000,
        latestActivityAtMs: 1_700_000_000_000,
        sessionCount: 0,
      },
    ]);
    window.__fixture.setSidebarState({
      pins: [
        { item_type: "project", id: "/synthetic/other", project_key: "workspace:/synthetic/other" },
        {
          item_type: "agent",
          id: "agent:worker",
          agent: { name: "agent:worker", displayName: "Worker Agent" },
        },
        { item_type: "session", id: "B" },
        { item_type: "session", id: "A" },
      ],
      sections: {
        sections: [],
        assignments: {},
        projectAssignments: {},
        collapsed: {},
        sessionOrder: {},
        pinnedFrom: { sessions: {}, projects: {} },
        blockOrder: ["pinned"],
        imported: true,
      },
    });
  });
  await openApp(page, "#session=B");

  const rows = await page.locator("[data-webui-pinned-order-item]").evaluateAll((nodes) =>
    nodes.map((node) => {
      const kind = node.getAttribute("data-webui-pinned-order-item");
      const id =
        node.querySelector("[data-webui-project-link]")?.getAttribute("data-webui-project-link") ??
        node.querySelector("[data-webui-agent-link]")?.getAttribute("data-webui-agent-link") ??
        node.querySelector("[data-webui-session-link]")?.getAttribute("data-webui-session-link");
      return { kind, id };
    }),
  );
  expect(rows).toEqual([
    { kind: "project", id: "/synthetic/other" },
    { kind: "agent", id: "agent:worker" },
    { kind: "session", id: "B" },
    { kind: "session", id: "A" },
  ]);
  const agentRow = page.locator('[data-webui-agent-link="agent:worker"]');
  await expect(agentRow).toContainText("Worker Agent");
  await expect(agentRow.locator(".webui-agent-avatar")).toBeVisible();
});

test("clicking a pinned agent opens the home composer and creates its session on send", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setSidebarState({
      pins: [
        {
          item_type: "agent",
          id: "agent:worker",
          agent: { name: "agent:worker", displayName: "Worker Agent" },
        },
      ],
      sections: {
        sections: [],
        assignments: {},
        projectAssignments: {},
        collapsed: {},
        sessionOrder: {},
        pinnedFrom: { sessions: {}, projects: {} },
        blockOrder: ["pinned"],
        imported: true,
      },
    });
  });
  await openApp(page, "#session=A");

  await page.locator('[data-webui-agent-link="agent:worker"]').click();
  await expect(page.locator('[data-webui-agent-link="agent:worker"]')).toHaveAttribute(
    "data-webui-agent-active",
    "true",
  );
  expect(page.url()).not.toContain("#session=");
  const composer = page.getByPlaceholder("输入消息…（输入 / 唤起命令）");
  await expect(composer).toBeVisible();
  await composer.fill("run as worker");
  await page.getByRole("button", { name: "发送" }).click();
  await expect.poll(() =>
    page.evaluate(() =>
      window.__fixture.requests.some(
        (request) =>
          request.operation === "createSession" &&
          request.body?.name === "agent:worker",
      ),
    ),
  ).toBe(true);
});

test("the agent row menu moves a mixed pinned item across types and persists the order", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setProjects([
      {
        projectId: 1,
        projectKind: "workspace",
        workspaceDir: "/synthetic/workspace",
        pinned: false,
        hidden: false,
        orderIndex: 0,
        recentAtMs: 1_700_000_000_001,
        latestActivityAtMs: 1_700_000_000_001,
        sessionCount: 2,
      },
      {
        projectId: 2,
        projectKind: "workspace",
        workspaceDir: "/synthetic/other",
        pinned: false,
        hidden: false,
        orderIndex: 1,
        recentAtMs: 1_700_000_000_000,
        latestActivityAtMs: 1_700_000_000_000,
        sessionCount: 0,
      },
    ]);
    window.__fixture.setSidebarState({
      pins: [
        { item_type: "project", id: "/synthetic/other", project_key: "workspace:/synthetic/other" },
        {
          item_type: "agent",
          id: "agent:worker",
          agent: { name: "agent:worker", displayName: "Worker Agent" },
        },
        { item_type: "session", id: "B" },
      ],
      sections: {
        sections: [],
        assignments: {},
        projectAssignments: {},
        collapsed: {},
        sessionOrder: {},
        pinnedFrom: { sessions: {}, projects: {} },
        blockOrder: ["pinned"],
        imported: true,
      },
    });
  });
  await openApp(page, "#session=B");

  await page.locator(".webui-pinned-agent-row").hover();
  await page.getByRole("button", { name: "Worker Agent 更多操作" }).click();
  await page.getByRole("menuitem", { name: "上移" }).click();
  await expect.poll(() =>
    page.evaluate(() => {
      const request = window.__fixture.requests.find(
        (entry) => entry.operation === "setSidebarPinnedOrder",
      );
      return request?.body?.items?.map((item) => `${item.item_type}:${item.id}`);
    }),
  ).toEqual([
    "agent:agent:worker",
    "project:/synthetic/other",
    "session:B",
  ]);
  const rows = await page.locator("[data-webui-pinned-order-item]").evaluateAll((nodes) =>
    nodes.map((node) => {
      const kind = node.getAttribute("data-webui-pinned-order-item");
      const id =
        node.querySelector("[data-webui-project-link]")?.getAttribute("data-webui-project-link") ??
        node.querySelector("[data-webui-agent-link]")?.getAttribute("data-webui-agent-link") ??
        node.querySelector("[data-webui-session-link]")?.getAttribute("data-webui-session-link");
      return `${kind}:${id}`;
    }),
  );
  expect(rows).toEqual([
    "agent:agent:worker",
    "project:/synthetic/other",
    "session:B",
  ]);
});

test("an unpinned agent pins from the Agents management list and appears in the rail", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setPluginManagementResult("listAgents", {
      agents: [
        {
          name: "worker",
          displayName: "Worker Agent",
          description: "Synthetic worker",
          agentRole: "worker",
        },
      ],
    });
    window.__fixture.setSidebarState({
      pins: [],
      sections: {
        sections: [],
        assignments: {},
        projectAssignments: {},
        collapsed: {},
        sessionOrder: {},
        pinnedFrom: { sessions: {}, projects: {} },
        blockOrder: ["pinned"],
        imported: true,
      },
    });
  });
  await openApp(page, "#session=A");
  await page.getByRole("button", { name: "插件" }).first().click();
  await page.getByTestId("plugin-manage-trigger").click();
  await page.locator(".webui-plugin-category-filter button", { hasText: "Agents" }).click();

  const row = page.locator('[data-webui-agent-row="worker"]');
  const pin = row.locator('[data-webui-agent-pin="worker"]');
  await expect(row).toBeVisible();
  await row.hover();
  await expect(pin).toHaveAttribute("aria-pressed", "false");
  await expect(pin).toHaveAttribute("aria-label", "置顶");
  await pin.click();

  await expect.poll(() =>
    page.evaluate(() =>
      window.__fixture.requests.find(
        (request) => request.operation === "pinSidebarItem",
      )?.body,
    ),
  ).toEqual({ item_type: "agent", id: "worker", pinned: true });
  await expect(pin).toHaveAttribute("aria-pressed", "true");
  await expect(pin).toHaveAttribute("aria-label", "取消置顶");
  await expect(page.locator('[data-webui-agent-link="worker"]')).toBeVisible();

  await pin.click();
  await expect.poll(() =>
    page.evaluate(() => {
      const requests = window.__fixture.requests.filter(
        (request) => request.operation === "pinSidebarItem",
      );
      return requests.at(-1)?.body;
    }),
  ).toEqual({ item_type: "agent", id: "worker", pinned: false });
  await expect(page.locator('[data-webui-agent-link="worker"]')).toHaveCount(0);
});

test("the default project keeps its runtime key and can be pinned and unpinned from the rail", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setProjects([
      {
        projectId: 1,
        projectKind: "workspace",
        workspaceDir: "/synthetic/workspace",
        pinned: false,
        hidden: false,
        orderIndex: 0,
        recentAtMs: 1_700_000_000_001,
        latestActivityAtMs: 1_700_000_000_001,
        sessionCount: 2,
      },
      {
        projectId: 2,
        projectKind: "default",
        workspaceDir: null,
        pinned: false,
        hidden: false,
        orderIndex: 1,
        recentAtMs: 1_700_000_000_000,
        latestActivityAtMs: 1_700_000_000_000,
        sessionCount: 0,
      },
    ]);
    window.__fixture.setSidebarState({
      pins: [{ item_type: "project", id: "default", project_key: "default" }],
      sections: {
        sections: [],
        assignments: {},
        projectAssignments: {},
        collapsed: {},
        sessionOrder: {},
        pinnedFrom: { sessions: {}, projects: {} },
        blockOrder: ["pinned"],
        imported: true,
      },
    });
  });
  await openApp(page, "#session=A");

  const row = page.locator('[data-webui-project-link="default"]');
  await expect(row).toBeVisible();
  await expect(row).toContainText("未选项目");
  const pinned = page.locator('[data-webui-pinned-section="true"]');
  await expect(pinned.locator('[data-webui-project-link="default"]')).toHaveCount(1);

  const projectRow = page.locator('div:has(> [data-webui-project-link="default"])');
  await projectRow.hover();
  await projectRow.getByRole("button", { name: "未选项目 项目操作" }).click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "取消置顶项目" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "重命名项目" })).toBeDisabled();
  await menu.getByRole("menuitem", { name: "取消置顶项目" }).click();

  await expect.poll(() =>
    page.evaluate(() =>
      window.__fixture.requests.find(
        (request) => request.operation === "pinSidebarItem",
      )?.body,
    ),
  ).toEqual({ item_type: "project", id: "default", pinned: false });
  await expect(
    page.locator('[data-webui-pinned-section="true"] [data-webui-project-link="default"]'),
  ).toHaveCount(0);
  await expect(page.locator('[data-webui-project-link="default"]')).toBeVisible();
});

test("dragging a pinned agent across mixed rows drops it at the global index", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setProjects([
      {
        projectId: 1,
        projectKind: "workspace",
        workspaceDir: "/synthetic/workspace",
        pinned: false,
        hidden: false,
        orderIndex: 0,
        recentAtMs: 1_700_000_000_001,
        latestActivityAtMs: 1_700_000_000_001,
        sessionCount: 2,
      },
      {
        projectId: 2,
        projectKind: "workspace",
        workspaceDir: "/synthetic/other",
        pinned: false,
        hidden: false,
        orderIndex: 1,
        recentAtMs: 1_700_000_000_000,
        latestActivityAtMs: 1_700_000_000_000,
        sessionCount: 0,
      },
    ]);
    window.__fixture.setSidebarState({
      pins: [
        { item_type: "project", id: "/synthetic/other", project_key: "workspace:/synthetic/other" },
        {
          item_type: "agent",
          id: "agent:worker",
          agent: { name: "agent:worker", displayName: "Worker Agent" },
        },
        { item_type: "session", id: "B" },
      ],
      sections: {
        sections: [],
        assignments: {},
        projectAssignments: {},
        collapsed: {},
        sessionOrder: {},
        pinnedFrom: { sessions: {}, projects: {} },
        blockOrder: ["pinned"],
        imported: true,
      },
    });
  });
  await openApp(page, "#session=B");

  await page.locator('[data-webui-agent-link="agent:worker"]').evaluate((link) => {
    const source = link.closest('[draggable="true"]');
    const dataTransfer = new DataTransfer();
    window.__pinnedDragTransfer = dataTransfer;
    source.dispatchEvent(
      new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer }),
    );
  });
  await page.waitForTimeout(80);
  await page.locator('[data-webui-pinned-section="true"]').evaluate((target) => {
    const dataTransfer = window.__pinnedDragTransfer;
    const first = target.querySelector("[data-webui-pinned-order-item]");
    const rect = first.getBoundingClientRect();
    const clientY = rect.top + 1;
    target.dispatchEvent(
      new DragEvent("dragover", {
        bubbles: true,
        cancelable: true,
        dataTransfer,
        clientY,
      }),
    );
    target.dispatchEvent(
      new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer,
        clientY,
      }),
    );
  });
  await expect.poll(() =>
    page.evaluate(() => {
      const request = window.__fixture.requests.find(
        (entry) => entry.operation === "setSidebarPinnedOrder",
      );
      return request?.body?.items?.map((item) => `${item.item_type}:${item.id}`);
    }),
  ).toEqual([
    "agent:agent:worker",
    "project:/synthetic/other",
    "session:B",
  ]);
});
