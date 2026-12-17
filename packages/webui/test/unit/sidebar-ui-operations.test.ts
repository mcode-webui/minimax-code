import assert from "node:assert/strict";
import { describe, expect, it, vi } from "vitest";
import { CliService } from "../../../local-runtime-v2/src/local/cli-service.js";

import {
  createSidebarSectionOperation,
  deleteSidebarSectionOperation,
  getSidebarStateOperation,
  moveSidebarItemOperation,
  pinSidebarItemOperation,
  renameProjectOperation,
  setSidebarBlockOrderOperation,
  setSidebarSessionOrderOperation,
  setSidebarPinnedOrderOperation,
  updateSidebarSectionOperation,
} from "../../src/server/operation/session.js";
import { openExternalOperation } from "../../src/server/operation/workspace.js";
import { replyUiRequestOperation } from "../../src/server/operation/ui-request.js";
import { createOpenExternalHandlerEntries } from "../../src/server/operation/handlers/open-external.js";
import { createUiRequestHandlerEntries } from "../../src/server/operation/handlers/ui-request.js";
import { createWebuiUiRequestBroker } from "../../src/runtime/ui-request-adapter.js";
import type { WebuiOperationPort } from "../../src/server/operation/bind-handlers.js";
import type { WebuiUiRequestReplyRequest } from "../../src/shared/contracts/stream.js";

