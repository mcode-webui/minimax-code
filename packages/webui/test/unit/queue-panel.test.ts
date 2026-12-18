import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { WebuiQueuePanel } from "../../src/client/features/composer/ui/QueuePanel.js";
import { createWebuiCommandWorkflows } from "../../src/client/features/composer/application/command-workflows.js";
import { createWebuiQueueSendWorkflow } from "../../src/client/features/composer/application/queue-send-workflow.js";
import { createWebuiSessionStore } from "../../src/client/application/session-store.js";
import { createWebuiComposerStore } from "../../src/client/features/composer/application/composer-store.js";
import { WebuiWireError } from "../../src/shared/envelope.js";
import type {
  WebuiQueueItem,
  WebuiQueueModelInfo,
} from "../../src/shared/contracts/queue.js";

function item(over: Partial<WebuiQueueItem> = {}): WebuiQueueItem {
  return {
    itemId: "q1",
    sessionId: "mvs_a",
    status: "queued",
    content: "把测试跑一遍",
    ...over,
  };
}

const render = (
  items: readonly WebuiQueueItem[],
  over: {
    readonly paused?: boolean;
    readonly onRemove?: (item: WebuiQueueItem) => void;
    readonly onSendNow?: (item: WebuiQueueItem) => void;
    readonly accountLabelFor?: (accountRef: string) => string | undefined;
  } = {},
) => renderToStaticMarkup(createElement(WebuiQueuePanel, { items, ...over }));

