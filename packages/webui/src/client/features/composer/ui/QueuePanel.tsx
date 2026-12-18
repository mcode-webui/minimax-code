import type { ReactElement } from "react";

import type {
  WebuiQueueItem,
  WebuiQueueModelInfo,
} from "../../../../shared/contracts/queue.js";
import { webuiModelChannelLabel } from "../../models/contracts/model-source.js";
import { FeedbackLiveRegion } from "../../../ui/feedback.js";
import { WebuiIconButton } from "../../../ui/button.js";
import { WebuiStack } from "../../../ui/layout-primitives.js";
import { WebuiIconContextTrash, WebuiIconQueuedMessages, WebuiIconSend } from "../../../shell/icons.js";

/**
 * The messages waiting behind a running turn, and whether the queue is held.
 *
 * This was inline in `SessionComposer` and had no test at all, which is how
 * "Waiting messages" and "Remove" ended up inside an otherwise Chinese
 * composer: the list lived in component state, and the webui suite runs in
 * `environment: "node"` with no jsdom, so `renderToStaticMarkup` never runs
 * the effect that fills that state. Pulling the markup out makes it a pure
 * function of its props, which is the only way it can be checked here.
 *
 * The wording matters more than it looks. This panel appears exactly when the
 * user has sent something the runtime is not working on yet, and it is the
 * only place that says so. A heading that reads "Waiting messages" in an
 * otherwise Chinese composer is not a typo, it is the one surface the user
 * looks at to answer "did my message go anywhere?".
 */
export function WebuiQueuePanel({
  items,
  paused,
  onRemove,
  onSendNow,
  accountLabelFor,
}: {
  readonly items: readonly WebuiQueueItem[];
  readonly paused?: boolean;
  readonly onRemove?: (item: WebuiQueueItem) => void;
  readonly onSendNow?: (item: WebuiQueueItem) => void;
  /** Resolve a pinned account's display name when the projection carried only its ref. */
  readonly accountLabelFor?: (accountRef: string) => string | undefined;
}): ReactElement | null {
  // Paused with nothing queued still gets the notice: the user hit stop and
  // the answer they need is that the rest is held, not gone. With no items and
  // no pause there is nothing to say, and an empty box would claim a queue
  // exists.
  if (items.length === 0 && !paused) return null;
  return (
    <WebuiStack as="section" gap="small" className="w-full" data-webui-queue-paused={paused ? "true" : undefined}>
      {paused ? (
        <FeedbackLiveRegion className="text-text_default_secondary text-size_12">
          队列已暂停
        </FeedbackLiveRegion>
      ) : null}
      {items.length > 0 ? (
        <WebuiStack
          as="ul"
          gap="none"
          className="webui-queue-list w-full"
          role="list"
          aria-label={`排队消息（${items.length}）`}
          data-webui-queue="true"
          data-webui-queue-count={items.length}
        >
          {items.map((item) => {
            const model = queueModelLabel(item.modelInfo, accountLabelFor);
            return (
            <li key={item.itemId} data-webui-queue-item={item.itemId} className="webui-goal-banner webui-queue-item">
              <div className="webui-goal-banner-row">
                <div className="webui-goal-banner-leading">
                  <span className="webui-goal-banner-icon" aria-hidden="true"><WebuiIconQueuedMessages /></span>
                  <FeedbackLiveRegion className="webui-goal-status">
                    {paused
                      ? "已暂停"
                      : item.status === "queued"
                        ? "排队中"
                        : item.status === "running"
                          ? "进行中"
                          : "已完成"}
                  </FeedbackLiveRegion>
                </div>
                <div className="webui-goal-banner-content-row">
                  <div className="webui-goal-banner-objective-group">
                    <span className="webui-goal-objective" title={item.content || item.itemId}>
                      {item.content || item.itemId}
                    </span>
                    {model ? (
                      <span
                        className="webui-queue-model-label"
                        data-webui-queue-model="true"
                        data-webui-queue-model-source={model.sourceKind}
                        title={model.label}
                      >
                        {model.label}
                      </span>
                    ) : null}
                  </div>
                </div>
                <div className="webui-goal-banner-actions-slot webui-queue-actions">
                  {/* These actions use the goal banner's compact icon controls. */}
                  {item.status === "queued" && onSendNow ? (
                    <WebuiIconButton
                      tone="bare"
                      className="webui-goal-action"
                      label="立即发送"
                      title="立即发送"
                      data-webui-send-queue-item={item.itemId}
                      onClick={() => onSendNow(item)}
                    >
                      <WebuiIconSend />
                    </WebuiIconButton>
                  ) : null}
                  {item.status === "queued" && onRemove ? (
                    <WebuiIconButton
                      tone="bare"
                      className="webui-goal-action"
                      label="移除排队消息"
                      title="移除"
                      data-webui-remove-queue-item={item.itemId}
                      onClick={() => onRemove(item)}
                    >
                      <WebuiIconContextTrash />
                    </WebuiIconButton>
                  ) : null}
                </div>
              </div>
            </li>
            );
          })}
        </WebuiStack>
      ) : null}
    </WebuiStack>
  );
}

/**
 * The model and paying source of one queued message.
 *
 * Older runtimes omit `modelInfo` entirely, and a still older projection may
 * carry only provider/model without a source: the label then stays at the model
 * name rather than guessing a paying account. The projected source is shown for
 * official accounts and local providers alike so a queued message can be told
 * apart from the session's current model after the avatar changes.
 */
function queueModelLabel(
  info: WebuiQueueModelInfo | undefined,
  accountLabelFor?: (accountRef: string) => string | undefined,
): { readonly label: string; readonly sourceKind: string } | undefined {
  if (!info) return undefined;
  const named = typeof info.displayName === "string" ? info.displayName.trim() : "";
  const providerId = typeof info.providerId === "string" ? info.providerId.trim() : "";
  const modelId = typeof info.modelId === "string" ? info.modelId.trim() : "";
  const base =
    named ||
    (providerId || modelId
      ? providerId && modelId
        ? `${providerId}/${modelId}`
        : modelId || providerId
      : "");
  if (!base) return undefined;
  const source = info.modelSource;
  if (!source) {
    const resolved = typeof info.resolvedAccountRef === "string" ? info.resolvedAccountRef.trim() : "";
    if (resolved) {
      const label = accountLabelFor?.(resolved) ?? resolved;
      return { label: `${base} · ${label}`, sourceKind: "resolved" };
    }
    return { label: base, sourceKind: "unknown" };
  }
  if (source.kind === "pinned") {
    const label =
      (typeof info.accountLabel === "string" && info.accountLabel.trim()) ||
      accountLabelFor?.(source.accountRef) ||
      (typeof info.resolvedAccountRef === "string" && info.resolvedAccountRef.trim()) ||
      source.accountRef;
    return { label: `${base} · ${label}`, sourceKind: "pinned" };
  }
  if (source.kind === "provider-owned") {
    const channel = webuiModelChannelLabel(info);
    return {
      label: channel && channel !== "本地配置" ? `${base} · ${channel}` : base,
      sourceKind: "provider-owned",
    };
  }
  const resolved = typeof info.resolvedAccountRef === "string" ? info.resolvedAccountRef.trim() : "";
  const label =
    (typeof info.accountLabel === "string" && info.accountLabel.trim()) ||
    (resolved ? accountLabelFor?.(resolved) ?? resolved : "");
  return { label: label ? `${base} · ${label}` : `${base} · 跟随当前账号`, sourceKind: "follow-active" };
}
