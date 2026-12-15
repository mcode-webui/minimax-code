import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  buildWebuiRailSections,
  orderWebuiRailBlockIds,
  orderWebuiRailPinnedProjects,
  orderWebuiRailPinnedSessions,
  pinnedOrderOfState,
  planWebuiRailBlockReorder,
  planWebuiRailBlockStep,
  planWebuiRailItemDrop,
  planWebuiRailPinnedOrderMove,
  planWebuiRailSessionStep,
  mergeWebuiRailPinnedOrder,
  groupWebuiSessionsByWorkspace,
  webuiRailProjectKey,
  WEBUI_DEFAULT_PROJECT_KEY,
  webuiBlockMoveAvailability,
  webuiPinnedMoveAvailability,
  webuiSessionStepAvailability,
  type WebuiProjectGroup,
  type WebuiRailSectionGroup,
} from "../../src/client/features/sessions/projection/rail-groups.js";
import {
  createWebuiBrowserStorage,
  WEBUI_RAIL_PINNED_ORDER_STORAGE_KEY,
} from "../../src/client/platform/storage.js";
import { createWebuiMemoryStorage } from "./support/memory-storage.js";
import { WebuiProjectList } from "../../src/client/features/sessions/ui/SessionRail.js";
import type {
  WebuiClientProject,
  WebuiClientSession,
  WebuiClientSessionPage,
} from "../../src/client/features/sessions/contracts/session-view.js";
import type { WebuiSidebarSectionsState } from "../../src/shared/contracts/session.js";

function session(
  sessionId: string,
  over: Partial<WebuiClientSession> = {},
): WebuiClientSession {
  return { sessionId, agentName: "main", createdAt: 0, updatedAt: 1, ...over };
}

const WORKSPACE = "/w/one";
const OTHER = "/w/two";

describe("default project mapping", () => {
  it("maps the runtime default project and default-workspace sessions to the default key", () => {
    expect(
      webuiRailProjectKey({ isDefaultWorkspace: true, workspaceDir: "/w/one" }),
    ).toBe(WEBUI_DEFAULT_PROJECT_KEY);
    expect(webuiRailProjectKey({ workspaceDir: null })).toBe(
      WEBUI_DEFAULT_PROJECT_KEY,
    );
    expect(webuiRailProjectKey({ workspaceDir: " /w/one " })).toBe("/w/one");

    const groups = groupWebuiSessionsByWorkspace([
      session("default-session", {
        sessionId: "default-session",
        isDefaultWorkspace: true,
        workspaceDir: "/ignored/default/path",
        updatedAt: 20,
      }),
      session("workspace-session", {
        sessionId: "workspace-session",
        workspaceDir: "/w/one",
        updatedAt: 10,
      }),
    ]);
    expect(groups).toEqual([
      {
        key: "default",
        name: "未选项目",
        latestSessionId: "default-session",
        sessionIds: ["default-session"],
        updatedAt: 20,
      },
      {
        key: "/w/one",
        name: "one",
        workspaceDir: "/w/one",
        latestSessionId: "workspace-session",
        sessionIds: ["workspace-session"],
        updatedAt: 10,
      },
    ]);
  });

  it("keeps the default project out of sections while allowing it in the pinned area", () => {
    expect(
      planWebuiRailItemDrop({
        sections: [
          {
            sectionId: "sec_a",
            name: "工作",
            collapsed: false,
            projects: [],
            sessions: [],
          },
        ],
        pinnedOrder: [],
        item: {
          kind: "project",
          id: WEBUI_DEFAULT_PROJECT_KEY,
          pinned: false,
        },
        target: { kind: "section", sectionId: "sec_a", index: 0 },
      }),
    ).toBeUndefined();
    expect(
      planWebuiRailItemDrop({
        sections: [],
        pinnedOrder: [],
        item: {
          kind: "project",
          id: WEBUI_DEFAULT_PROJECT_KEY,
          pinned: false,
        },
        target: { kind: "pinned" },
      }),
    ).toEqual({
      action: "pin",
      itemType: "project",
      id: WEBUI_DEFAULT_PROJECT_KEY,
      pinned: true,
    });
  });
});

