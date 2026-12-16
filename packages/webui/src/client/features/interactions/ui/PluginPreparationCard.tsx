// The inline Plugin recommendation card (Desktop plugin-preparation).
//
// It is an optional, non-blocking offer. Its primary action follows the live
// readiness: install / enable drive the real plugin actions and re-check the
// detail, connect delegates to the connector writer when the host provides
// one, and continue only answers ready when the detail says so. "暂不" dismisses
// this conversation's card (Desktop keeps it declined in the conversation);
// "不再推荐" additionally records the Plugin in pluginRecommendation.

import { useEffect, useRef, useState, type ReactElement } from "react";
import { WebuiButton } from "../../../ui/button.js";
import { WebuiCard } from "../../../ui/card.js";
import { FeedbackLiveRegion } from "../../../ui/feedback.js";
import type {
  WebuiPluginPreparationReadiness,
  WebuiQuestionnaireRequest,
} from "../../../../shared/contracts/interactions.js";
import {
  webuiPluginPreparationActionLabel,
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
  onInstallPlugin,
  onEnablePlugin,
  onConnectPluginApp,
}: {
  readonly request: WebuiQuestionnaireRequest;
  readonly onReady: () => Promise<void>;
  readonly onDismiss: () => Promise<void>;
  readonly onOpenPlugins?: (pluginName?: string) => void;
  readonly onDismissPlugin?: (pluginName: string) => Promise<void>;
  readonly onCheckReadiness?: (
    pluginName: string,
    requiredApps?: readonly string[],
  ) => Promise<WebuiPluginPreparationReadiness>;
  readonly onInstallPlugin?: (pluginName: string) => Promise<void>;
  readonly onEnablePlugin?: (pluginName: string) => Promise<void>;
  readonly onConnectPluginApp?: (
    pluginName: string,
    requiredApps?: readonly string[],
  ) => Promise<WebuiPluginPreparationReadiness>;
}): ReactElement {
  const preparation = request.modePayload?.pluginPreparation;
  const pluginName = preparation?.pluginName ?? "";
  const requiredApps = preparation?.requiredApps;
  const requiredAppsKey = requiredApps?.join("\u0000") ?? "";
  const [readiness, setReadiness] = useState<WebuiPluginPreparationReadiness | undefined>(
    preparation?.readiness,
  );
  const [busy, setBusy] = useState<"primary" | "not-now" | "dismiss" | undefined>();
  const [error, setError] = useState("");
  const [hint, setHint] = useState("");
  const checkRef = useRef(onCheckReadiness);
  checkRef.current = onCheckReadiness;
  const requiredAppsRef = useRef(requiredApps);
  requiredAppsRef.current = requiredApps;

  useEffect(() => {
    const check = checkRef.current;
    if (!check || !pluginName) return;
    let alive = true;
    void check(pluginName, requiredAppsRef.current)
      .then((next) => {
        if (alive) setReadiness(next);
      })
      .catch(() => {
        // Keep the server-projected readiness and let an explicit retry re-check.
      });
    return () => {
      alive = false;
    };
  }, [request.id, pluginName, requiredAppsKey]);

  const recheck = async (): Promise<WebuiPluginPreparationReadiness | undefined> => {
    if (!onCheckReadiness) return readiness;
    const next = await onCheckReadiness(pluginName, requiredApps);
    setReadiness(next);
    return next;
  };

  const continueWhenReady = async (): Promise<void> => {
    setBusy("primary");
    setError("");
    setHint("");
    try {
      if (!onCheckReadiness) {
        const known = readiness ?? preparation?.readiness;
        if (known === "needs-install" && onInstallPlugin) {
          await onInstallPlugin(pluginName);
        } else if (known === "needs-enable" && onEnablePlugin) {
          await onEnablePlugin(pluginName);
        } else if (known === "needs-app-connection" && onConnectPluginApp) {
          await onConnectPluginApp(pluginName, requiredApps);
        }
        await onReady();
        return;
      }

      let current = (await recheck()) ?? readiness ?? preparation?.readiness;
      if (current === "needs-install") {
        if (!onInstallPlugin) {
          onOpenPlugins?.(pluginName);
          setHint("请在插件市场安装并启用该插件。");
          return;
        }
        await onInstallPlugin(pluginName);
        current = await recheck();
        if (current === "needs-enable" && onEnablePlugin) {
          await onEnablePlugin(pluginName);
          current = await recheck();
        }
      } else if (current === "needs-enable") {
        if (!onEnablePlugin) {
          onOpenPlugins?.(pluginName);
          setHint("请在插件市场启用该插件。");
          return;
        }
        await onEnablePlugin(pluginName);
        current = await recheck();
      } else if (current === "needs-app-connection") {
        if (onConnectPluginApp) {
          await onConnectPluginApp(pluginName, requiredApps);
          current = await recheck();
        } else {
          onOpenPlugins?.(pluginName);
          setHint("请在插件市场连接所需应用，再回到这里继续。");
          return;
        }
      }
      if (current === "ready" || current === undefined) {
        await onReady();
        return;
      }
      setHint(webuiPluginPreparationBlockedMessage(current) ?? "请先完成插件设置。");
    } catch (cause) {
      setError(cause instanceof Error && cause.message === "CONNECTOR_ENTRY_UNAVAILABLE"
        ? "当前无法确定需要连接的应用，或宿主未提供连接器读取接口。"
        : "操作失败，请稍后再试。");
    } finally {
      setBusy(undefined);
    }
  };

  const dismissCard = async (permanent: boolean): Promise<void> => {
    setBusy(permanent ? "dismiss" : "not-now");
    setError("");
    setHint("");
    try {
      if (permanent && onDismissPlugin) await onDismissPlugin(pluginName);
      await onDismiss();
    } catch {
      setError("操作失败，请稍后再试。");
    } finally {
      setBusy(undefined);
    }
  };

  const currentReadiness = readiness ?? preparation?.readiness;
  const readinessHint = webuiPluginPreparationHint(currentReadiness);
  const actionLabel = webuiPluginPreparationActionLabel(currentReadiness, {
    canConnectApp: onConnectPluginApp !== undefined,
  });

  return (
    <WebuiCard className="webui-plugin-preparation" data-testid="plugin-preparation-card">
      <div className="webui-plugin-preparation-heading">插件推荐</div>
      <h3 className="webui-plugin-preparation-name">{pluginName}</h3>
      <p className="webui-plugin-preparation-reason">{preparation?.reason}</p>
      {readinessHint ? (
        <p className="webui-plugin-preparation-state">{readinessHint}</p>
      ) : null}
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
          <WebuiButton
            variant="secondary"
            size="compact"
            data-testid="plugin-preparation-open-marketplace"
            onClick={() => onOpenPlugins(pluginName)}
          >
            去插件市场
          </WebuiButton>
        ) : null}
        <WebuiButton
          variant="secondary"
          size="compact"
          disabled={busy !== undefined}
          data-testid="plugin-preparation-not-now"
          onClick={() => void dismissCard(false)}
        >
          暂不
        </WebuiButton>
        <WebuiButton
          variant="secondary"
          size="compact"
          disabled={busy !== undefined}
          data-testid="plugin-preparation-dont-recommend"
          onClick={() => void dismissCard(true)}
        >
          不再推荐
        </WebuiButton>
        <WebuiButton
          variant="primary"
          size="compact"
          disabled={busy !== undefined}
          data-testid="plugin-preparation-primary"
          onClick={() => void continueWhenReady()}
        >
          {busy === "primary" ? "处理中…" : actionLabel}
        </WebuiButton>
      </div>
    </WebuiCard>
  );
}
