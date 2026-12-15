import { describe, expect, it } from "vitest";

import { createWebuiExtensionOwner, webuiExtensionErrorText } from "../../src/client/features/extension/application/extension-owner.js";
import {
  answerWebuiComposerRequest,
  appendWebuiComposerDraft,
  type WebuiComposerPortState,
} from "../../src/client/features/extension/application/composer-port.js";
import type { WebuiExtensionRequest, WebuiExtensionResponse } from "../../src/shared/contracts/extension.js";

function view(label: string): WebuiExtensionResponse {
  return {
    band: {
      rows: [
        {
          pluginId: "sprint-board",
          title: "Sprint Board",
          tree: { type: "Text", props: {}, children: [label] },
          renderSeq: 1,
        },
      ],
    },
    panes: [],
    commands: [],
    diagnostics: [],
  };
}

describe("WebUI extension owner", () => {
  it("reads a band, presses a handle and publishes the updated view", async () => {
    const calls: WebuiExtensionRequest[] = [];
    const owner = createWebuiExtensionOwner({
      port: {
        extension: async (request) => {
          calls.push(request);
          return request.action === "press" ? view("Count 1") : view("Count 0");
        },
      },
    });
    const states: string[] = [];
    owner.subscribe(() => states.push(JSON.stringify(owner.getSnapshot().band)));
    await owner.read("session-1");
    expect(owner.getSnapshot()).toMatchObject({
      status: "ready",
      sessionId: "session-1",
      band: { rows: [{ pluginId: "sprint-board", title: "Sprint Board" }] },
    });
    await owner.press("session-1", "sprint-board", 3);
    expect(calls[1]).toEqual({
      action: "press",
      sessionId: "session-1",
      pluginId: "sprint-board",
      handle: 3,
    });
    expect(JSON.stringify(owner.getSnapshot().band)).toContain("Count 1");
    expect(states.length).toBeGreaterThanOrEqual(2);
    await owner.press("session-1", "sprint-board", 4, { gesture: "input", value: "Grace" });
    expect(calls[2]).toEqual({
      action: "press",
      sessionId: "session-1",
      pluginId: "sprint-board",
      handle: 4,
      gesture: "input",
      value: "Grace",
    });
  });

  it("clears on no session, reports capability unavailable, and maps error text", async () => {
    const owner = createWebuiExtensionOwner({ port: {} });
    await owner.read("session-1");
    expect(owner.getSnapshot()).toMatchObject({
      status: "error",
      error: { code: "capability_unavailable" },
    });
    expect(webuiExtensionErrorText({ code: "capability_unavailable", message: "x" })).toContain("扩展服务");
    expect(webuiExtensionErrorText({ code: "EXTENSION_HANDLE_UNKNOWN", message: "x" })).toContain("失效");
    await owner.read(undefined);
    expect(owner.getSnapshot()).toMatchObject({ status: "idle", band: null, panes: [] });
  });

  it("closes a pane and keeps state when a press fails", async () => {
    let failPress = false;
    const owner = createWebuiExtensionOwner({
      port: {
        extension: async (request) => {
          if (request.action === "press" && failPress) throw { code: "EXTENSION_HANDLER_FAILED", message: "boom" };
          return {
            band: null,
            panes: request.action === "closePane" ? [] : [
              {
                pluginId: "sprint-board",
                paneId: "board",
                title: "Board",
                tree: "hello",
                renderSeq: 1,
              },
            ],
            commands: [],
            diagnostics: [],
          };
        },
      },
    });
    await owner.read("session-1");
    expect(owner.getSnapshot().panes).toHaveLength(1);
    failPress = true;
    await owner.press("session-1", "sprint-board", 1);
    expect(owner.getSnapshot()).toMatchObject({
      status: "ready",
      error: { code: "EXTENSION_HANDLER_FAILED" },
    });
    expect(owner.getSnapshot().panes).toHaveLength(1);
    await owner.closePane("session-1", "sprint-board", "board");
    expect(owner.getSnapshot().panes).toEqual([]);
  });
});

