// The inline Plugin recommendation card (Desktop plugin-preparation).
//
// It is an optional, non-blocking offer: the person can open the plugin
// marketplace to set the Plugin up, continue once it is ready, or decline this
// Plugin for good (the runtime records the name in pluginRecommendation).

import { useState, type ReactElement } from "react";
import { WebuiButton } from "../../../ui/button.js";
import { WebuiCard } from "../../../ui/card.js";
import { FeedbackLiveRegion } from "../../../ui/feedback.js";
import type {
  WebuiPluginPreparationReadiness,
  WebuiQuestionnaireRequest,
} from "../../../../shared/contracts/interactions.js";
import {
  webuiPluginPreparationBlockedMessage,
  webuiPluginPreparationHint,
} from "../projection/plugin-preparation.js";

export function WebuiPluginPreparationCard({
  request,
  onReady,
  onDismiss,
  onOpenPlugins,
  onDismissPlugin,
  onCheckReadiness,
}: {
  readonly request: WebuiQuestionnaireRequest;
  readonly onReady: () => Promise<void>;
  readonly onDismiss: () => Promise<void>;
  readonly onOpenPlugins?: () => void;
  readonly onDismissPlugin?: (pluginName: string) => Promise<void>;
  readonly onCheckReadiness?: (
    pluginName: string,
    requiredApps?: readonly string[],
  ) => Promise<WebuiPluginPreparationReadiness>;
}): ReactElement {
  const preparation = request.modePayload?.pluginPreparation;
  const pluginName = preparation?.pluginName ?? "";
  const [busy, setBusy] = useState<"ready" | "dismiss" | undefined>();
  const [error, setError] = useState("");
  const [hint, setHint] = useState("");

  const continueWhenReady = async (): Promise<void> => {
    setError("");
    setHint("");
    if (onCheckReadiness) {
      const readiness = await onCheckReadiness(
        pluginName,
        preparation?.requiredApps,
      );
      if (readiness !== "ready") {
        setHint(webuiPluginPreparationBlockedMessage(readiness) ?? "请先完成插件设置。");
        return;
      }
    }
    await onReady();
  };

  const dismiss = async (): Promise<void> => {
    setBusy("dismiss");
    setError("");
    try {
      if (onDismissPlugin) await onDismissPlugin(pluginName);
      await onDismiss();
    } catch {
      setError("操作失败，请稍后再试。");
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <WebuiCard className="webui-plugin-preparation">
      <div className="webui-plugin-preparation-heading">插件推荐</div>
      <h3 className="webui-plugin-preparation-name">{pluginName}</h3>
      <p className="webui-plugin-preparation-reason">{preparation?.reason}</p>
      {hint ? (
        <FeedbackLiveRegion className="webui-plugin-preparation-hint">
          {hint}
        </FeedbackLiveRegion>
      ) : null}
      {error ? (
        <FeedbackLiveRegion politeness="assertive" className="webui-plugin-preparation-error">
          {error}
        </FeedbackLiveRegion>
      ) : null}
      <div className="webui-plugin-preparation-actions">
        {onOpenPlugins ? (
          <WebuiButton variant="secondary" size="compact" onClick={onOpenPlugins}>
            去插件市场
          </WebuiButton>
        ) : null}
        <WebuiButton
          variant="secondary"
          size="compact"
          disabled={busy !== undefined}
          onClick={() => {
            setBusy("dismiss");
            setError("");
            void dismiss().finally(() => setBusy(undefined));
          }}
        >
          不再推荐
        </WebuiButton>
        <WebuiButton
          variant="primary"
          size="compact"
          disabled={busy !== undefined}
          onClick={() => {
            setBusy("ready");
            setError("");
            void continueWhenReady()
              .catch(() => setError("操作失败，请稍后再试。"))
              .finally(() => setBusy(undefined));
          }}
        >
          {busy === "ready" ? "继续中…" : "已就绪，继续"}
        </WebuiButton>
      </div>
    </WebuiCard>
  );
}
