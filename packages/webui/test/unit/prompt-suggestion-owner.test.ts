import { describe, expect, it, vi } from "vitest";
import {
  createWebuiPromptSuggestionOwner,
  type WebuiPromptSuggestionPort,
} from "../../src/client/features/composer/application/prompt-suggestion.js";
import type { WebuiRuntimeEvent } from "../../src/shared/contracts/stream.js";

const event = (
  type: string,
  payload: Record<string, unknown>,
  timestamp = 1_000,
): WebuiRuntimeEvent => ({ type, payload, timestamp, source: "test" });

const started = (sessionId = "s1", turnId = "t1") =>
  event("session.start", { sessionId, turnId });
const generated = (
  sessionId = "s1",
  turnId = "t1",
  suggestion = "继续完善测试",
) =>
  event("turn.prompt_suggestion.generated", {
    sessionId,
    turnId,
    suggestion,
    promptVersion: "task-next-action-v2",
    elapsedMs: 12,
    usage: { inputTokens: 10, outputTokens: 4 },
  });

function createOwner(port: WebuiPromptSuggestionPort = {}) {
  return createWebuiPromptSuggestionOwner({ port });
}

describe("the prompt suggestion owner", () => {
  it("accepts a generated suggestion for the current turn and trims it", () => {
    const owner = createOwner();
    owner.observe(started());
    owner.observe(generated());
    expect(owner.getSnapshot().suggestions.s1).toMatchObject({
      sessionId: "s1",
      turnId: "t1",
      text: "继续完善测试",
      promptVersion: "task-next-action-v2",
      elapsedMs: 12,
    });
    expect(owner.accept("s1")?.text).toBe("继续完善测试");
    expect(owner.getSnapshot().suggestions.s1?.text).toBe("继续完善测试");
    owner.dispose();
  });

  it("accepts a generated suggestion even when the page missed session.start", () => {
    const owner = createOwner();
    owner.observe(generated("s2", "t2", "换个说法"));
    expect(owner.getSnapshot().suggestions.s2?.text).toBe("换个说法");
    owner.dispose();
  });

  it("rejects invalid text, stale turns and events after abort", () => {
    const owner = createOwner();
    for (const suggestion of ["", "   ", "a".repeat(121), "line1\nline2", "a\rb"]) {
      owner.observe(started("s1", "t1"));
      owner.observe(generated("s1", "t1", suggestion));
      expect(owner.getSnapshot().suggestions.s1, suggestion).toBeUndefined();
    }

    owner.observe(started("s1", "t2"));
    owner.observe(generated("s1", "t1"));
    expect(owner.getSnapshot().suggestions.s1).toBeUndefined();

    owner.observe(started("s1", "t3"));
    owner.observe(event("session.abort", { sessionId: "s1", turnId: "t3" }));
    owner.observe(generated("s1", "t3"));
    expect(owner.getSnapshot().suggestions.s1).toBeUndefined();

    owner.observe(started("s1", "t4"));
    owner.observe(event("session.error", { sessionId: "s1", turnId: "t4" }));
    owner.observe(generated("s1", "t4"));
    expect(owner.getSnapshot().suggestions.s1).toBeUndefined();
    owner.dispose();
  });

  it("clears on terminal status and cancels an invalidated generating turn", async () => {
    const cancel = vi.fn(async () => ({ cancelled: true }));
    const owner = createOwner({ cancelPromptSuggestion: cancel });
    owner.observe(started("s1", "t1"));
    owner.observe(generated());
    owner.observe(
      event("turn.prompt_suggestion.status", {
        sessionId: "s1",
        turnId: "t1",
        status: "cancelled",
      }),
    );
    expect(owner.getSnapshot().suggestions.s1).toBeUndefined();

    owner.observe(started("s1", "t2"));
    owner.observe(event("session.abort", { sessionId: "s1", turnId: "t2" }));
    owner.observe(
      event("turn.prompt_suggestion.status", {
        sessionId: "s1",
        turnId: "t2",
        status: "generating",
      }),
    );
    expect(cancel).toHaveBeenCalledWith({ id: "s1", turnId: "t2" });
    owner.observe(
      event("turn.prompt_suggestion.status", {
        sessionId: "s1",
        turnId: "t2",
        status: "generating",
      }),
    );
    expect(cancel).toHaveBeenCalledTimes(1);
    owner.dispose();
  });

  it("dismisses once, tombstones the turn and allows a new turn to bring a suggestion", () => {
    const cancel = vi.fn(async () => ({ cancelled: true }));
    const owner = createOwner({ cancelPromptSuggestion: cancel });
    owner.observe(started("s1", "t1"));
    owner.observe(generated());
    owner.dismiss("s1");
    expect(owner.getSnapshot().suggestions.s1).toBeUndefined();
    expect(cancel).toHaveBeenCalledWith({ id: "s1", turnId: "t1" });

    owner.observe(generated("s1", "t1", "迟到建议"));
    expect(owner.getSnapshot().suggestions.s1).toBeUndefined();

    owner.observe(started("s1", "t2"));
    owner.observe(generated("s1", "t2", "新的建议"));
    expect(owner.getSnapshot().suggestions.s1?.text).toBe("新的建议");
    owner.dispose();
  });

  it("clears on submit and ignores a late result from the submitted turn", () => {
    const owner = createOwner();
    owner.observe(started("s1", "t1"));
    owner.observe(generated());
    owner.submitted("s1");
    expect(owner.getSnapshot().suggestions.s1).toBeUndefined();
    owner.observe(generated("s1", "t1", "晚到"));
    expect(owner.getSnapshot().suggestions.s1).toBeUndefined();

    owner.observe(started("s1", "t2"));
    owner.observe(generated("s1", "t2", "新回合"));
    expect(owner.getSnapshot().suggestions.s1?.text).toBe("新回合");
    owner.dispose();
  });

  it("detaches a generating suggestion and clears on rewind", () => {
    const cancel = vi.fn(async () => ({ cancelled: true }));
    const owner = createOwner({ cancelPromptSuggestion: cancel });
    owner.observe(started("s1", "t1"));
    owner.observe(
      event("turn.prompt_suggestion.status", {
        sessionId: "s1",
        turnId: "t1",
        status: "generating",
      }),
    );
    owner.detach("s1");
    expect(cancel).toHaveBeenCalledWith({ id: "s1", turnId: "t1" });

    owner.observe(started("s1", "t2"));
    owner.observe(generated("s1", "t2"));
    owner.observe(event("message.rewind", { sessionId: "s1" }));
    expect(owner.getSnapshot().suggestions.s1).toBeUndefined();
    owner.observe(generated("s1", "t2", "回滚后的迟到结果"));
    expect(owner.getSnapshot().suggestions.s1).toBeUndefined();
    owner.dispose();
  });

  it("syncs the switch and clears cached suggestions when turned off", () => {
    const owner = createOwner();
    owner.syncEnabled(true);
    owner.observe(started());
    owner.observe(generated());
    expect(owner.getSnapshot().suggestions.s1).toBeDefined();

    owner.syncEnabled(false);
    expect(owner.getSnapshot().enabled).toBe(false);
    expect(owner.getSnapshot().suggestions.s1).toBeUndefined();
    owner.observe(generated("s1", "t1", "关闭后生成"));
    expect(owner.getSnapshot().suggestions.s1).toBeUndefined();
    owner.dispose();
  });
});

