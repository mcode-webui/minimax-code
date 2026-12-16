// Connector answers -> page rows. The unknown state is the case that matters:
// an answer that omitted the status must never render as connected.

import { describe, expect, it } from "vitest";

import {
  connectorConnectionTimes,
  projectConnectorAppDetail,
  projectConnectorAppList,
  projectConnectorStatus,
  projectConnectorTools,
  readConnectorAppStatus,
  readConnectorStatus,
} from "../../src/client/features/connectors/projection/connector-view.js";

describe("connector status labels", () => {
  it("names the states Desktop's App tab knows", () => {
    expect(readConnectorStatus("connected").label).toBe("已连接");
    expect(readConnectorStatus("needs_reconnect").label).toBe("需要重新连接");
    expect(readConnectorStatus("error").label).toBe("连接异常");
    expect(readConnectorStatus("disconnected").label).toBe("待连接");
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
});

describe("connection times", () => {
  it("shows only supplied valid times and marks an expired grant", () => {
    expect(connectorConnectionTimes(undefined)).toEqual([]);
    const rows = connectorConnectionTimes({ connectedAtMs: 1_000, lastUsedAtMs: 2_000, expiresAtMs: 3_000 }, 4_000);
    expect(rows.map((row) => row.label)).toEqual(["连接时间", "最后使用", "过期时间"]);
    expect(rows[2]?.expired).toBe(true);
    expect(connectorConnectionTimes({ expiresAtMs: 5_000 }, 4_000)[0]?.expired).toBeUndefined();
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

  it("reads tools and drops an unnamed one", () => {
    expect(
      projectConnectorTools({
        tools: [{ name: "search", description: "Find" }, { description: "no name" }],
      }),
    ).toEqual([{ name: "search", description: "Find" }]);
    expect(projectConnectorTools({})).toEqual([]);
  });
});