describe("sidebar operation descriptors", () => {
  it("accepts an empty getSidebarState request and rejects arguments", () => {
    assert.deepEqual(getSidebarStateOperation.validate(undefined), {
      ok: true,
      body: undefined,
    });
    assert.equal(getSidebarStateOperation.validate({ unexpected: true }).ok, false);
  });

  it("validates pinSidebarItem and updateSidebarSection bodies", () => {
    assert.deepEqual(
      pinSidebarItemOperation.validate({
        item_type: "session",
        id: " s1 ",
        pinned: true,
      }),
      { ok: true, body: { item_type: "session", id: "s1", pinned: true } },
    );
    assert.deepEqual(
      pinSidebarItemOperation.validate({
        item_type: "agent",
        id: " worker ",
        pinned: true,
      }),
      { ok: true, body: { item_type: "agent", id: "worker", pinned: true } },
    );
    assert.equal(
      pinSidebarItemOperation.validate({ item_type: "client", id: "s1", pinned: true }).ok,
      false,
    );
    assert.equal(
      pinSidebarItemOperation.validate({ item_type: "project", id: " ", pinned: true }).ok,
      false,
    );
    assert.equal(
      pinSidebarItemOperation.validate({ item_type: "project", id: "/w", pinned: "yes" }).ok,
      false,
    );
    assert.deepEqual(
      updateSidebarSectionOperation.validate({ section: "sec_1", collapsed: true }),
      { ok: true, body: { section: "sec_1", collapsed: true } },
    );
    assert.equal(
      updateSidebarSectionOperation.validate({ section: "", collapsed: true }).ok,
      false,
    );
    assert.deepEqual(
      updateSidebarSectionOperation.validate({ section: "sec_1", name: " 学习 " }),
      { ok: true, body: { section: "sec_1", name: "学习" } },
    );
    assert.equal(
      updateSidebarSectionOperation.validate({ section: "sec_1" }).ok,
      false,
    );
    assert.equal(
      updateSidebarSectionOperation.validate({ section: "sec_1", name: " " }).ok,
      false,
    );
  });

  it("validates section create/delete, item move and project rename bodies", () => {
    assert.deepEqual(
      createSidebarSectionOperation.validate({ name: " 学习" }),
      { ok: true, body: { name: "学习" } },
    );
    assert.deepEqual(
      createSidebarSectionOperation.validate({
        name: "学习",
        target: { sessionId: "s1" },
      }),
      { ok: true, body: { name: "学习", target: { sessionId: "s1" } } },
    );
    assert.equal(
      createSidebarSectionOperation.validate({
        name: "学习",
        target: { sessionId: "s1", projectKey: "/w" },
      }).ok,
      false,
    );
    assert.equal(
      createSidebarSectionOperation.validate({ name: " " }).ok,
      false,
    );
    assert.deepEqual(
      deleteSidebarSectionOperation.validate({ section: " sec_1 " }),
      { ok: true, body: { section: "sec_1" } },
    );
    assert.equal(deleteSidebarSectionOperation.validate({ section: "" }).ok, false);
    assert.deepEqual(
      moveSidebarItemOperation.validate({
        item_type: "session",
        id: "s1",
        section: "sec_1",
        position: 0,
      }),
      {
        ok: true,
        body: { item_type: "session", id: "s1", section: "sec_1", position: 0 },
      },
    );
    assert.deepEqual(
      moveSidebarItemOperation.validate({
        item_type: "project",
        id: "/w",
        section: null,
      }),
      { ok: true, body: { item_type: "project", id: "/w", section: null } },
    );
    assert.equal(
      moveSidebarItemOperation.validate({
        item_type: "project",
        id: "/w",
        section: "",
      }).ok,
      false,
    );
    assert.deepEqual(
      renameProjectOperation.validate({
        name: " 我的项目 ",
        workspace_dir: " /w ",
      }),
      { ok: true, body: { name: "我的项目", workspace_dir: "/w" } },
    );
    assert.equal(
      renameProjectOperation.validate({ name: "项目" }).ok,
      false,
    );
    assert.equal(
      renameProjectOperation.validate({ name: " ", workspace_dir: "/w" }).ok,
      false,
    );
    assert.deepEqual(
      setSidebarBlockOrderOperation.validate({ order: [" pinned ", "sec_1"] }),
      { ok: true, body: { order: ["pinned", "sec_1"] } },
    );
    assert.equal(
      setSidebarBlockOrderOperation.validate({ order: [""] }).ok,
      false,
    );
    assert.deepEqual(
      setSidebarSessionOrderOperation.validate({
        section: " sec_1 ",
        session_ids: [" s2 ", "s1"],
      }),
      { ok: true, body: { section: "sec_1", session_ids: ["s2", "s1"] } },
    );
    assert.equal(
      setSidebarSessionOrderOperation.validate({
        section: "sec_1",
        session_ids: [1],
      }).ok,
      false,
    );
    assert.deepEqual(
      setSidebarPinnedOrderOperation.validate({
        items: [
          { item_type: "session", id: " s2 " },
          { item_type: "project", id: "/w/one", project_key: " workspace:/w/one " },
        ],
      }),
      {
        ok: true,
        body: {
          items: [
            { item_type: "session", id: "s2" },
            { item_type: "project", id: "/w/one", project_key: "workspace:/w/one" },
          ],
        },
      },
    );
    assert.deepEqual(
      setSidebarPinnedOrderOperation.validate({
        items: [{ item_type: "agent", id: "a" }],
      }),
      { ok: true, body: { items: [{ item_type: "agent", id: "a" }] } },
    );
  });
});