function project(workspaceDir: string, projectId: number): WebuiProjectGroup {
  return {
    key: workspaceDir,
    name: workspaceDir,
    workspaceDir,
    latestSessionId: "",
    sessionIds: [],
    updatedAt: 100,
    pinned: false,
  };
}

function record(workspaceDir: string, projectId: number): WebuiClientProject {
  return {
    projectId,
    projectKind: "workspace",
    workspaceDir,
    pinned: false,
    hidden: false,
    orderIndex: 0,
    recentAtMs: 1_700_000_000_000,
    latestActivityAtMs: 1_700_000_000_000,
    sessionCount: 2,
  } as WebuiClientProject;
}

const SECTION_STATE: WebuiSidebarSectionsState = {
  sections: [{ id: "sec_a", name: "工作", createdAt: 1 }],
  assignments: { s2: "sec_a" },
  projectAssignments: { [WORKSPACE]: "sec_a" },
  collapsed: {},
  sessionOrder: { sec_a: ["s2"] },
  pinnedFrom: { sessions: {}, projects: {} },
  blockOrder: ["pinned", "sec_a"],
  imported: true,
};

const PAGE: WebuiClientSessionPage = {
  sessions: [
    session("s1", { workspaceDir: WORKSPACE }),
    session("s2", { workspaceDir: OTHER }),
  ],
  hasMore: false,
};

describe("buildWebuiRailSections", () => {
  it("groups assigned projects and chats into their section and removes them from the ordinary list", () => {
    const projects: WebuiProjectGroup[] = [
      { ...project(WORKSPACE, 1), sessionIds: ["s1"] },
      { ...project(OTHER, 2), sessionIds: ["s2"] },
    ];
    const partition = buildWebuiRailSections({
      sections: SECTION_STATE,
      projects,
      sessions: PAGE.sessions,
    });
    expect(partition.sections).toHaveLength(1);
    expect(partition.sections[0]?.name).toBe("工作");
    expect(partition.sections[0]?.sessions.map((entry) => entry.sessionId)).toEqual(["s2"]);
    expect(partition.sections[0]?.projects.map((entry) => entry.key)).toEqual([WORKSPACE]);
    // s2 is assigned to the section, so it no longer appears under /w/two.
    expect(partition.projects.map((entry) => entry.key)).toEqual([OTHER]);
    expect(partition.projects[0]?.sessionIds).toEqual([]);
  });

  it("lets pinned items win over a stale section assignment", () => {
    const underlying = new Map<string, WebuiProjectGroup>([
      [WORKSPACE, { ...project(WORKSPACE, 1), sessionIds: ["s1"] }],
      [OTHER, { ...project(OTHER, 2), sessionIds: ["s2"] }],
    ]);
    const partition = buildWebuiRailSections({
      sections: { ...SECTION_STATE, assignments: { s1: "sec_a", s2: "sec_a" }, projectAssignments: {} },
      projects: [...underlying.values()],
      sessions: PAGE.sessions,
      pinnedSessions: { s1: true },
    });
    expect(partition.sections[0]?.sessions.map((entry) => entry.sessionId)).toEqual(["s2"]);
    expect(partition.projects.find((entry) => entry.key === WORKSPACE)?.sessionIds).toEqual(["s1"]);
  });

  it("honors recorded section session order", () => {
    const sessions = [
      session("s3"),
      session("s2"),
      session("s1"),
    ];
    const partition = buildWebuiRailSections({
      sections: {
        ...SECTION_STATE,
        assignments: { s1: "sec_a", s2: "sec_a", s3: "sec_a" },
        projectAssignments: {},
        sessionOrder: { sec_a: ["s3", "s1"] },
      },
      projects: [],
      sessions,
    });
    expect(partition.sections[0]?.sessions.map((entry) => entry.sessionId)).toEqual([
      "s3",
      "s1",
      "s2",
    ]);
  });
});

