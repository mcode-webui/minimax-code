/**
 * The new Launchpad operations vertical: ideas, maintenance and suggestion
 * admission. The runtime host is scripted; what this proves is validation,
 * capability absence, exact forwarding and DTO conversion (including refusal
 * codes), not a real model request or a browser click.
 */
import { describe, expect, it, vi } from "vitest";

import { createHarnessPortFromHost } from "../../src/runtime/harness/adapter.js";
import { MINIAPP_CAPABILITY_ABSENT } from "../../src/runtime/port.js";
import type { WebuiOperationPort } from "../../src/server/operation/bind-handlers.js";
import { createMiniAppLaunchpadHandlerEntries } from "../../src/server/operation/handlers/miniapp-launchpad.js";
import {
  cancelMiniAppSuggestionOperation,
  dismissMiniAppSuggestionOperation,
  maintainMiniAppCreationOperation,
  reviewMiniAppSuggestionOperation,
  suggestMiniAppCreationIdeasOperation,
} from "../../src/server/operation/miniapp-launchpad.js";
import { WebuiErrorCode } from "../../src/shared/envelope.js";

const IDEA = {
  title: "每周备餐",
  subtitle: "根据近期菜单记录生成",
  requirements: "保留每周菜单和已确认的忌口",
  sourceSessionId: "session-1",
  sourceTitle: "每周备餐讨论",
};

const CREATION = {
  id: "creation-1",
  pluginId: "saved-filters",
  requirements: "记住筛选条件并恢复",
  status: "ready" as const,
  createdAt: 1_000,
  sessionId: "session-2",
};

function launchpadPort(overrides: Partial<Record<string, unknown>> = {}): {
  port: WebuiOperationPort;
  calls: string[];
} {
  const calls: string[] = [];
  const port = {
    async listMiniAppLaunchpad() {
      calls.push("list");
      return { creations: [] };
    },
    async getMiniAppCreation() {
      calls.push("get");
      return CREATION;
    },
    async startMiniAppCreation(input: unknown) {
      calls.push("start");
      return { ...CREATION, ...(input as object) };
    },
    async stopMiniAppCreation() {
      calls.push("stop");
      return { success: true };
    },
    async removeMiniAppCreation() {
      calls.push("remove");
      return { success: true };
    },
    async suggestMiniAppCreationIdeas(input: { language: string }) {
      calls.push(`ideas:${input.language}`);
      return { ideas: [IDEA] };
    },
    async maintainMiniAppCreation(input: { pluginId: string; recover: boolean }) {
      calls.push(`maintain:${input.pluginId}:${input.recover}`);
      return CREATION;
    },
    async reviewMiniAppSuggestion(input: { requestId: string }) {
      calls.push(`review:${input.requestId}`);
      return { admitted: true };
    },
    async dismissMiniAppSuggestion(requestId: string) {
      calls.push(`dismiss:${requestId}`);
      return { success: true };
    },
    async cancelMiniAppSuggestion(requestId: string) {
      calls.push(`cancel:${requestId}`);
      return { success: true };
    },
    ...overrides,
  } as unknown as WebuiOperationPort;
  return { port, calls };
}

async function execute(
  port: WebuiOperationPort,
  name: string,
  body: unknown,
): Promise<unknown> {
  const entry = createMiniAppLaunchpadHandlerEntries(port).get(name);
  if (!entry) throw new Error(`missing operation: ${name}`);
  const validation = entry.operation.validate(body);
  if (!validation.ok) return validation;
  return entry.handle({} as never, validation.body as never);
}

