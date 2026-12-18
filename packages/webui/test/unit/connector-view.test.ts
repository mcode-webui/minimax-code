// Connector answers -> page rows. The unknown state is the case that matters:
// an answer that omitted the status must never render as connected.

import { describe, expect, it } from "vitest";
import {
  PLUGIN_APP_CONTROL_LABELS,
  PLUGIN_APP_PERMISSIONS_COPY,
  PLUGIN_APP_STATUS_LABELS,
  pluginAppWriteResultCopy,
} from "@mavis/shared/questionnaire";

import {
  connectorAppStatusOverlay,
  connectorConnectionTimes,
  connectorWaitingCopy,
  connectorWriteStatusOverlay,
  projectConnectorAppDetail,
  projectConnectorAppList,
  projectConnectorConnectOutcome,
  projectConnectorStatus,
  projectConnectorTools,
  readConnectorAppStatus,
  readConnectorSourceStatusView,
  readConnectorStatus,
  readConnectorStatusView,
  readConnectorToolsSection,
  readConnectorWaitingStatus,
} from "../../src/client/features/connectors/projection/connector-view.public.js";

describe("connector status labels", () => {
  it("names the states Desktop's App tab knows", () => {
    expect(readConnectorStatus("connected").label).toBe("已连接");
    // Desktop's App row reads 未连接 for both reconnecting and failed states
    // (plugin_marketplace.app.connection_error).
    expect(readConnectorStatus("needs_reconnect").label).toBe("未连接");
    expect(readConnectorStatus("error").label).toBe("未连接");
    expect(readConnectorStatus("disconnected").label).toBe("待连接");
  });

  it("shares Desktop's App row control and write-result copy", () => {
    expect(PLUGIN_APP_CONTROL_LABELS).toEqual({
      connect: "待连接",
      reconnect: "重新连接",
      disconnect: "断开连接",
      connecting: "连接中",
      disconnecting: "断开中",
    });
    expect(PLUGIN_APP_STATUS_LABELS.needs_reconnect).toBe("未连接");
    expect(PLUGIN_APP_STATUS_LABELS.error).toBe("未连接");
    expect(pluginAppWriteResultCopy("connect_success", "GitHub")).toBe("GitHub 连接成功");
    expect(pluginAppWriteResultCopy("connect_failed", "GitHub")).toBe("GitHub 连接失败");
    expect(pluginAppWriteResultCopy("disconnect_success", "GitHub")).toBe("GitHub 已断开连接");
    expect(pluginAppWriteResultCopy("disconnect_failed", "GitHub")).toBe("GitHub 断开失败");
    expect(pluginAppWriteResultCopy("github_revocation_incomplete", "GitHub")).toBe(
      "已在 MiniMax 断开 GitHub 连接，但 GitHub 侧撤销未完成。如需撤销访问，请前往 GitHub 设置操作。",
    );
  });

  it("renders an absent or unrecognized status as 未知 without erasing its name", () => {
    expect(readConnectorStatus(undefined)).toMatchObject({
      key: "unknown",
      label: "状态未知",
    });
    expect(readConnectorStatus("paused_by_admin")).toMatchObject({
      key: "paused_by_admin",
      label: "状态未知",
    });
    expect(readConnectorStatus("paused_by_admin").detail).toContain("paused_by_admin");
  });

  it("prefers the row's own status over its connection's", () => {
    expect(
      readConnectorAppStatus({
        provider: "github",
        status: "needs_reconnect",
        connection: { status: "connected" },
      }).key,
    ).toBe("needs_reconnect");
    expect(
      readConnectorAppStatus({ provider: "github", connection: { status: "connected" } }).key,
    ).toBe("connected");
  });

  it("recognizes GitHub App installation states as waiting steps with Desktop copy", () => {
    expect(readConnectorStatus("github_app_installation_required")).toMatchObject({
      key: "github_app_installation_required",
      label: "需安装 GitHub App",
    });
    expect(readConnectorStatus("github_app_installation_pending").label).toBe(
      "等待 GitHub App 安装",
    );
    expect(readConnectorWaitingStatus("connecting", "github_app_installation_required")).toBe(
      "github_app_installation_required",
    );
    expect(readConnectorWaitingStatus("github_app_installation_pending")).toBe(
      "github_app_installation_pending",
    );
    // A waiting reason wins over a generic error/disconnected status.
    expect(readConnectorStatusView("error", "github_app_installation_required").key).toBe(
      "github_app_installation_required",
    );
    expect(
      readConnectorAppStatus({
        provider: "github",
        status: "disconnected",
        connection: { status: "disconnected", statusReason: "github_app_installation_required" },
      }).key,
    ).toBe("github_app_installation_required");
    expect(connectorWaitingCopy("github_app_installation_required")).toBe(
      "请为需要访问的仓库安装 GitHub App，安装完成后返回 MiniMax 即可自动完成连接。",
    );
  });
});

describe("the App detail tools area", () => {
  it("shows Desktop's connect-to-view-permissions copy for 1406010011", () => {
    // Desktop module 64476 checks the cloud's numeric errorCode; the local
    // runtime transport answers the same refusal as CLIENT_VERSION_REJECTED.
    expect(PLUGIN_APP_PERMISSIONS_COPY.connect_to_view_permissions).toBe(
      "连接后查看权限操作项",
    );
    expect(readConnectorToolsSection("error", "1406010011")).toEqual({
      kind: "requires-connect",
      message: "连接后查看权限操作项",
    });
    expect(readConnectorToolsSection("error", "CLIENT_VERSION_REJECTED")).toEqual({
      kind: "requires-connect",
      message: "连接后查看权限操作项",
    });
  });

  it("keeps every other tool read state on its existing branch", () => {
    expect(readConnectorToolsSection("loading", undefined)).toEqual({ kind: "loading" });
    expect(readConnectorToolsSection("error", "connector_apps_failed")).toEqual({
      kind: "error",
    });
    expect(readConnectorToolsSection("error", undefined)).toEqual({ kind: "error" });
    expect(readConnectorToolsSection("ready", "1406010011")).toEqual({ kind: "ready" });
  });
});