describe("WebuiProjectList runtime sections", () => {
  it("renders section headers, assigned chats and collapse controls", () => {
    const html = renderToStaticMarkup(
      createElement(WebuiProjectList, {
        page: PAGE,
        projectRecords: [record(WORKSPACE, 1), record(OTHER, 2)],
        loading: false,
        now: 1_000_000,
        sidebarSections: SECTION_STATE,
        onToggleSectionCollapsed: () => {},
      }),
    );
    expect(html).toContain('data-webui-runtime-section="sec_a"');
    expect(html).toContain('data-webui-rail-section-id="sec_a"');
    expect(html).toContain('aria-label="工作 分区操作"');
    expect(html).toContain('title="分区操作"');
    expect(html).toContain('data-webui-section-sessions="sec_a"');
    expect(html).toContain('data-webui-session-link="s2"');
    expect(html).toContain("工作");
  });

  it("renders blocks in runtime block order with pinned block controls", () => {
    const html = renderToStaticMarkup(
      createElement(WebuiProjectList, {
        page: PAGE,
        projectRecords: [],
        loading: false,
        now: 1_000_000,
        sidebarSections: {
          ...SECTION_STATE,
          sections: [
            { id: "sec_a", name: "工作", createdAt: 1 },
            { id: "sec_b", name: "学习", createdAt: 2 },
          ],
          assignments: { s2: "sec_b" },
          projectAssignments: {},
          sessionOrder: { sec_b: ["s2"] },
          blockOrder: ["sec_b", "pinned", "sec_a"],
        },
        onToggleSectionCollapsed: () => {},
      }),
    );
    const secB = html.indexOf('data-webui-runtime-section="sec_b"');
    const pinned = html.indexOf('data-webui-rail-block="pinned"');
    const secA = html.indexOf('data-webui-runtime-section="sec_a"');
    expect(secB).toBeGreaterThanOrEqual(0);
    expect(pinned).toBeGreaterThan(secB);
    expect(secA).toBeGreaterThan(pinned);
    expect(html).toContain('aria-label="置顶 分区操作"');
    expect(html).toContain('draggable="true"');
  });
});