describe("restoring a cached prompt suggestion", () => {
  it("restores a ready result once per exact turn and ignores later duplicates", async () => {
    const get = vi.fn(async () => ({
      status: "ready" as const,
      suggestion: "恢复的建议",
      promptVersion: "v2",
      generatedAt: 500,
      elapsedMs: 10,
      usage: { inputTokens: 1, outputTokens: 1 },
    }));
    const owner = createOwner({ getPromptSuggestion: get });
    await owner.restore("s1", "t1");
    expect(get).toHaveBeenCalledWith({ id: "s1", turnId: "t1" });
    expect(owner.getSnapshot().suggestions.s1).toMatchObject({
      turnId: "t1",
      text: "恢复的建议",
      generatedAt: 500,
    });
    await owner.restore("s1", "t1");
    expect(get).toHaveBeenCalledTimes(1);
    owner.dispose();
  });

  it("skips restore when disabled, retired, dismissed or on a stale turn", async () => {
    const get = vi.fn(async () => ({
      status: "ready" as const,
      suggestion: "恢复",
    }));
    const owner = createOwner({ getPromptSuggestion: get });
    owner.syncEnabled(false);
    await owner.restore("s1", "t1");
    expect(get).not.toHaveBeenCalled();

    owner.syncEnabled(true);
    owner.observe(started("s1", "t2"));
    await owner.restore("s1", "t1");
    expect(get).not.toHaveBeenCalled();

    owner.observe(event("message.rewind", { sessionId: "s1" }));
    await owner.restore("s1", "t2");
    expect(get).not.toHaveBeenCalled();
    owner.dispose();
  });

  it("ignores absent results and late results after a newer turn starts", async () => {
    const absent = vi.fn(async () => ({ status: "absent" as const }));
    const absentOwner = createOwner({ getPromptSuggestion: absent });
    await absentOwner.restore("s1", "t1");
    expect(absentOwner.getSnapshot().suggestions.s1).toBeUndefined();
    absentOwner.dispose();

    let resolveRead: (value: {
      status: "ready";
      suggestion: string;
    }) => void = () => undefined;
    const deferred = new Promise<{ status: "ready"; suggestion: string }>(
      (resolve) => {
        resolveRead = resolve;
      },
    );
    const staleOwner = createOwner({
      getPromptSuggestion: async () => deferred,
    });
    const restoring = staleOwner.restore("s1", "t1");
    staleOwner.observe(started("s1", "t2"));
    resolveRead({ status: "ready", suggestion: "过期结果" });
    await restoring;
    expect(staleOwner.getSnapshot().suggestions.s1).toBeUndefined();
    staleOwner.dispose();
  });

  it("ignores a restore failure without throwing", async () => {
    const owner = createOwner({
      getPromptSuggestion: async () => {
        throw new Error("offline");
      },
    });
    await expect(owner.restore("s1", "t1")).resolves.toBeUndefined();
    expect(owner.getSnapshot().suggestions.s1).toBeUndefined();
    owner.dispose();
  });
});