describe("WebuiQueuePanel", () => {
  it("renders nothing when there is nothing queued and nothing paused", () => {
    // An empty box above the composer is worse than no box: it claims the
    // queue exists and is empty, which is a thing the user cannot act on.
    expect(render([])).toBe("");
  });

  it("shows the paused notice on its own when paused with nothing queued", () => {
    // This is the real case: the user hit stop and wants to know the rest of
    // their messages are held, not discarded. There may be no visible items to
    // show, and the notice is then the only thing they can act on.
    const html = render([], { paused: true });
    expect(html).toMatch(/队列已暂停/u);
    // No queue box: there is no queue on screen to be looking at.
    expect(html).not.toMatch(/data-webui-queue="true"/u);
  });

  it("exposes the queued message count on its accessible list label", () => {
    const html = render([item(), item({ itemId: "q2" }), item({ itemId: "q3" })]);
    expect(html).toMatch(/aria-label="排队消息（3）"/u);
    expect(html).toMatch(/data-webui-queue-count="3"/u);
  });

  it("lists every item, showing its content", () => {
    const html = render([item({ itemId: "q1", content: "第一条" }), item({ itemId: "q2", content: "第二条" })]);
    expect(html).toMatch(/第一条/u);
    expect(html).toMatch(/第二条/u);
    expect(html).toMatch(/data-webui-queue-item="q1"/u);
    expect(html).toMatch(/data-webui-queue-item="q2"/u);
  });

  it("falls back to the item id when the message has no content", () => {
    // A queue entry can outlive the text that made it, and a row with an empty
    // left half gives the reader nothing to identify it by. Asserted on the
    // text: the id is also in a data attribute, so matching the markup would
    // pass whether or not the fallback ever rendered.
    const visible = (html: string) =>
      html.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();
    expect(visible(render([item({ itemId: "orphan", content: "" })]))).toMatch(/orphan/u);
  });

  it("shows the queue box itself when there is a queue", () => {
    // The paused notice may stand alone, but when there are messages the box
    // around them has to be there and has to be visible: it is what separates
    // the queue from the transcript above it.
    expect(render([item()])).toMatch(/data-webui-queue="true"(?![^>]*hidden)/u);
  });

  it("offers removal on a button that is actually operable", () => {
    // A `disabled` remove button satisfies every other assertion here: the
    // data attribute is still there and the label still reads. What the reader
    // gets is a control that looks like the one they used to be able to use.
    const html = render([item({ itemId: "q1" })], { onRemove: () => undefined });
    const tag = html.match(/<button[^>]*data-webui-remove-queue-item[^>]*>/u)?.[0] ?? "";
    expect(tag).not.toBe("");
    expect(tag).not.toMatch(/\bdisabled\b/u);
    expect(tag).not.toMatch(/aria-disabled="true"/u);
  });

  it("offers to remove an item that is still queued", () => {
    const html = render([item({ itemId: "q1" })], { onRemove: () => undefined });
    expect(html).toMatch(/data-webui-remove-queue-item="q1"/u);
    expect(html).toMatch(/移除/u);
  });

  it("offers an operable immediate-send icon for a queued item", () => {
    const html = render([item({ itemId: "q1" })], { onSendNow: () => undefined });
    const tag = html.match(/<button[^>]*data-webui-send-queue-item="q1"[^>]*>/u)?.[0] ?? "";
    expect(tag).not.toBe("");
    expect(tag).toMatch(/aria-label="立即发送"/u);
    expect(tag).not.toMatch(/\bdisabled\b/u);
  });

  it("matches each goal banner status row and uses its icon controls", () => {
    const html = render([item({ itemId: "q1" })], {
      onRemove: () => undefined,
      onSendNow: () => undefined,
    });
    expect(html).not.toMatch(/webui-card/u);
    expect(html).toMatch(/webui-goal-banner-row/u);
    expect(html).toMatch(/webui-goal-banner-icon/u);
    expect(html).toMatch(/webui-goal-status/u);
    expect(html).toMatch(/tabler-icon-messages/u);
    expect(html).not.toMatch(/tabler-icon-target/u);
    expect(html).toMatch(/>排队中</u);
    expect(html).toMatch(/webui-goal-objective/u);
    expect(html.match(/webui-goal-action/gu)).toHaveLength(2);
    expect(html).toMatch(/data-webui-remove-queue-item="q1"/u);
    expect(html).toMatch(/data-webui-send-queue-item="q1"/u);
  });

  it("does not offer immediate sending for an item the runtime already picked up", () => {
    const html = render(
      [item({ itemId: "q1", status: "running" })],
      { onSendNow: () => undefined },
    );
    expect(html).not.toMatch(/data-webui-send-queue-item/u);
  });

  it("does not offer to remove an item that is already running or done", () => {
    // Removing a message the runtime has already started is not a thing the
    // user can mean. The button on such a row would look operable and do
    // nothing, which is the one failure shape worth engineering against.
    const html = render(
      [item({ itemId: "q1", status: "running" }), item({ itemId: "q2", status: "done" })],
      { onRemove: () => undefined },
    );
    expect(html).not.toMatch(/data-webui-remove-queue-item/u);
    // The rows still render: the reader needs to see what is in flight.
    expect(html).toMatch(/data-webui-queue-item="q1"/u);
    expect(html).toMatch(/data-webui-queue-item="q2"/u);
  });

  it("never renders an English string into a Chinese composer", () => {
    // This is the whole reason the panel was pulled out. "Waiting messages"
    // and "Remove" shipped inside an otherwise Chinese composer because no
    // test could reach them: the list lived in component state, and the webui
    // suite runs in a node environment where effects never fire.
    //
    // Checked against the text the reader sees, not the markup: class names
    // and data attributes are English by convention here and asserting on them
    // would fire on `webui-card flex items-center` rather than on anything
    // worth changing.
    const visible = (html: string) =>
      html
        .replace(/<[^>]+>/gu, " ")
        .replace(/\s+/gu, " ")
        .trim();
    const html = render([item(), item({ itemId: "q2" })], {
      paused: true,
      onRemove: () => undefined,
    });
    expect(visible(html)).not.toMatch(/[A-Za-z]{2,}/u);
    expect(html).not.toMatch(/Waiting messages/u);
    expect(html).not.toMatch(/>\s*Remove\s*</u);
  });

  it("labels the panel for a screen reader rather than only a bold row", () => {
    // The heading is styled as a strong element and reads as plain text; the
    // region is announced as a list of pending messages or not at all.
    const html = render([item()]);
    expect(html).toMatch(/aria-label="排队消息（1）"/u);
    expect(html).toMatch(/role="list"/u);
  });

  it("keeps the item id reachable even when the text is long", () => {
    // Two entries that start the same way must still be distinguishable to
    // assistive tech and to a reader inspecting the row.
    const html = render([
      item({ itemId: "q1", content: "a very long message that truncates" }),
      item({ itemId: "q2", content: "a very long message that also truncates" }),
    ]);
    expect(html).toMatch(/data-webui-queue-item="q1"/u);
    expect(html).toMatch(/data-webui-queue-item="q2"/u);
  });
});