describe("replyUiRequest handler", () => {
  it("settles a waiting broker through the harness reply member", async () => {
    let published: unknown;
    const broker = createWebuiUiRequestBroker({
      publishGlobalEvent: (event) => {
        published = event;
      },
      newRequestId: () => "ui_1",
    });
    const waiting = broker.request({
      sessionId: "s1",
      operation: "panel.open_file",
      target: { path: "src/a.ts" },
    });
    assert.deepEqual(published, {
      type: "ui.request",
      payload: {
        requestId: "ui_1",
        operation: "panel.open_file",
        sessionId: "s1",
        target: { path: "src/a.ts" },
      },
    });
    const port = {
      replyUiRequest: async (request: { requestId: string; reply: { ok: boolean } }) => {
        const reason = broker.reply(
          request.requestId,
          request.reply as never,
        );
        return { accepted: reason === "accepted", reason };
      },
    } as unknown as WebuiOperationPort;
    const entry = createUiRequestHandlerEntries(port).get("replyUiRequest");
    assert.ok(entry);
    const body: WebuiUiRequestReplyRequest = {
      requestId: "ui_1",
      reply: { ok: false, code: "SESSION_NOT_ACTIVE", message: "not active" },
    };
    const result = await entry.handle({ requestId: "r1" }, body);
    assert.deepEqual(result, { body: { accepted: true, reason: "accepted" } });
    assert.deepEqual(await waiting, {
      ok: false,
      code: "SESSION_NOT_ACTIVE",
      message: "not active",
    });
    const replyDescriptor = replyUiRequestOperation.validate(body);
    assert.equal(replyDescriptor.ok, true);
  });

  it("answers unknown without a reply capability", async () => {
    const entry = createUiRequestHandlerEntries({} as WebuiOperationPort).get(
      "replyUiRequest",
    );
    assert.ok(entry);
    const result = await entry.handle(
      { requestId: "r1" },
      { requestId: "ui_missing", reply: { ok: true } },
    );
    assert.deepEqual(result, { body: { accepted: false, reason: "unknown" } });
  });
});

describe("openExternal handler", () => {
  it("runs the file-open seam with the injected opener and audit sink", async () => {
    const audit: unknown[] = [];
    const opened: string[] = [];
    const entry = createOpenExternalHandlerEntries({ getSession: async () => ({ session: { workspaceDir: "/nonexistent/workspace" } }) } as unknown as WebuiOperationPort, {
      canOpenExternally: () => true,
      opener: async (target) => {
        opened.push(target);
      },
      audit: (record) => {
        audit.push(record);
      },
    }).get("openExternal");
    assert.ok(entry);
    // An out-of-workspace path is refused and audited without touching the opener.
    const result = await entry.handle(
      { requestId: "r1" },
      { sessionId: "s1", path: "a.txt" },
    );
    assert.equal((result as { body: { ok: boolean } }).body.ok, false);
    assert.equal(opened.length, 0);
    assert.equal(audit.length, 1);
    assert.equal(openExternalOperation.validate({ sessionId: "s1", workspaceDir: "/", path: "a" }).ok, false);
    assert.equal(openExternalOperation.validate({ sessionId: "s1", path: "a" }).ok, true);
  });
});

describe("CliService.renameProject", () => {
  function makeService(input: {
    readonly projectKind?: "workspace" | "default";
    readonly verdict?: { readonly pass: boolean; readonly errorKind?: string };
  } = {}) {
    const publish = vi.fn();
    const updateDisplayName = vi.fn(async (_reference: unknown, name: string) => ({
      projectId: 7,
      projectKind: "workspace",
      workspaceDir: "/w/one",
      displayName: name,
    }));
    const cli = new CliService({
      projectService: {
        resolve: vi.fn(async () => ({
          projectId: 7,
          projectKind: input.projectKind ?? "workspace",
          workspaceDir: "/w/one",
          displayName: null,
        })),
        updateDisplayName,
      },
      safety: {
        review: vi.fn(async () => input.verdict ?? { pass: true }),
      },
      publishGlobalEvent: publish,
    } as never);
    return { cli, updateDisplayName, publish };
  }

  it("persists an allowed name and publishes sidebar.changed", async () => {
    const { cli, updateDisplayName, publish } = makeService();
    await expect(
      cli.renameProject({ workspace_dir: "/w/one", name: "新名字" }),
    ).resolves.toEqual({
      project_id: "7",
      name: "新名字",
      workspace_dir: "/w/one",
    });
    expect(updateDisplayName).toHaveBeenCalledWith(
      { workspaceDir: "/w/one" },
      "新名字",
    );
    expect(publish).toHaveBeenCalledWith({
      type: "sidebar.changed",
      payload: { scope: "projects" },
    });
  });

  it("refuses a blocked name without writing", async () => {
    const { cli, updateDisplayName } = makeService({
      verdict: { pass: false, errorKind: "rejected" },
    });
    await expect(
      cli.renameProject({ workspace_dir: "/w/one", name: "坏名字" }),
    ).rejects.toMatchObject({ code: "CONTENT_BLOCKED" });
    expect(updateDisplayName).not.toHaveBeenCalled();
  });

  it("refuses an unavailable review without writing", async () => {
    const { cli, updateDisplayName } = makeService({
      verdict: { pass: false, errorKind: "local_error" },
    });
    await expect(
      cli.renameProject({ workspace_dir: "/w/one", name: "新名字" }),
    ).rejects.toMatchObject({ code: "CONTENT_REVIEW_UNAVAILABLE" });
    expect(updateDisplayName).not.toHaveBeenCalled();
  });

  it("refuses renaming the default bucket", async () => {
    const { cli, updateDisplayName } = makeService({ projectKind: "default" });
    await expect(
      cli.renameProject({ workspace_dir: "/w/one", name: "新名字" }),
    ).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    expect(updateDisplayName).not.toHaveBeenCalled();
  });
});