describe("rail ordering plans", () => {
  const groups: readonly WebuiRailSectionGroup[] = [
    {
      sectionId: "sec_a",
      name: "工作",
      collapsed: false,
      projects: [],
      sessions: [session("s1"), session("s2")],
    },
    {
      sectionId: "sec_b",
      name: "学习",
      collapsed: false,
      projects: [],
      sessions: [session("s3")],
    },
  ];

  it("orders blocks, plans drag moves and accessible steps", () => {
    expect(
      orderWebuiRailBlockIds(["sec_a", "sec_b"], ["sec_b", "pinned", "sec_a"]),
    ).toEqual(["sec_b", "pinned", "sec_a"]);
    expect(
      orderWebuiRailBlockIds(["sec_a", "sec_b"], []),
    ).toEqual(["pinned", "sec_a", "sec_b"]);
    expect(
      planWebuiRailBlockReorder({
        sectionIds: ["sec_a", "sec_b"],
        blockOrder: ["pinned", "sec_a", "sec_b"],
        activeId: "sec_b",
        targetId: "pinned",
        after: false,
      }),
    ).toEqual(["sec_b", "pinned", "sec_a"]);
    expect(
      planWebuiRailBlockReorder({
        sectionIds: ["sec_a", "sec_b"],
        blockOrder: ["pinned", "sec_a", "sec_b"],
        activeId: "sec_b",
        targetId: "sec_b",
        after: false,
      }),
    ).toBeUndefined();
    expect(
      planWebuiRailBlockStep({
        sectionIds: ["sec_a", "sec_b"],
        blockOrder: ["pinned", "sec_a", "sec_b"],
        id: "sec_b",
        direction: -1,
      }),
    ).toEqual(["pinned", "sec_b", "sec_a"]);
    expect(
      planWebuiRailBlockStep({
        sectionIds: ["sec_a", "sec_b"],
        blockOrder: ["pinned", "sec_a", "sec_b"],
        id: "pinned",
        direction: -1,
      }),
    ).toBeUndefined();
    expect(
      webuiBlockMoveAvailability({
        sectionIds: ["sec_a", "sec_b"],
        blockOrder: ["pinned", "sec_a", "sec_b"],
        id: "sec_a",
      }),
    ).toEqual({ canMoveUp: true, canMoveDown: true });
  });

  it("plans same-section, cross-section and pinned drops", () => {
    expect(
      planWebuiRailItemDrop({
        sections: groups,
        item: { kind: "session", id: "s1", sectionId: "sec_a", pinned: false },
        target: { kind: "section", sectionId: "sec_a", index: 0 },
      }),
    ).toBeUndefined();
    expect(
      planWebuiRailItemDrop({
        sections: groups,
        item: { kind: "session", id: "s1", sectionId: "sec_a", pinned: false },
        target: { kind: "section", sectionId: "sec_a", index: 2 },
      }),
    ).toEqual({
      action: "order-session",
      sectionId: "sec_a",
      sessionIds: ["s2", "s1"],
    });
    expect(
      planWebuiRailItemDrop({
        sections: groups,
        item: { kind: "session", id: "s1", sectionId: "sec_a", pinned: false },
        target: { kind: "section", sectionId: "sec_b", index: 0 },
      }),
    ).toEqual({
      action: "move",
      itemType: "session",
      id: "s1",
      sectionId: "sec_b",
      position: 0,
      sessionOrder: ["s1", "s3"],
    });
    expect(
      planWebuiRailItemDrop({
        sections: groups,
        item: { kind: "session", id: "s4", pinned: false },
        target: { kind: "pinned" },
      }),
    ).toEqual({
      action: "pin",
      itemType: "session",
      id: "s4",
      pinned: true,
    });
    expect(
      planWebuiRailItemDrop({
        sections: groups,
        item: { kind: "session", id: "s4", pinned: true },
        target: { kind: "pinned" },
      }),
    ).toBeUndefined();
    expect(
      planWebuiRailItemDrop({
        sections: groups,
        item: { kind: "session", id: "s4", pinned: true, sectionId: "sec_a" },
        target: { kind: "section", sectionId: "sec_b", index: 1 },
      }),
    ).toEqual({
      action: "move",
      itemType: "session",
      id: "s4",
      sectionId: "sec_b",
      position: 1,
      sessionOrder: ["s3", "s4"],
    });
    expect(
      planWebuiRailItemDrop({
        sections: groups,
        item: { kind: "session", id: "s1", sectionId: "sec_a", pinned: false },
        target: { kind: "unsectioned" },
      }),
    ).toEqual({
      action: "move",
      itemType: "session",
      id: "s1",
      sectionId: null,
    });
    expect(
      planWebuiRailItemDrop({
        sections: groups,
        item: { kind: "session", id: "s1", pinned: true },
        target: { kind: "unsectioned" },
      }),
    ).toEqual({
      action: "pin",
      itemType: "session",
      id: "s1",
      pinned: false,
    });
    expect(
      planWebuiRailItemDrop({
        sections: groups,
        item: { kind: "project", id: "/w/one", pinned: false },
        target: { kind: "section", sectionId: "sec_a", index: 0 },
      }),
    ).toEqual({
      action: "move",
      itemType: "project",
      id: "/w/one",
      sectionId: "sec_a",
    });
  });

  it("plans accessible chat steps and availability inside a section", () => {
    expect(
      planWebuiRailSessionStep({ sections: groups, sessionId: "s1", direction: 1 }),
    ).toEqual({ sectionId: "sec_a", sessionIds: ["s2", "s1"] });
    expect(
      planWebuiRailSessionStep({ sections: groups, sessionId: "s2", direction: 1 }),
    ).toBeUndefined();
    expect(
      webuiSessionStepAvailability(groups, "s1"),
    ).toEqual({ canMoveUp: false, canMoveDown: true });
    expect(
      webuiSessionStepAvailability(groups, "s3"),
    ).toEqual({ canMoveUp: false, canMoveDown: false });
    expect(
      webuiSessionStepAvailability(groups, "missing"),
    ).toEqual({ canMoveUp: false, canMoveDown: false });
  });
});