describe("Launchpad ideas and maintenance operations", () => {
  it("validates language and forwards ideas without inventing any", async () => {
    const { port, calls } = launchpadPort();
    expect(
      suggestMiniAppCreationIdeasOperation.validate({ language: "fr" }),
    ).toMatchObject({ ok: false, code: WebuiErrorCode.invalidBody });
    expect(
      suggestMiniAppCreationIdeasOperation.validate({ language: "zh", extra: true }),
    ).toMatchObject({ ok: false });
    expect(
      await execute(port, suggestMiniAppCreationIdeasOperation.name, {
        language: "zh",
      }),
    ).toEqual({ body: { ideas: [IDEA] } });
    expect(calls).toEqual(["ideas:zh"]);
    expect(
      await execute(port, suggestMiniAppCreationIdeasOperation.name, {
        language: "de",
      }),
    ).toMatchObject({ ok: false });
    expect(calls).toEqual(["ideas:zh"]);
  });

  it("validates maintenance input and forwards pluginId and recover", async () => {
    const { port, calls } = launchpadPort();
    for (const invalid of [
      undefined,
      { pluginId: "Bad Plugin", recover: false },
      { pluginId: "saved-filters", recover: "no" },
      { pluginId: "saved-filters", recover: false, extra: true },
    ]) {
      expect(
        maintainMiniAppCreationOperation.validate(invalid),
      ).toMatchObject({ ok: false });
    }
    expect(
      await execute(port, maintainMiniAppCreationOperation.name, {
        pluginId: "saved-filters",
        recover: true,
      }),
    ).toEqual({ body: CREATION });
    expect(calls).toEqual(["maintain:saved-filters:true"]);
  });

  it("refuses suggestion operations when the host lacks those members", async () => {
    const { port } = launchpadPort();
    const coreOnly = {
      listMiniAppLaunchpad: port.listMiniAppLaunchpad,
      getMiniAppCreation: port.getMiniAppCreation,
      startMiniAppCreation: port.startMiniAppCreation,
      stopMiniAppCreation: port.stopMiniAppCreation,
      removeMiniAppCreation: port.removeMiniAppCreation,
    } as WebuiOperationPort;
    const failure = await execute(
      coreOnly,
      suggestMiniAppCreationIdeasOperation.name,
      { language: "zh" },
    ).catch((error: unknown) => error);
    expect((failure as { readonly code?: unknown }).code).toBe(
      WebuiErrorCode.capabilityUnavailable,
    );
    expect((failure as Error).message).toBe(MINIAPP_CAPABILITY_ABSENT);
    expect(
      await execute(coreOnly, "listMiniAppLaunchpad", undefined),
    ).toEqual({ body: { creations: [] } });
  });
});

describe("Launchpad suggestion admission operations", () => {
  it("validates review ids and prepareOnly, then forwards the request", async () => {
    const { port, calls } = launchpadPort();
    for (const invalid of [
      undefined,
      { requestId: "request-1", sessionId: "session-1" },
      {
        requestId: "bad id",
        sessionId: "session-1",
        sourceMessageId: "message-1",
      },
      {
        requestId: "request-1",
        sessionId: "session-1",
        sourceMessageId: "message-1",
        prepareOnly: "yes",
      },
      {
        requestId: "request-1",
        sessionId: "session-1",
        sourceMessageId: "message-1",
        extra: true,
      },
    ]) {
      expect(reviewMiniAppSuggestionOperation.validate(invalid)).toMatchObject({
        ok: false,
      });
    }
    expect(
      await execute(port, reviewMiniAppSuggestionOperation.name, {
        requestId: "request-1",
        sessionId: "session-1",
        sourceMessageId: "message-1",
        prepareOnly: true,
      }),
    ).toEqual({ body: { admitted: true } });
    expect(calls).toEqual(["review:request-1"]);
    expect(calls).toHaveLength(1);
  });

  it("validates and forwards dismiss and cancel request ids", async () => {
    const { port, calls } = launchpadPort();
    expect(dismissMiniAppSuggestionOperation.validate({})).toMatchObject({
      ok: false,
    });
    expect(
      cancelMiniAppSuggestionOperation.validate({
        requestId: "request-1",
        extra: true,
      }),
    ).toMatchObject({ ok: false });
    expect(
      await execute(port, dismissMiniAppSuggestionOperation.name, {
        requestId: "request-1",
      }),
    ).toEqual({ body: { success: true } });
    expect(
      await execute(port, cancelMiniAppSuggestionOperation.name, {
        requestId: "request-1",
      }),
    ).toEqual({ body: { success: true } });
    expect(calls).toEqual(["dismiss:request-1", "cancel:request-1"]);
  });
});