describe("CliService.setSidebarPinnedOrder", () => {
  function makeService() {
    const current = [
      { itemType: 1, id: "s1" },
      { itemType: 2, id: "agent-a" },
      {
        itemType: 3,
        id: "workspace:/w/one",
        desktopProject: { workspaceDir: "/w/one" },
      },
      { itemType: 1, id: "s2" },
    ];
    const byKey = new Map(
      current.map((item) => [`${item.itemType}:${item.id}`, item]),
    );
    const putOrder = vi.fn(async (refs: readonly { itemType: number; id: string }[]) => ({
      items: refs.map(
        (ref) => byKey.get(`${ref.itemType}:${ref.id}`) ?? { ...ref },
      ),
    }));
    const publish = vi.fn();
    const cli = new CliService({
      applications: {
        session: {
          pin: {
            getOrder: vi.fn(async () => ({ items: current })),
            putOrder,
          },
        },
      },
      publishGlobalEvent: publish,
    } as never);
    return { cli, putOrder, publish };
  }

  it("reorders chats and projects while preserving agent pin slots", async () => {
    const { cli, putOrder, publish } = makeService();
    const result = await cli.setSidebarPinnedOrder({
      items: [
        { item_type: "session", id: "s2" },
        { item_type: "project", id: "/w/one" },
        { item_type: "session", id: "s1" },
      ],
    });
    expect(putOrder).toHaveBeenCalledWith([
      { itemType: 1, id: "s2" },
      { itemType: 2, id: "agent-a" },
      { itemType: 3, id: "workspace:/w/one" },
      { itemType: 1, id: "s1" },
    ]);
    expect(result).toEqual({
      items: [
        { item_type: "session", id: "s2" },
        { item_type: "project", id: "/w/one", project_key: "workspace:/w/one" },
        { item_type: "session", id: "s1" },
      ],
    });
    expect(publish).toHaveBeenCalledWith({
      type: "sidebar.changed",
      payload: { scope: "pins" },
    });
  });

  it("canonicalizes a project workspace into its runtime pin key", async () => {
    const { cli, putOrder } = makeService();
    await cli.setSidebarPinnedOrder({
      items: [
        { item_type: "session", id: "s2" },
        { item_type: "project", id: "/w/two" },
        { item_type: "session", id: "s1" },
      ],
    });
    expect(putOrder).toHaveBeenCalledWith([
      { itemType: 1, id: "s2" },
      { itemType: 2, id: "agent-a" },
      { itemType: 3, id: "workspace:/w/two" },
      { itemType: 1, id: "s1" },
    ]);
  });

  it("accepts a full mixed roster containing agent pins without remapping slots", async () => {
    const { cli, putOrder } = makeService();
    const result = await cli.setSidebarPinnedOrder({
      items: [
        { item_type: "agent", id: "agent-a" },
        { item_type: "session", id: "s2" },
        { item_type: "project", id: "/w/one" },
        { item_type: "session", id: "s1" },
      ],
    });
    expect(putOrder).toHaveBeenCalledWith([
      { itemType: 2, id: "agent-a" },
      { itemType: 1, id: "s2" },
      { itemType: 3, id: "workspace:/w/one" },
      { itemType: 1, id: "s1" },
    ]);
    expect(result.items).toEqual([
      { item_type: "agent", id: "agent-a" },
      { item_type: "session", id: "s2" },
      {
        item_type: "project",
        id: "/w/one",
        project_key: "workspace:/w/one",
      },
      { item_type: "session", id: "s1" },
    ]);
  });
});