describe("queued message model sources", () => {
  const model = (over: Partial<WebuiQueueModelInfo> = {}): WebuiQueueModelInfo => ({
    providerId: "minimax",
    modelId: "M3",
    displayName: "M3 官方",
    ...over,
  });

  it("shows a pinned queued item's account from the projection or directory", () => {
    const html = render(
      [item({
        modelInfo: model({
          accountLabel: "账号 B",
          resolvedAccountRef: "acct-b",
          modelSource: { kind: "pinned", accountRef: "acct-b" },
        }),
      })],
    );
    expect(html).toContain("M3 官方 · 账号 B");
    expect(html).toContain('data-webui-queue-model-source="pinned"');
    // When the projection carries only the ref, the directory supplies the
    // display name rather than showing an opaque id.
    const byRef = render(
      [item({
        modelInfo: model({ modelSource: { kind: "pinned", accountRef: "acct-b" } }),
      })],
      { accountLabelFor: (ref) => (ref === "acct-b" ? "账号 B" : undefined) },
    );
    expect(byRef).toContain("M3 官方 · 账号 B");
    expect(byRef).not.toContain("M3 官方 · acct-b");
  });

  it("shows a local provider's channel and a follow-active item's account", () => {
    const local = render(
      [item({
        modelInfo: model({
          providerId: "minimax_api",
          modelSource: { kind: "provider-owned" },
        }),
      })],
    );
    expect(local).toContain("M3 官方 · 自有 API Key");
    expect(local).toContain('data-webui-queue-model-source="provider-owned"');
    const follow = render(
      [item({
        modelInfo: model({
          resolvedAccountRef: "acct-a",
          modelSource: { kind: "follow-active" },
        }),
      })],
      { accountLabelFor: (ref) => (ref === "acct-a" ? "账号 A" : undefined) },
    );
    expect(follow).toContain("M3 官方 · 账号 A");
    expect(follow).toContain('data-webui-queue-model-source="follow-active"');
    const bare = render(
      [item({
        modelInfo: model({ modelSource: { kind: "follow-active" } }),
      })],
    );
    expect(bare).toContain("M3 官方 · 跟随当前账号");
  });

  it("keeps model-only legacy queue items readable and leaves unprojected items unchanged", () => {
    const legacy = render([item({ modelInfo: model() })]);
    expect(legacy).toContain("M3 官方");
    expect(legacy).toContain('data-webui-queue-model-source="unknown"');
    expect(legacy).not.toContain("M3 官方 ·");
    // A legacy queue item with a managed execution route resolves its serving
    // account from the projected ref even when no source kind was stored.
    const resolved = render(
      [item({
        modelInfo: {
          providerId: "minimax",
          modelId: "M3",
          resolvedAccountRef: "acct-b",
        },
      })],
      { accountLabelFor: (ref) => (ref === "acct-b" ? "账号 B" : undefined) },
    );
    expect(resolved).toContain("minimax/M3 · 账号 B");
    expect(resolved).toContain('data-webui-queue-model-source="resolved"');
    const plain = render([item()]);
    expect(plain).not.toContain('data-webui-queue-model="true"');
  });

  it("renders B's projected queue shape (provider/model + modelSource + resolved ref)", () => {
    const projected = render(
      [item({
        content: "B 队列消息",
        modelInfo: {
          providerId: "minimax_api",
          modelId: "M3",
          modelSource: { kind: "provider-owned" },
        },
      })],
      { accountLabelFor: () => "账号 A" },
    );
    expect(projected).toContain("minimax_api/M3 · 自有 API Key");
    expect(projected).toContain('data-webui-queue-model-source="provider-owned"');
    const pinned = render(
      [item({
        modelInfo: {
          providerId: "minimax",
          modelId: "M3",
          modelSource: { kind: "pinned", accountRef: "acct-b" },
          resolvedAccountRef: "acct-b",
        },
      })],
      { accountLabelFor: (ref) => (ref === "acct-b" ? "账号 B" : undefined) },
    );
    expect(pinned).toContain("minimax/M3 · 账号 B");
    expect(pinned).toContain('data-webui-queue-model-source="pinned"');
  });

  it("keeps the projected model source across a queue refresh or content edit", () => {
    const store = createWebuiComposerStore();
    const generation = store.claimQueueDestination("mvs_a");
    const projected = model({
      accountLabel: "账号 B",
      resolvedAccountRef: "acct-b",
      modelSource: { kind: "pinned", accountRef: "acct-b" },
    });
    expect(
      store.applyQueueRead("mvs_a", generation, {
        items: [item({ itemId: "pinned", modelInfo: projected })],
        paused: false,
      }),
    ).toBe(true);
    // A subsequent read after editing the content replaces the item row but
    // must carry the projection's source through untouched.
    const edited = {
      ...item({ itemId: "pinned", content: "编辑后的排队内容", modelInfo: projected }),
    };
    expect(
      store.applyQueueRead("mvs_a", generation, { items: [edited], paused: false }),
    ).toBe(true);
    expect(store.readQueue().items).toHaveLength(1);
    expect(store.readQueue().items[0]).toMatchObject({
      content: "编辑后的排队内容",
      modelInfo: {
        displayName: "M3 官方",
        modelSource: { kind: "pinned", accountRef: "acct-b" },
        accountLabel: "账号 B",
        resolvedAccountRef: "acct-b",
      },
    });
    // A refresh with a different active account cannot rewrite the accepted
    // source of the already queued item.
    expect(
      store.applyQueueRead("mvs_a", generation, {
        items: [
          item({
            itemId: "pinned",
            content: "编辑后的排队内容",
            modelInfo: { ...projected },
          }),
        ],
        paused: false,
      }),
    ).toBe(true);
    expect(store.readQueue().items[0]?.modelInfo?.modelSource).toEqual({
      kind: "pinned",
      accountRef: "acct-b",
    });
  });
});