describe("pinned-region ordering", () => {
  const order = [
    { item_type: "session" as const, id: "s2" },
    {
      item_type: "project" as const,
      id: WORKSPACE,
      project_key: `workspace:${WORKSPACE}`,
    },
    { item_type: "agent" as const, id: "agent-a" },
    { item_type: "session" as const, id: "s1" },
    { item_type: "project" as const, id: OTHER },
  ];

  it("derives pinned order from runtime pins and applies it to rows", () => {
    expect(
      pinnedOrderOfState({
        pins: [
          { item_type: "session", id: "s1" },
          { item_type: "agent", id: "agent-a" },
          {
            item_type: "project",
            id: WORKSPACE,
            project_key: `workspace:${WORKSPACE}`,
          },
        ],
      }),
    ).toEqual([
      { item_type: "session", id: "s1" },
      { item_type: "agent", id: "agent-a" },
      {
        item_type: "project",
        id: WORKSPACE,
        project_key: `workspace:${WORKSPACE}`,
      },
    ]);
    expect(
      orderWebuiRailPinnedSessions([session("s1"), session("s2")], order).map(
        (entry) => entry.sessionId,
      ),
    ).toEqual(["s2", "s1"]);
    expect(
      orderWebuiRailPinnedSessions(
        [session("s3"), session("s1"), session("s2")],
        order,
      ).map((entry) => entry.sessionId),
    ).toEqual(["s2", "s1", "s3"]);
    expect(
      orderWebuiRailPinnedProjects(
        [project(OTHER, 2), project(WORKSPACE, 1)],
        order,
      ).map((entry) => entry.key),
    ).toEqual([WORKSPACE, OTHER]);
  });

  it("reorders mixed pinned rows across types and reports global availability", () => {
    expect(
      planWebuiRailPinnedOrderMove({
        order,
        itemType: "session",
        id: "s1",
        direction: -1,
      }),
    ).toEqual([
      order[0],
      order[1],
      order[3],
      order[2],
      order[4],
    ]);
    expect(
      planWebuiRailPinnedOrderMove({
        order,
        itemType: "session",
        id: "s2",
        direction: 1,
      }),
    ).toEqual([
      order[1],
      order[0],
      order[2],
      order[3],
      order[4],
    ]);
    expect(
      planWebuiRailPinnedOrderMove({
        order,
        itemType: "agent",
        id: "agent-a",
        direction: -1,
      }),
    ).toEqual([
      order[0],
      order[2],
      order[1],
      order[3],
      order[4],
    ]);
    expect(
      planWebuiRailPinnedOrderMove({
        order,
        itemType: "project",
        id: WORKSPACE,
        direction: 1,
      }),
    ).toEqual([
      order[0],
      order[2],
      order[1],
      order[3],
      order[4],
    ]);
    expect(
      planWebuiRailPinnedOrderMove({
        order,
        itemType: "session",
        id: "s2",
        targetIndex: 3,
      }),
    ).toEqual([
      order[1],
      order[2],
      order[0],
      order[3],
      order[4],
    ]);
    expect(
      planWebuiRailPinnedOrderMove({
        order,
        itemType: "session",
        id: "s2",
        direction: -1,
      }),
    ).toBeUndefined();
    expect(
      planWebuiRailPinnedOrderMove({
        order,
        itemType: "project",
        id: OTHER,
        direction: 1,
      }),
    ).toBeUndefined();
    expect(
      planWebuiRailPinnedOrderMove({
        order,
        itemType: "session",
        id: "s2",
        targetIndex: 0,
      }),
    ).toBeUndefined();
    expect(webuiPinnedMoveAvailability(order, "session", "s2")).toEqual({
      canMoveUp: false,
      canMoveDown: true,
    });
    expect(webuiPinnedMoveAvailability(order, "project", OTHER)).toEqual({
      canMoveUp: true,
      canMoveDown: false,
    });
    expect(webuiPinnedMoveAvailability(order, "agent", "agent-a")).toEqual({
      canMoveUp: true,
      canMoveDown: true,
    });
    // Hidden refs stay in the full roster while moves follow the visible rows.
    const hiddenOrder = [
      { item_type: "session" as const, id: "s1" },
      { item_type: "session" as const, id: "hidden" },
      { item_type: "agent" as const, id: "agent-a" },
    ];
    expect(
      planWebuiRailPinnedOrderMove({
        order: hiddenOrder,
        visible: [hiddenOrder[0], hiddenOrder[2]],
        itemType: "session",
        id: "s1",
        direction: 1,
      }),
    ).toEqual([hiddenOrder[1], hiddenOrder[2], hiddenOrder[0]]);
  });

  it("plans pinned drops and merges stored fallback order onto runtime pins", () => {
    expect(
      planWebuiRailItemDrop({
        sections: [],
        pinnedOrder: order,
        item: { kind: "session", id: "s2", pinned: true },
        target: { kind: "pinned", index: 2 },
      }),
    ).toEqual({
      action: "order-pinned",
      items: [
        order[1],
        { item_type: "session", id: "s2" },
        order[2],
        order[3],
        order[4],
      ],
    });
    expect(
      planWebuiRailItemDrop({
        sections: [],
        pinnedOrder: order,
        item: { kind: "agent", id: "agent-a", pinned: true },
        target: { kind: "pinned", index: 0 },
      }),
    ).toEqual({
      action: "order-pinned",
      items: [
        order[2],
        order[0],
        order[1],
        order[3],
        order[4],
      ],
    });
    expect(
      planWebuiRailItemDrop({
        sections: [],
        pinnedOrder: order,
        item: { kind: "agent", id: "agent-a", pinned: true },
        target: { kind: "unsectioned" },
      }),
    ).toEqual({
      action: "pin",
      itemType: "agent",
      id: "agent-a",
      pinned: false,
    });
    expect(
      planWebuiRailItemDrop({
        sections: [
          {
            sectionId: "sec_a",
            name: "工作",
            collapsed: false,
            projects: [],
            sessions: [],
          },
        ],
        pinnedOrder: order,
        item: { kind: "agent", id: "agent-a", pinned: true },
        target: { kind: "section", sectionId: "sec_a", index: 0 },
      }),
    ).toBeUndefined();
    expect(
      planWebuiRailItemDrop({
        sections: [],
        pinnedOrder: order,
        item: { kind: "session", id: "s3", pinned: false },
        target: { kind: "pinned", index: 0 },
      }),
    ).toEqual({
      action: "pin",
      itemType: "session",
      id: "s3",
      pinned: true,
    });
    expect(
      mergeWebuiRailPinnedOrder(order, [
        { item_type: "session", id: "s1" },
        { item_type: "agent", id: "agent-a" },
        { item_type: "session", id: "missing" },
        { item_type: "project", id: OTHER },
      ]),
    ).toEqual([order[3], order[2], order[4], order[0], order[1]]);
  });

  it("persists the fallback pinned order in browser storage", () => {
    const backing = createWebuiMemoryStorage();
    const storage = createWebuiBrowserStorage(backing);
    expect(storage.writePinnedOrder(order)).toEqual(order);
    expect(storage.readPinnedOrder()).toEqual(order);
    backing.setItem(WEBUI_RAIL_PINNED_ORDER_STORAGE_KEY, "{bad");
    expect(storage.readPinnedOrder()).toEqual([]);
    expect(storage.readPinnedOrderFallback()).toBe(false);
    storage.writePinnedOrderFallback(true);
    expect(storage.readPinnedOrderFallback()).toBe(true);
    expect(storage.writePinnedOrder(order)).toEqual(order);
    storage.writePinnedOrderFallback(false);
    expect(storage.readPinnedOrderFallback()).toBe(false);
  });

  it("renders pinned sessions and projects in the persisted order", () => {
    const html = renderToStaticMarkup(
      createElement(WebuiProjectList, {
        page: {
          sessions: [
            session("s1", { workspaceDir: WORKSPACE }),
            session("s2", { workspaceDir: OTHER }),
          ],
          hasMore: false,
        },
        projectRecords: [record(WORKSPACE, 1), record(OTHER, 2)],
        loading: false,
        now: 1_000_000,
        pinnedSessions: { s1: true, s2: true },
        pinnedProjects: { [WORKSPACE]: true, [OTHER]: true },
        pinnedOrder: order,
      }),
    );
    const s2 = html.indexOf('data-webui-session-link="s2"');
    const s1 = html.indexOf('data-webui-session-link="s1"');
    expect(s2).toBeGreaterThanOrEqual(0);
    expect(s1).toBeGreaterThan(s2);
    const other = html.indexOf(`data-webui-project-link="${OTHER}"`);
    const workspace = html.indexOf(`data-webui-project-link="${WORKSPACE}"`);
    expect(other).toBeGreaterThanOrEqual(0);
    expect(workspace).toBeGreaterThanOrEqual(0);
    expect(other).toBeGreaterThan(workspace);
    expect(html).toContain('data-webui-pinned-order-item="session"');
    expect(html).toContain('data-webui-pinned-order-item="project"');
  });

  it("renders pinned sessions, projects and agents in one mixed roster", () => {
    const mixedOrder = [
      { item_type: "project" as const, id: OTHER },
      { item_type: "agent" as const, id: "agent-a" },
      { item_type: "session" as const, id: "s1" },
      {
        item_type: "project" as const,
        id: WORKSPACE,
        project_key: `workspace:${WORKSPACE}`,
      },
      { item_type: "session" as const, id: "s2" },
    ];
    const html = renderToStaticMarkup(
      createElement(WebuiProjectList, {
        page: {
          sessions: [
            session("s1", { workspaceDir: WORKSPACE }),
            session("s2", { workspaceDir: OTHER }),
          ],
          hasMore: false,
        },
        projectRecords: [record(WORKSPACE, 1), record(OTHER, 2)],
        loading: false,
        now: 1_000_000,
        pinnedSessions: { s1: true, s2: true },
        pinnedProjects: { [WORKSPACE]: true, [OTHER]: true },
        pinnedAgents: {
          "agent-a": {
            id: "agent-a",
            name: "worker",
            displayName: "Worker Agent",
          },
        },
        activeAgentName: "worker",
        pinnedOrder: mixedOrder,
        onOpenAgent: () => {},
        onToggleAgentPin: () => {},
      }),
    );
    const other = html.indexOf(`data-webui-project-link="${OTHER}"`);
    const agent = html.indexOf('data-webui-agent-link="agent-a"');
    const s1 = html.indexOf('data-webui-session-link="s1"');
    const workspace = html.indexOf(`data-webui-project-link="${WORKSPACE}"`);
    const s2 = html.indexOf('data-webui-session-link="s2"');
    expect(other).toBeGreaterThanOrEqual(0);
    expect(agent).toBeGreaterThan(other);
    expect(s1).toBeGreaterThan(agent);
    expect(workspace).toBeGreaterThan(s1);
    expect(s2).toBeGreaterThan(workspace);
    expect(html).toContain('data-webui-pinned-order-item="agent"');
    expect(html).toContain('data-webui-agent-active="true"');
    expect(html).toContain("Worker Agent");
    expect(html).toContain("webui-agent-avatar");
    expect(html).toContain('data-webui-rail-action="agent-pin"');
  });
});