describe("CliService agent pins and sidebar state", () => {
  it("pins and unpins the runtime default project by its default key", async () => {
    const pinProject = vi.fn(async () => ({}));
    const commitPin = vi.fn(async () => ({}));
    const sectionOfTarget = vi.fn(() => undefined);
    const publish = vi.fn();
    const cli = new CliService({
      pinService: { pinProject },
      sidebarSections: { sectionOfTarget, commitPin },
      publishGlobalEvent: publish,
    } as never);
    await expect(
      cli.pinSidebarItem({ item_type: "project", id: "default", pinned: true }),
    ).resolves.toEqual({
      success: true,
      item_type: "project",
      id: "default",
      pinned: true,
    });
    expect(pinProject).toHaveBeenCalledWith({ projectKey: "default" }, true);
    expect(commitPin).toHaveBeenCalledWith({
      item_type: "project",
      id: "default",
      pinned: true,
      section_before: null,
    });
    expect(publish).toHaveBeenCalledWith({
      type: "sidebar.changed",
      payload: { scope: "pins" },
    });
    await cli.pinSidebarItem({
      item_type: "project",
      id: "default",
      pinned: false,
    });
    expect(pinProject).toHaveBeenLastCalledWith(
      { projectKey: "default" },
      false,
    );
  });

  it("pins and unpins an agent through the runtime pin service", async () => {
    const pinAgent = vi.fn(async () => ({}));
    const publish = vi.fn();
    const cli = new CliService({
      pinService: { pinAgent },
      publishGlobalEvent: publish,
    } as never);
    await expect(
      cli.pinSidebarItem({ item_type: "agent", id: "worker", pinned: true }),
    ).resolves.toEqual({
      success: true,
      item_type: "agent",
      id: "worker",
      pinned: true,
    });
    expect(pinAgent).toHaveBeenCalledWith("worker", true);
    expect(publish).toHaveBeenCalledWith({
      type: "sidebar.changed",
      payload: { scope: "pins" },
    });
    await cli.pinSidebarItem({ item_type: "agent", id: "worker", pinned: false });
    expect(pinAgent).toHaveBeenCalledWith("worker", false);
  });

  it("returns hydrated agent data in getSidebarState pins", async () => {
    const cli = new CliService({
      applications: {
        session: {
          pin: {
            getOrder: vi.fn(async () => ({
              items: [
                {
                  itemType: 2,
                  id: "agent:worker",
                  agent: {
                    name: "agent:worker",
                    displayName: "Worker",
                    rootSessionId: "root-1",
                    defaultWorkspaceDir: "/w/one",
                    agentRole: "worker",
                    avatar: "https://example.invalid/worker.png",
                  },
                },
              ],
            })),
          },
        },
      },
      sidebarSections: {
        read: () => ({
          sections: [],
          assignments: {},
          projectAssignments: {},
          collapsed: {},
          sessionOrder: {},
          pinnedFrom: { sessions: {}, projects: {} },
          blockOrder: [],
        }),
        isImported: () => false,
      },
    } as never);
    await expect(cli.getSidebarState()).resolves.toMatchObject({
      pins: [
        {
          item_type: "agent",
          id: "agent:worker",
          agent: {
            name: "agent:worker",
            displayName: "Worker",
            rootSessionId: "root-1",
            defaultWorkspaceDir: "/w/one",
            agentRole: "worker",
            avatar: "https://example.invalid/worker.png",
          },
        },
      ],
    });
  });
});