describe("connection times", () => {
  it("shows only supplied valid times and marks an expired grant", () => {
    expect(connectorConnectionTimes(undefined)).toEqual([]);
    const rows = connectorConnectionTimes({ connectedAtMs: 1_000, lastUsedAtMs: 2_000, expiresAtMs: 3_000 }, 4_000);
    expect(rows.map((row) => row.label)).toEqual(["连接时间", "最后使用", "过期时间"]);
    expect(rows[2]?.expired).toBe(true);
    expect(connectorConnectionTimes({ expiresAtMs: 5_000 }, 4_000)[0]?.expired).toBeUndefined();
  });

  it("treats epoch zero and non-positive timestamps as absent instead of 1970", () => {
    expect(
      connectorConnectionTimes(
        { connectedAtMs: 0, lastUsedAtMs: 0, expiresAtMs: 0 },
        4_000,
      ),
    ).toEqual([]);
    expect(connectorConnectionTimes({ connectedAtMs: -1, lastUsedAtMs: 1_000 }, 4_000)).toHaveLength(1);
  });
});

describe("connector answer projection", () => {
  it("drops a row with no provider instead of rendering an unnamed app", () => {
    expect(projectConnectorAppList({ apps: [{ provider: "github" }, { displayName: "x" }] })).toEqual([
      { provider: "github" },
    ]);
  });

  it("answers an empty list when the payload carries no apps", () => {
    expect(projectConnectorAppList({})).toEqual([]);
    expect(projectConnectorAppList(null)).toEqual([]);
  });

  it("keeps credential fields as a count and permissions as names", () => {
    const [row] = projectConnectorAppList({
      apps: [
        {
          provider: "gitlab",
          credentialFields: [{ name: "api_url" }, { name: "token" }],
          permissions: ["repo:read", 7, "repo:write"],
        },
      ],
    });
    expect(row).toMatchObject({
      credentialFieldCount: 2,
      permissions: ["repo:read", "repo:write"],
    });
  });

  it("accepts a bare detail record as well as one nested under app", () => {
    expect(projectConnectorAppDetail({ provider: "notion" })?.provider).toBe("notion");
    expect(projectConnectorAppDetail({ app: { provider: "notion" } })?.provider).toBe("notion");
    expect(projectConnectorAppDetail({})).toBeUndefined();
  });

  it("reads the status answer, keeping an unstated status as unknown", () => {
    expect(projectConnectorStatus({ status: "connected", connection: { status: "connected" } }))
      .toEqual({ status: "connected", connection: { status: "connected" } });
    expect(projectConnectorStatus({}).status).toBe("unknown");
  });

  it("keeps the status reason so a waiting step is visible to polling", () => {
    expect(
      projectConnectorStatus({
        status: "error",
        status_reason: "github_app_installation_required",
      }),
    ).toMatchObject({ status: "error", statusReason: "github_app_installation_required" });
    expect(
      projectConnectorStatus({
        connection: { status: "disconnected", statusReason: "github_app_installation_pending" },
      }),
    ).toMatchObject({ status: "disconnected", statusReason: "github_app_installation_pending" });
  });

  it("projects connect outcome reasons and overlays the owner's row", () => {
    const outcome = projectConnectorConnectOutcome({
      kind: "oauth",
      status: "error",
      errorReason: "github_app_installation_required",
    });
    expect(outcome).toMatchObject({
      status: "error",
      errorReason: "github_app_installation_required",
    });
    expect(readConnectorStatusView(outcome?.status, outcome?.errorReason).key).toBe(
      "github_app_installation_required",
    );
    expect(
      connectorAppStatusOverlay("github", {
        write: {
          provider: "github",
          state: "succeeded",
          operation: "disconnect",
        },
      }),
    ).toEqual({ status: "disconnected" });
    expect(
      connectorAppStatusOverlay("gitlab", {
        listing: { apps: [{ provider: "gitlab", status: "connected" }] },
      }),
    ).toEqual({ status: "connected" });
    expect(
      connectorWriteStatusOverlay("github", {
        provider: "github",
        state: "succeeded",
        operation: "disconnect",
      }),
    ).toEqual({ status: "disconnected" });
    expect(
      connectorWriteStatusOverlay("github", {
        provider: "github",
        state: "succeeded",
        operation: "connect",
      }),
    ).toEqual({ status: "connected" });
    expect(
      connectorWriteStatusOverlay("gitlab", {
        provider: "github",
        state: "succeeded",
        operation: "disconnect",
      }),
    ).toBeUndefined();
    // The settled disconnect outranks a detail snapshot that still says connected.
    expect(
      readConnectorSourceStatusView("github", {
        write: { provider: "github", state: "succeeded", operation: "disconnect" },
        detail: { provider: "github", app: { provider: "github", status: "connected" } },
      })?.key,
    ).toBe("disconnected");
  });

  it("reads tools and drops an unnamed one", () => {
    expect(
      projectConnectorTools({
        tools: [{ name: "search", description: "Find" }, { description: "no name" }],
      }),
    ).toEqual([{ name: "search", description: "Find" }]);
    expect(projectConnectorTools({})).toEqual([]);
  });
});