describe("the Launchpad harness adapter for ideas and suggestions", () => {
  function hostWith(cliService: Record<string, unknown>) {
    return createHarnessPortFromHost({
      apiHost: { close: async () => {} },
      cliService: cliService as never,
    });
  }

  it("converts ideas and maintenance results to the wire DTO", async () => {
    const calls: string[] = [];
    const port = hostWith({
      listMiniAppLaunchpad: async () => ({ ok: true, state: { creations: [] } }),
      getMiniAppCreation: async () => ({ ok: true, creation: CREATION }),
      startMiniAppCreation: async () => ({ ok: true, creation: CREATION }),
      stopMiniAppCreation: async () => ({ ok: true, success: true }),
      removeMiniAppCreation: async () => ({ ok: true, success: true }),
      suggestMiniAppCreationIdeas: async (language: string) => {
        calls.push(`ideas:${language}`);
        return {
          ok: true,
          ideas: [{ ...IDEA, unexpected: "drop me" }],
        };
      },
      maintainMiniAppCreation: async (input: { pluginId: string }) => {
        calls.push(`maintain:${input.pluginId}`);
        return { ok: true, creation: { ...CREATION, workspaceDir: "/private" } };
      },
    });
    expect(
      await port.suggestMiniAppCreationIdeas!({ language: "zh" }),
    ).toEqual({ ideas: [IDEA] });
    expect(
      await port.maintainMiniAppCreation!({
        pluginId: "saved-filters",
        recover: false,
      }),
    ).toEqual({ ...CREATION, workspaceDir: "/private" });
    expect(calls).toEqual(["ideas:zh", "maintain:saved-filters"]);
  });

  it("keeps refusal codes and turns review verdicts into admitted booleans", async () => {
    const port = hostWith({
      listMiniAppLaunchpad: async () => ({ ok: true, state: { creations: [] } }),
      getMiniAppCreation: async () => ({ ok: true, creation: CREATION }),
      startMiniAppCreation: async () => ({ ok: true, creation: CREATION }),
      stopMiniAppCreation: async () => ({ ok: true, success: true }),
      removeMiniAppCreation: async () => ({ ok: true, success: true }),
      suggestMiniAppCreationIdeas: async () => ({
        ok: false,
        code: "unavailable",
      }),
      maintainMiniAppCreation: async () => ({
        ok: false,
        code: "maintenance_archived",
      }),
      reviewMiniAppSuggestion: vi
        .fn()
        .mockResolvedValueOnce({ ok: true, admitted: true })
        .mockResolvedValueOnce({ ok: false, code: "review_needs_turn" }),
      dismissMiniAppSuggestion: async () => ({
        ok: true,
        suggestion: { requestId: "request-1", admitted: false },
      }),
      cancelMiniAppSuggestion: async () => ({
        ok: true,
        suggestion: { requestId: "request-1", admitted: false },
      }),
    });
    expect(
      await port.reviewMiniAppSuggestion!({
        requestId: "request-1",
        sessionId: "session-1",
        sourceMessageId: "message-1",
      }),
    ).toEqual({ admitted: true });
    expect(
      await port.dismissMiniAppSuggestion!("request-1"),
    ).toEqual({ success: true });
    expect(
      await port.cancelMiniAppSuggestion!("request-1"),
    ).toEqual({ success: true });
    const needsTurn = await port
      .reviewMiniAppSuggestion!({
        requestId: "request-1",
        sessionId: "session-1",
        sourceMessageId: "message-1",
      })
      .catch((error: unknown) => error);
    expect((needsTurn as { readonly code?: unknown }).code).toBe(
      "review_needs_turn",
    );
    const archived = await port
      .maintainMiniAppCreation!({ pluginId: "saved-filters", recover: false })
      .catch((error: unknown) => error);
    expect((archived as { readonly code?: unknown }).code).toBe(
      "maintenance_archived",
    );
    const unavailable = await port
      .suggestMiniAppCreationIdeas!({ language: "zh" })
      .catch((error: unknown) => error);
    expect((unavailable as { readonly code?: unknown }).code).toBe("unavailable");
  });

  it("refuses only the missing new member when an older host lacks it", async () => {
    const port = hostWith({
      listMiniAppLaunchpad: async () => ({ ok: true, state: { creations: [] } }),
      getMiniAppCreation: async () => ({ ok: true, creation: CREATION }),
      startMiniAppCreation: async () => ({ ok: true, creation: CREATION }),
      stopMiniAppCreation: async () => ({ ok: true, success: true }),
      removeMiniAppCreation: async () => ({ ok: true, success: true }),
    });
    expect(await port.listMiniAppLaunchpad!()).toEqual({ creations: [] });
    const failure = await port
      .suggestMiniAppCreationIdeas!({ language: "zh" })
      .catch((error: unknown) => error);
    expect((failure as { readonly code?: unknown }).code).toBe(
      WebuiErrorCode.capabilityUnavailable,
    );
    expect((failure as Error).message).toBe(MINIAPP_CAPABILITY_ABSENT);
  });

  it("keeps the busy refusal for a cross-runtime stop or remove", async () => {
    const port = hostWith({
      listMiniAppLaunchpad: async () => ({ ok: true, state: { creations: [] } }),
      getMiniAppCreation: async () => ({ ok: true, creation: CREATION }),
      startMiniAppCreation: async () => ({ ok: true, creation: CREATION }),
      stopMiniAppCreation: async () => ({ ok: false, code: "busy" }),
      removeMiniAppCreation: async () => ({ ok: false, code: "busy" }),
    });
    const stopped = await port
      .stopMiniAppCreation!("creation-1")
      .catch((error: unknown) => error);
    expect((stopped as { readonly code?: unknown }).code).toBe("busy");
    const removed = await port
      .removeMiniAppCreation!("creation-1")
      .catch((error: unknown) => error);
    expect((removed as { readonly code?: unknown }).code).toBe("busy");
  });
});
