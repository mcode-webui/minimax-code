import { describe, expect, it, vi } from "vitest";

import { createWebuiUiRequestAdapter } from "../../src/runtime/ui-request-adapter.js";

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
    await expect(
      adapter.request({
        sessionId: "caller",
        operation: "app.update_check",
        target: {},
      }),
    ).resolves.toMatchObject({
      ok: true,
      data: {
        supported: false,
        available: false,
        current_version: "1.2.3",
      },
    });
  });

  it("publishes panel and navigation requests for the mounted browser shell", async () => {
    const publish = vi.fn();
    const adapter = createWebuiUiRequestAdapter({
      appVersion: () => "1.2.3",
      publishGlobalEvent: publish,
    });
    await expect(
      adapter.request({
        sessionId: "caller",
        operation: "panel.open_file",
        target: { path: "src/a.ts", line: 12, lineEnd: 14 },
      }),
    ).resolves.toMatchObject({ ok: true, data: { path: "src/a.ts", requested: true } });
    expect(publish).toHaveBeenCalledWith({
      type: "ui.request",
      payload: {
        operation: "panel.open_file",
        sessionId: "caller",
        target: { path: "src/a.ts", line: 12, lineEnd: 14 },
      },
    });
    publish.mockClear();
    await expect(
      adapter.request({
        sessionId: "caller",
        operation: "session.open",
        target: { sessionId: "target-chat" },
      }),
    ).resolves.toMatchObject({ ok: true, data: { session_id: "target-chat" } });
    expect(publish).toHaveBeenCalledWith({
      type: "ui.request",
      payload: {
        operation: "session.open",
        sessionId: "caller",
        target: { sessionId: "target-chat" },
      },
    });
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
});
