import { describe, expect, it, vi } from "vitest";

import {
  createWebuiUiRequestAdapter,
  createWebuiUiRequestBroker,
  defaultUiRequestTimeoutMs,
} from "../../src/runtime/ui-request-adapter.js";

describe("createWebuiUiRequestAdapter", () => {
  it("answers usage.get from the WebUI account client and update check as unsupported", async () => {
    const publish = vi.fn();
    const adapter = createWebuiUiRequestAdapter({
      appVersion: () => "1.2.3",
      getUsageQuota: async () => ({
        signedIn: true,
        hasTokenPlan: true,
        creditBalance: "12.5",
        quota: {
          fiveHour: { usedPercent: 10, totalPercent: 100, unlimited: false },
          weekly: { usedPercent: 20, totalPercent: 100, unlimited: false },
        },
      }),
      publishGlobalEvent: publish,
    });
    await expect(
      adapter.request({ sessionId: "caller", operation: "usage.get", target: {} }),
    ).resolves.toMatchObject({
      ok: true,
      data: {
        signed_in: true,
        has_token_plan: true,
        credit_balance: "12.5",
      },
    });
    const update = await adapter.request({
      sessionId: "caller",
      operation: "app.update_check",
      target: {},
    });
    expect(update).toMatchObject({
      ok: true,
      data: { supported: false, current_version: "1.2.3" },
    });
    if (update.ok) expect(update.data).not.toHaveProperty("available");
  });

  it("waits for the mounted shell to settle panel and navigation requests", async () => {
    const publish = vi.fn();
    let nextId = 0;
    const broker = createWebuiUiRequestBroker({
      publishGlobalEvent: publish,
      newRequestId: () => `ui_${++nextId}`,
    });
    const adapter = createWebuiUiRequestAdapter({
      appVersion: () => "1.2.3",
      publishGlobalEvent: publish,
      broker,
    });
    const panelRequest = adapter.request({
      sessionId: "caller",
      operation: "panel.open_file",
      target: { path: "src/a.ts", line: 12, lineEnd: 14 },
    });
    expect(publish).toHaveBeenCalledWith({
      type: "ui.request",
      payload: {
        requestId: "ui_1",
        operation: "panel.open_file",
        sessionId: "caller",
        target: { path: "src/a.ts", line: 12, lineEnd: 14 },
      },
    });
    expect(
      broker.reply("ui_1", {
        ok: false,
        code: "SESSION_NOT_ACTIVE",
        message: "That conversation is not the one on screen, so the panel was left untouched.",
      }),
    ).toBe("accepted");
    await expect(panelRequest).resolves.toMatchObject({
      ok: false,
      code: "SESSION_NOT_ACTIVE",
      message: "That conversation is not the one on screen, so the panel was left untouched.",
    });
    publish.mockClear();
    const openRequest = adapter.request({
      sessionId: "caller",
      operation: "session.open",
      target: { sessionId: "target-chat" },
    });
    expect(publish).toHaveBeenCalledWith({
      type: "ui.request",
      payload: {
        requestId: "ui_2",
        operation: "session.open",
        sessionId: "caller",
        target: { sessionId: "target-chat" },
      },
    });
    broker.reply("ui_2", { ok: true, data: { session_id: "target-chat" } });
    await expect(openRequest).resolves.toMatchObject({
      ok: true,
      data: { session_id: "target-chat" },
    });
    expect(broker.pendingCount()).toBe(0);
  });

  it("times out as UI_UNAVAILABLE when no shell answers", async () => {
    const adapter = createWebuiUiRequestAdapter({
      appVersion: () => "1.2.3",
      publishGlobalEvent: vi.fn(),
      broker: createWebuiUiRequestBroker({
        publishGlobalEvent: vi.fn(),
        timeoutMsFor: () => 5,
      }),
    });
    await expect(
      adapter.request({
        sessionId: "caller",
        operation: "panel.open_review",
        target: {},
      }),
    ).resolves.toMatchObject({ ok: false, code: "UI_UNAVAILABLE" });
  });

  it("rejects panel actions without a target and session.open without a session", async () => {
    const adapter = createWebuiUiRequestAdapter({
      appVersion: () => "1.2.3",
      publishGlobalEvent: vi.fn(),
    });
    await expect(
      adapter.request({
        sessionId: "caller",
        operation: "panel.open_file",
        target: { path: "   " },
      }),
    ).resolves.toMatchObject({ ok: false, code: "INVALID_ARGUMENT" });
    await expect(
      adapter.request({
        sessionId: "caller",
        operation: "session.open",
        target: { sessionId: "   " },
      }),
    ).resolves.toMatchObject({ ok: false, code: "INVALID_ARGUMENT" });
  });

  it("reports the two desktop-only sidebar controls as unavailable on WebUI", async () => {
    const adapter = createWebuiUiRequestAdapter({
      appVersion: () => "1.2.3",
      publishGlobalEvent: vi.fn(),
    });
    await expect(
      adapter.request({
        sessionId: "caller",
        operation: "session.mark_read",
        target: { sessionId: "s-1", read: true },
      }),
    ).resolves.toMatchObject({ ok: false, code: "UI_REQUEST_FAILED" });
    await expect(
      adapter.request({
        sessionId: "caller",
        operation: "sidebar.preferences.update",
        target: { agentName: "mavis", viewMode: "recents" },
      }),
    ).resolves.toMatchObject({ ok: false, code: "UI_REQUEST_FAILED" });
  });

  it("forwards composer queries to the mounted shell with the short timeout", async () => {
    expect(defaultUiRequestTimeoutMs("composer.read")).toBe(2_000);
    expect(defaultUiRequestTimeoutMs("composer.fill")).toBe(2_000);
    expect(defaultUiRequestTimeoutMs("composer.suggest")).toBe(2_000);
    const publish = vi.fn();
    let nextId = 0;
    const broker = createWebuiUiRequestBroker({
      publishGlobalEvent: publish,
      newRequestId: () => `ui_${++nextId}`,
    });
    const adapter = createWebuiUiRequestAdapter({
      appVersion: () => "1.2.3",
      publishGlobalEvent: publish,
      broker,
    });
    const fill = adapter.request({
      sessionId: "session-1",
      operation: "composer.fill",
      target: { pluginId: "demo", text: "hello", mode: "replace" },
    });
    expect(publish).toHaveBeenCalledWith({
      type: "ui.request",
      payload: {
        requestId: "ui_1",
        operation: "composer.fill",
        sessionId: "session-1",
        target: { pluginId: "demo", text: "hello", mode: "replace" },
      },
    });
    broker.reply("ui_1", { ok: true, data: { written: true } });
    await expect(fill).resolves.toEqual({ ok: true, data: { written: true } });
    await expect(
      adapter.request({
        sessionId: "session-1",
        operation: "composer.fill",
        target: { pluginId: "demo", text: "hello", mode: "invalid" },
      } as never),
    ).resolves.toMatchObject({ ok: false, code: "INVALID_ARGUMENT" });
  });
});