describe("WebUI extension composer port", () => {
  function portState(overrides: Partial<WebuiComposerPortState> = {}) {
    const fills: Array<{ text: string; mode: string }> = [];
    const suggestions: string[] = [];
    const state: WebuiComposerPortState = {
      selectedSessionId: "session-1",
      draft: "",
      phase: "done",
      dialogOpen: false,
      dismissed: false,
      fillDraft: (text, mode) => fills.push({ text, mode }),
      showSuggestion: (text) => suggestions.push(text),
      ...overrides,
    };
    return { state, fills, suggestions };
  }

  it("reads, fills and appends only when the dialog and draft allow it", () => {
    const { state, fills } = portState({ draft: "existing" });
    expect(
      answerWebuiComposerRequest(
        { operation: "composer.read", sessionId: "session-1", target: { pluginId: "demo" } },
        state,
      ),
    ).toEqual({ ok: true, data: { draft: "existing" } });
    expect(
      answerWebuiComposerRequest(
        {
          operation: "composer.fill",
          sessionId: "session-1",
          target: { pluginId: "demo", text: "new", mode: "replace" },
        },
        state,
      ),
    ).toEqual({ ok: true, data: { written: false, reason: "draft" } });
    expect(
      answerWebuiComposerRequest(
        {
          operation: "composer.fill",
          sessionId: "session-1",
          target: { pluginId: "demo", text: "more", mode: "append" },
        },
        state,
      ),
    ).toEqual({ ok: true, data: { written: true } });
    expect(fills).toEqual([{ text: "more", mode: "append" }]);
    expect(appendWebuiComposerDraft("existing", "more")).toBe("existing\nmore");
    expect(appendWebuiComposerDraft("", "first")).toBe("first");

    const modal = portState({ draft: "", dialogOpen: true });
    expect(
      answerWebuiComposerRequest(
        {
          operation: "composer.fill",
          sessionId: "session-1",
          target: { pluginId: "demo", text: "new", mode: "replace" },
        },
        modal.state,
      ),
    ).toEqual({ ok: true, data: { written: false, reason: "modal" } });
    expect(modal.fills).toEqual([]);
  });

  it("refuses composer access from a different session", () => {
    const { state, fills, suggestions } = portState({ selectedSessionId: "session-1" });
    for (const operation of ["composer.read", "composer.fill", "composer.suggest"]) {
      expect(
        answerWebuiComposerRequest(
          {
            operation,
            sessionId: "session-2",
            target: { pluginId: "demo", text: "hi", mode: "replace" },
          },
          state,
        ),
      ).toMatchObject({ ok: false, code: "SESSION_NOT_ACTIVE" });
    }
    expect(fills).toEqual([]);
    expect(suggestions).toEqual([]);
  });

  it("answers suggestion queries with Desktop refusal reasons", () => {
    const base = {
      operation: "composer.suggest",
      sessionId: "session-1",
      target: { pluginId: "demo", text: "Try this" },
    };
    expect(
      answerWebuiComposerRequest(base, portState({ phase: "idle" }).state),
    ).toEqual({ ok: true, data: { shown: false, reason: "no-turn" } });
    expect(
      answerWebuiComposerRequest(base, portState({ phase: "streaming" }).state),
    ).toEqual({ ok: true, data: { shown: false, reason: "turn-running" } });
    expect(
      answerWebuiComposerRequest(base, portState({ phase: "done", draft: "typed" }).state),
    ).toEqual({ ok: true, data: { shown: false, reason: "draft-not-empty" } });
    expect(
      answerWebuiComposerRequest(base, portState({ dismissed: true }).state),
    ).toEqual({ ok: true, data: { shown: false, reason: "dismissed" } });
    const accepted = portState({ phase: "done" });
    expect(answerWebuiComposerRequest(base, accepted.state)).toEqual({
      ok: true,
      data: { shown: true },
    });
    expect(accepted.suggestions).toEqual(["Try this"]);
  });
});
