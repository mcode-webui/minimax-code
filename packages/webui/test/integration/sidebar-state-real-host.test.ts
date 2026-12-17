/**
 * The runtime sidebar state the WebUI rail renders from, over the real host:
 * the pinned items and sidebar-sections state read, a session pin/unpin write
 * that the next read observes, and the OS external-open seam with its audit.
 */
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createWebuiRuntimeHost } from "../../src/runtime/assembly.js";
import { createOperationRegistry } from "../../src/server/operation/operations.js";
import type { OpenExternalAuditEntry } from "../../src/server/file-open.js";
import { removeRealHostDataDir } from "./remove-real-host-data-dir.js";

const disposers: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  try {
    for (const dispose of disposers.splice(0).reverse()) await dispose();
  } finally {
    vi.unstubAllEnvs();
    (await import("@mavis/config")).resetConfig();
  }
});

async function temporaryDataDir(prefix: string): Promise<string> {
  const dataDir = await mkdtemp(join(tmpdir(), prefix));
  disposers.push(() => removeRealHostDataDir(dataDir));
  await mkdir(join(dataDir, "workspace"), { recursive: true });
  return dataDir;
}

describe("runtime sidebar state over the real host", () => {
  it("reads runtime pins and sections, persists a session pin, and audits external opens", async () => {
    const dataDir = await temporaryDataDir("webui-sidebar-state-");
    const workspaceDir = join(dataDir, "workspace");
    await writeFile(join(dataDir, "config.yaml"), "{}\n", { mode: 0o600 });
    await writeFile(join(workspaceDir, "hello.txt"), "hello\n", "utf8");
    vi.stubEnv("MINIMAX_DATA_DIR", dataDir);
    const config = await import("@mavis/config");
    config.resetConfig();
    expect(config.getConfig().dataDir).toBe(dataDir);
    const realFetch = globalThis.fetch;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (/\/mavis\/api\/v[12]\/content/u.test(url)) {
        return new Response(
          JSON.stringify({ pass: true, safe: true, action: 1, errorCode: 0 }),
          {
          status: 200,
          headers: { "content-type": "application/json" },
          },
        );
      }
      return realFetch(input, init);
    });
    disposers.push(() => fetchSpy.mockRestore());

    const audit: OpenExternalAuditEntry[] = [];
    const assembled = await createWebuiRuntimeHost({ dataDir, appVersion: "sidebar-state" });
    disposers.push(() => assembled.host.apiHost.close());
    const registry = createOperationRegistry(
      assembled.harnessPort,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      {
        canOpenExternally: () => true,
        opener: async () => undefined,
        audit: (entry) => {
          audit.push(entry);
        },
      },
    );
    const call = async (name: string, body: unknown): Promise<unknown> => {
      const entry = registry.get(name);
      if (!entry) throw new Error(`${name} was not registered`);
      return ((await entry.handle({ requestId: `${name}-1` }, body)) as { body?: unknown })
        .body;
    };

    const initial = (await call("getSidebarState", undefined)) as {
      pins: readonly { item_type: string; id: string }[];
      sections: {
        sections: readonly unknown[];
        assignments: Record<string, string>;
        imported: boolean;
      };
    };
    expect(initial.pins).toEqual([]);
    expect(initial.sections.sections).toEqual([]);
    expect(initial.sections.imported).toBe(false);

    const created = (await call("createSession", {
      name: "main",
      workspaceDir,
    })) as { session?: { sessionId?: string } };
    const sessionId = created.session?.sessionId;
    expect(typeof sessionId).toBe("string");
    if (typeof sessionId !== "string") throw new Error("session was not created");
    const createdSecond = (await call("createSession", {
      name: "main",
      workspaceDir,
    })) as { session?: { sessionId?: string } };
    const sessionId2 = createdSecond.session?.sessionId;
    expect(typeof sessionId2).toBe("string");
    if (typeof sessionId2 !== "string") throw new Error("second session was not created");

    const pinned = await call("pinSidebarItem", {
      item_type: "session",
      id: sessionId,
      pinned: true,
    });
    expect(pinned).toMatchObject({ success: true, pinned: true });
    const afterPin = (await call("getSidebarState", undefined)) as {
      pins: readonly { item_type: string; id: string }[];
    };
    expect(afterPin.pins).toContainEqual({ item_type: "session", id: sessionId });

    await call("pinSidebarItem", {
      item_type: "session",
      id: sessionId,
      pinned: false,
    });
    const afterUnpin = (await call("getSidebarState", undefined)) as {
      pins: readonly { item_type: string; id: string }[];
    };
    expect(afterUnpin.pins).toEqual([]);

    const defaultSession = (await call("createSession", {
      name: "main",
    })) as { sessionId?: string; session?: { sessionId?: string } };
    expect(defaultSession.session?.sessionId).toBeTruthy();
    const defaultProjects = (await call("listVisibleProjects", {
      limit: 100,
    })) as readonly {
      projectKind: string;
      workspaceDir: string | null;
    }[];
    expect(
      defaultProjects.some(
        (project) => project.projectKind === "default" && project.workspaceDir === null,
      ),
    ).toBe(true);
    await call("pinSidebarItem", {
      item_type: "project",
      id: "default",
      pinned: true,
    });
    const defaultPinned = (await call("getSidebarState", undefined)) as {
      pins: readonly {
        item_type: string;
        id: string;
        workspace_dir?: string;
        project_key?: string;
      }[];
    };
    expect(defaultPinned.pins).toContainEqual({
      item_type: "project",
      id: "default",
      project_key: "default",
    });
    await call("pinSidebarItem", {
      item_type: "project",
      id: "default",
      pinned: false,
    });
    const afterDefaultUnpin = (await call("getSidebarState", undefined)) as {
      pins: readonly { item_type: string; id: string }[];
    };
    expect(afterDefaultUnpin.pins).toEqual([]);

    const createdSection = (await call("createSidebarSection", {
      name: "工作",
    })) as { section: { section_id: string; name: string }; created: boolean };
    expect(createdSection.created).toBe(true);
    expect(createdSection.section.name).toBe("工作");
    const sectionId = createdSection.section.section_id;

    const targetedSection = (await call("createSidebarSection", {
      name: "学习",
      target: { sessionId },
    })) as { section: { section_id: string }; created: boolean };
    const targetedId = targetedSection.section.section_id;
    await call("moveSidebarItem", {
      item_type: "session",
      id: sessionId,
      section: sectionId,
    });
    const afterMove = (await call("getSidebarState", undefined)) as {
      sections: { assignments: Record<string, string> };
    };
    expect(afterMove.sections.assignments[sessionId]).toBe(sectionId);
    await call("moveSidebarItem", {
      item_type: "session",
      id: sessionId2,
      section: sectionId,
    });
    const orderedSessions = (await call("setSidebarSessionOrder", {
      section: sectionId,
      session_ids: [sessionId2, sessionId],
    })) as { section_id: string; session_ids: readonly string[] };
    expect(orderedSessions).toEqual({
      section_id: sectionId,
      session_ids: [sessionId2, sessionId],
    });
    const orderedBlocks = (await call("setSidebarBlockOrder", {
      order: ["pinned", targetedId, sectionId],
    })) as { order: readonly string[] };
    expect(orderedBlocks.order).toEqual(["pinned", targetedId, sectionId]);
    const afterOrdering = (await call("getSidebarState", undefined)) as {
      sections: {
        blockOrder: readonly string[];
        sessionOrder: Record<string, readonly string[]>;
      };
    };
    expect(afterOrdering.sections.blockOrder).toEqual([
      "pinned",
      targetedId,
      sectionId,
    ]);
    expect(afterOrdering.sections.sessionOrder[sectionId]).toEqual([
      sessionId2,
      sessionId,
    ]);

    await call("moveSidebarItem", {
      item_type: "project",
      id: workspaceDir,
      section: targetedId,
    });
    const afterProjectMove = (await call("getSidebarState", undefined)) as {
      sections: { projectAssignments: Record<string, string> };
    };
    expect(Object.values(afterProjectMove.sections.projectAssignments)).toContain(
      targetedId,
    );

    const renamed = (await call("updateSidebarSection", {
      section: sectionId,
      name: "工作区",
      collapsed: true,
    })) as { section_id: string; name: string; collapsed: boolean };
    expect(renamed).toMatchObject({
      section_id: sectionId,
      name: "工作区",
      collapsed: true,
    });

    const released = (await call("deleteSidebarSection", {
      section: targetedId,
    })) as {
      section_id: string;
      released_sessions: number;
      released_projects: number;
    };
    expect(released.section_id).toBe(targetedId);
    expect(released.released_projects).toBeGreaterThanOrEqual(1);
    const afterSectionDelete = (await call("getSidebarState", undefined)) as {
      sections: { sections: readonly { id: string }[]; projectAssignments: Record<string, string> };
    };
    expect(afterSectionDelete.sections.sections.map((s) => s.id)).not.toContain(targetedId);
    expect(Object.values(afterSectionDelete.sections.projectAssignments)).not.toContain(
      targetedId,
    );

    const renamedProject = (await call("renameProject", {
      workspace_dir: workspaceDir,
      name: "项目改名",
    })) as { project_id: string; name: string; workspace_dir?: string };
    expect(renamedProject).toMatchObject({
      name: "项目改名",
      workspace_dir: workspaceDir,
    });
    const projects = (await call("listVisibleProjects", { limit: 100 })) as readonly {
      workspaceDir: string | null;
      displayName?: string | null;
      projectId: number;
    }[];
    expect(
      projects.find((project) => project.workspaceDir === workspaceDir)?.displayName,
    ).toBe("项目改名");
    expect(String(projects.find((project) => project.workspaceDir === workspaceDir)?.projectId))
      .toBe(renamedProject.project_id);

    await call("pinSidebarItem", { item_type: "session", id: sessionId, pinned: true });
    await call("pinSidebarItem", { item_type: "session", id: sessionId2, pinned: true });
    await call("pinSidebarItem", { item_type: "project", id: workspaceDir, pinned: true });
    const pinnedOrder = (await call("setSidebarPinnedOrder", {
      items: [
        { item_type: "session", id: sessionId2 },
        { item_type: "project", id: workspaceDir },
        { item_type: "session", id: sessionId },
      ],
    })) as {
      items: readonly {
        item_type: string;
        id: string;
        project_key?: string;
      }[];
    };
    expect(pinnedOrder.items.map((item) => `${item.item_type}:${item.id}`)).toEqual([
      `session:${sessionId2}`,
      `project:${workspaceDir}`,
      `session:${sessionId}`,
    ]);
    expect(pinnedOrder.items[1]?.project_key).toBe(`workspace:${workspaceDir}`);
    const afterPinnedOrder = (await call("getSidebarState", undefined)) as {
      pins: readonly {
        item_type: string;
        id: string;
        project_key?: string;
      }[];
    };
    expect(afterPinnedOrder.pins.map((item) => `${item.item_type}:${item.id}`)).toEqual([
      `session:${sessionId2}`,
      `project:${workspaceDir}`,
      `session:${sessionId}`,
    ]);

    const listedAgents = (await call("pluginManagement", {
      action: "listAgents",
      input: { limit: 10, include: "identity" },
    })) as {
      agents?: readonly {
        name?: string;
        displayName?: string;
      }[];
    };
    const agent = listedAgents.agents?.find((entry) => entry.name);
    const agentName = agent?.name;
    expect(typeof agentName).toBe("string");
    if (!agentName) throw new Error("a real agent was not listed");
    await call("pinSidebarItem", {
      item_type: "agent",
      id: agentName,
      pinned: true,
    });
    const withAgent = (await call("getSidebarState", undefined)) as {
      pins: readonly {
        item_type: string;
        id: string;
        agent?: { name?: string; displayName?: string };
      }[];
    };
    const agentPin = withAgent.pins.find((pin) => pin.item_type === "agent");
    expect(agentPin).toMatchObject({
      item_type: "agent",
      id: agentName,
      agent: {
        name: agentName,
        ...(agent?.displayName ? { displayName: agent.displayName } : {}),
      },
    });
    const mixedOrder = (await call("setSidebarPinnedOrder", {
      items: [
        { item_type: "agent", id: agentName },
        { item_type: "session", id: sessionId },
        { item_type: "project", id: workspaceDir },
        { item_type: "session", id: sessionId2 },
      ],
    })) as {
      items: readonly {
        item_type: string;
        id: string;
        project_key?: string;
      }[];
    };
    expect(mixedOrder.items.map((item) => `${item.item_type}:${item.id}`)).toEqual([
      `agent:${agentName}`,
      `session:${sessionId}`,
      `project:${workspaceDir}`,
      `session:${sessionId2}`,
    ]);
    const afterMixedOrder = (await call("getSidebarState", undefined)) as {
      pins: readonly { item_type: string; id: string }[];
    };
    expect(afterMixedOrder.pins.map((item) => `${item.item_type}:${item.id}`)).toEqual([
      `agent:${agentName}`,
      `session:${sessionId}`,
      `project:${workspaceDir}`,
      `session:${sessionId2}`,
    ]);
    await call("pinSidebarItem", {
      item_type: "agent",
      id: agentName,
      pinned: false,
    });
    const afterAgentUnpin = (await call("getSidebarState", undefined)) as {
      pins: readonly { item_type: string; id: string }[];
    };
    expect(afterAgentUnpin.pins.some((pin) => pin.item_type === "agent")).toBe(false);

    const opened = await call("openExternal", {
      sessionId,
      path: "hello.txt",
    });
    expect(opened).toMatchObject({ ok: true, status: "dispatched", path: "hello.txt" });
    const denied = await call("openExternal", {
      sessionId,
      path: "../outside.txt",
    });
    expect(denied).toMatchObject({ ok: false, code: "OUT_OF_WORKSPACE" });
    expect(audit.map((entry) => entry.outcome)).toEqual(["dispatch_pending", "dispatched", "denied"]);
  }, 240_000);
});
