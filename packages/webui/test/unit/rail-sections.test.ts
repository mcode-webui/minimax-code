import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { buildWebuiRailSections, type WebuiProjectGroup } from "../../src/client/features/sessions/projection/rail-groups.js";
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
});
