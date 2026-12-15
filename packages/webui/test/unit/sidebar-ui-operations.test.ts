import assert from "node:assert/strict";
import { describe, it } from "vitest";

import {
  getSidebarStateOperation,
  pinSidebarItemOperation,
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
    const entry = createOpenExternalHandlerEntries({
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
      { workspaceDir: "/nonexistent/workspace", path: "a.txt" },
    );
    assert.equal((result as { body: { ok: boolean } }).body.ok, false);
    assert.equal(opened.length, 0);
    assert.equal(audit.length, 1);
    assert.equal(openExternalOperation.validate({ workspaceDir: "", path: "a" }).ok, false);
    assert.equal(openExternalOperation.validate({ workspaceDir: "/w", path: "a" }).ok, true);
  });
});