describe("immediate queue send workflow", () => {
  it("presents intent synchronously, deduplicates activation and keeps it across navigation", async () => {
    const store = createWebuiSessionStore();
    let finish: () => void = () => {};
    let calls = 0;
    const workflow = createWebuiQueueSendWorkflow({ store, readQueued: () => item(),
      submit: () => { calls += 1; return new Promise<void>((resolve) => { finish = resolve; }); }, refreshHistory: async () => undefined });
    workflow.start();
    const pending = workflow.send({ sessionId: "mvs_a", itemId: "q1" });
    expect(store.readSession("mvs_a").transcript.queueSends?.[0]).toMatchObject({ itemId: "q1", content: "把测试跑一遍", phase: "pending" });
    await workflow.send({ sessionId: "mvs_a", itemId: "q1" });
    store.select("another-session");
    finish(); await pending;
    expect(calls).toBe(1);
    expect(store.readSession("mvs_a").transcript.queueSends?.[0]?.phase).toBe("accepted");
    workflow.dispose();
  });

  it("confirms only an exact queue source identity, including appearance before acknowledgement", async () => {
    const store = createWebuiSessionStore();
    let finish: () => void = () => {};
    const workflow = createWebuiQueueSendWorkflow({ store, readQueued: () => item(),
      submit: () => new Promise<void>((resolve) => { finish = resolve; }), refreshHistory: async () => undefined });
    workflow.start();
    const pending = workflow.send({ sessionId: "mvs_a", itemId: "q1" });
    store.updateSession("mvs_a", (current) => ({ ...current, stream: { ...current.stream,
      messages: [{ id: "different", answer: "把测试跑一遍", thinking: "", role: "user", sourceMessageId: "another-queue" }] } }));
    expect(store.readSession("mvs_a").transcript.queueSends?.[0]?.phase).toBe("pending");
    store.updateSession("mvs_a", (current) => ({ ...current, stream: { ...current.stream,
      messages: [{ id: "canonical-user", answer: "把测试跑一遍", thinking: "", role: "user", sourceMessageId: "q1" }] } }));
    finish(); await pending;
    expect(store.readSession("mvs_a").transcript.queueSends?.[0]).toMatchObject({ phase: "confirmed", messageId: "canonical-user" });
    workflow.dispose();
  });

  it("retains unknown input without resending, then reconciles the persisted source identity", async () => {
    const store = createWebuiSessionStore();
    let calls = 0;
    const workflow = createWebuiQueueSendWorkflow({ store, readQueued: () => item(),
      submit: async () => { calls += 1; throw new Error("connection closed"); }, refreshHistory: async () => {
        store.updateSession("mvs_a", (current) => ({ ...current, transcript: { ...current.transcript, page: {
          messages: [{ msgId: "canonical", sourceMessageId: "q1", role: "user", msgContent: "把测试跑一遍" }],
        } } }));
      } });
    workflow.start();
    await expect(workflow.send({ sessionId: "mvs_a", itemId: "q1" })).rejects.toThrow("connection closed");
    expect(store.readSession("mvs_a").transcript.queueSends?.[0]?.phase).toBe("unknown");
    await workflow.send({ sessionId: "mvs_a", itemId: "q1" });
    expect(calls).toBe(1);
    await workflow.recheck("mvs_a");
    expect(store.readSession("mvs_a").transcript.queueSends?.[0]?.phase).toBe("confirmed");
    workflow.dispose();
  });

  it("permits retry only after a definitive refusal and ignores disposal during submission", async () => {
    const store = createWebuiSessionStore();
    let calls = 0;
    let finish: () => void = () => {};
    const workflow = createWebuiQueueSendWorkflow({ store, readQueued: () => item(), submit: async () => {
      if (++calls === 1) throw new WebuiWireError("invalid_request", "invalid queued input");
      await new Promise<void>((resolve) => { finish = resolve; });
    }, refreshHistory: async () => undefined });
    workflow.start();
    await expect(workflow.send({ sessionId: "mvs_a", itemId: "q1" })).rejects.toThrow("invalid queued input");
    expect(store.readSession("mvs_a").transcript.queueSends?.[0]?.phase).toBe("failed");
    const retry = workflow.send({ sessionId: "mvs_a", itemId: "q1" });
    workflow.dispose();
    const before = store.getSnapshot();
    finish(); await retry;
    expect(calls).toBe(2);
    expect(store.getSnapshot()).toBe(before);
  });

  it("does not keep promising processing after rewind, including a late admission acknowledgement", async () => {
    const store = createWebuiSessionStore();
    let finish: () => void = () => {};
    let submits = 0;
    let reads = 0;
    const workflow = createWebuiQueueSendWorkflow({ store, readQueued: () => item(),
      submit: () => { submits += 1; return new Promise<void>((resolve) => { finish = resolve; }); },
      refreshHistory: async () => { reads += 1; } });
    workflow.start();
    const pending = workflow.send({ sessionId: "mvs_a", itemId: "q1" });
    workflow.transcriptRewound("mvs_a");
    finish(); await pending;
    expect(store.readSession("mvs_a").transcript.queueSends?.[0]?.phase).toBe("unknown");
    await workflow.send({ sessionId: "mvs_a", itemId: "q1" });
    expect(submits).toBe(1);
    await workflow.recheck("mvs_a");
    expect(reads).toBe(1);
    workflow.dispose();
    await workflow.recheck("mvs_a");
    expect(reads).toBe(1);
  });

  it("does not recreate a purged session when its acknowledgement arrives", async () => {
    const store = createWebuiSessionStore();
    let finish: () => void = () => {};
    const workflow = createWebuiQueueSendWorkflow({ store, readQueued: () => item(),
      submit: () => new Promise<void>((resolve) => { finish = resolve; }), refreshHistory: async () => undefined });
    workflow.start();
    const pending = workflow.send({ sessionId: "mvs_a", itemId: "q1" });
    store.purgeSession("mvs_a");
    finish(); await pending;
    expect(store.hasSession("mvs_a")).toBe(false);
    workflow.dispose();
  });

  it("steers the chosen queue identity through the runtime operation", async () => {
    const calls: unknown[] = [];
    const workflows = createWebuiCommandWorkflows({
      port: {
        steerQueueItem: async (request) => {
          calls.push(request);
          return { success: true, queueItemId: request.itemId, turnId: "turn-1" };
        },
      },
    });

    await workflows.steerQueued({ sessionId: "mvs_a", itemId: "q1" });

    expect(calls).toEqual([{ id: "mvs_a", itemId: "q1" }]);
  });
});

