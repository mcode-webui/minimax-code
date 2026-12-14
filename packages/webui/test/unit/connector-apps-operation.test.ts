// The connectorApps wire contract.
//
// The validator is the boundary that keeps a browser from naming a cloud URL or
// sending a malformed write: `return_url` is not an accepted field at all (the
// runtime builds it), plugin-origin connects must name their plugin, request ids
// are bounded, and credential submissions must carry shaped entries.

import { describe, expect, it } from "vitest";

import { connectorAppsOperation } from "../../src/server/operation/connector-apps.js";

function validate(body: unknown) {
  return connectorAppsOperation.validate(body);
}

const ok = (value: boolean): void => {
  expect(value).toBe(true);
};

describe("connectorApps read actions", () => {
  it("accepts the four reads and requires a provider for the per-provider ones", () => {
    ok(validate({ action: "listConnected" }).ok);
    ok(validate({ action: "listConnected", input: { keyword: "git" } }).ok);
    ok(validate({ action: "getDetail", input: { provider: "github" } }).ok);
    ok(validate({ action: "getStatus", input: { provider: "github" } }).ok);
    ok(validate({ action: "listTools", input: { provider: "github", includeDisabled: true } }).ok);
    expect(validate({ action: "getDetail" }).ok).toBe(false);
    expect(validate({ action: "getStatus", input: { provider: "  " } }).ok).toBe(false);
    expect(validate({ action: "listTools", input: { provider: "github", includeDisabled: "yes" } }).ok).toBe(
      false,
    );
  });
});

describe("connectorApps write actions", () => {
  const connect = {
    action: "connect",
    input: {
      provider: "github",
      origin: "management",
      appDisplayName: "GitHub",
      clientRequestId: "req-1",
    },
  };

  it("accepts a management connect and a plugin connect with its plugin identity", () => {
    ok(validate(connect).ok);
    ok(
      validate({
        action: "connect",
        input: {
          provider: "github",
          origin: "plugin",
          appDisplayName: "GitHub",
          pluginName: "github",
          pluginDisplayName: "GitHub 插件",
          clientRequestId: "req-2",
        },
      }).ok,
    );
  });

  it("rejects a plugin-origin connect without a plugin, a bad origin and a bad request id", () => {
    expect(
      validate({
        action: "connect",
        input: {
          provider: "github",
          origin: "plugin",
          appDisplayName: "GitHub",
          clientRequestId: "req-1",
        },
      }).ok,
    ).toBe(false);
    expect(
      validate({ action: "connect", input: { ...connect.input, origin: "desktop" } }).ok,
    ).toBe(false);
    expect(
      validate({ action: "connect", input: { ...connect.input, clientRequestId: "bad id" } }).ok,
    ).toBe(false);
  });

  it("does not accept a client-supplied return_url or any extra field", () => {
    expect(
      validate({
        action: "connect",
        input: { ...connect.input, return_url: "https://evil.example/oauth" },
      }).ok,
    ).toBe(false);
  });

  it("validates credential submissions and refuses an empty list", () => {
    ok(
      validate({
        action: "connectWithCredentials",
        input: {
          provider: "gitlab",
          clientRequestId: "req-3",
          credentials: [{ name: "GITLAB_API_URL", value: "https://gitlab.example.com" }],
        },
      }).ok,
    );
    expect(
      validate({
        action: "connectWithCredentials",
        input: { provider: "gitlab", clientRequestId: "req-3", credentials: [] },
      }).ok,
    ).toBe(false);
    expect(
      validate({
        action: "connectWithCredentials",
        input: {
          provider: "gitlab",
          clientRequestId: "req-3",
          credentials: [{ name: "TOKEN" }],
        },
      }).ok,
    ).toBe(false);
    expect(
      validate({
        action: "connectWithCredentials",
        input: {
          provider: "gitlab",
          clientRequestId: "req-3",
          credentials: [{ name: "", value: "x" }],
        },
      }).ok,
    ).toBe(false);
  });

  it("accepts disconnect with a provider and refuses unknown actions", () => {
    ok(validate({ action: "disconnect", input: { provider: "github" } }).ok);
    expect(validate({ action: "disconnect" }).ok).toBe(false);
    expect(validate({ action: "oauthCallback", input: {} }).ok).toBe(false);
    expect(validate(null).ok).toBe(false);
    expect(validate({ action: "connect", input: { ...connect.input, provider: 3 } }).ok).toBe(
      false,
    );
  });
});