describe("the composer wiring", () => {
  const composer = readFileSync(
    path.join(
      import.meta.dirname,
      "..",
      "..",
      "src",
      "client",
      "features",
      "composer",
      "ui",
      "WebuiComposer.tsx",
    ),
    "utf8",
  ).replace(/\/\*[\s\S]*?\*\//gu, "");

  /**
   * These are the four assertions in the file that are not behavioural, and the
   * reason is the same one that let this panel ship untested: the queue list
   * lives in `SessionComposer` state, filled by an effect, and the webui suite
   * runs in `environment: "node"` with no jsdom, so rendering the composer
   * yields an empty queue every time. The panel itself is covered above; what
   * is left is whether the composer still hands it the real state.
   */
  it("hands the panel the live queue", () => {
    expect(composer).toMatch(/items=\{queueItems\}/u);
  });

  it("reports the pause, and only once there is a session to pause", () => {
    // Before a session exists there is no queue, so a paused flag would put a
    // "queue paused" notice above a composer that has nothing queued.
    expect(composer).toMatch(/paused=\{sessionId \? queuePaused : false\}/u);
  });

  it("wires the remove handler through", () => {
    // A missing handler is the quiet version of this bug: the panel renders
    // the button because the type allows an absent `onRemove` to hide it, and
    // the user is back to a message they cannot take back.
    expect(composer).toMatch(
      /onRemove=\{handleDeleteQueueItem\}/u,
    );
  });

  it("renders session queue content inside the bottom composer overlay panel", () => {
    const overlay = composer.indexOf("data-webui-session-composer-overlay={sessionLayout ? \"true\" : undefined}");
    const queue = composer.indexOf("<WebuiQueuePanel", overlay);
    const panel = composer.indexOf("<WebuiComposerGoalPanel", overlay);
    expect(overlay).toBeGreaterThanOrEqual(0);
    expect(panel).toBeGreaterThan(overlay);
    expect(queue).toBeGreaterThan(panel);
  });

  it("uses the runtime's atomic queue-steer operation for immediate sending", () => {
    const handler = composer.slice(
      composer.indexOf("const handleSendQueueItemNow"),
      composer.indexOf("const handleSelectModel", composer.indexOf("const handleSendQueueItemNow")),
    );
    expect(handler).toMatch(/await composerController\.steerQueued\(\{\s*sessionId,\s*itemId: item\.itemId\s*\}\)/u);
    expect(handler).not.toMatch(/turnCommands\?\.stop|removeQueued/u);
  });

  it("no longer carries its own copy of the queue markup", () => {
    // Two renderings of the same panel means two places to translate, and
    // this one is the reason the English survived the first pass.
    expect(composer).not.toMatch(/Waiting messages/u);
    expect(composer).not.toMatch(/>\s*Remove\s*</u);
  });
});
