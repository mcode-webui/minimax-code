// The plugin recommendation preference dialog.
//
// Mirror of Desktop's settings row: recommendations can be turned off, and the
// remembered "don't recommend again" choices can be reset. The runtime owns the
// config write; this dialog only states the current values and asks.

import { useEffect, useRef, useState, type ReactElement } from "react";
import { useWebuiBrowserCapabilities } from "../../../bindings/browser-capabilities.js";
import { WebuiButton } from "../../../ui/button.js";
import { WebuiDialog } from "../../../ui/dialog.js";
import { FeedbackLiveRegion } from "../../../ui/feedback.js";
import { webuiPluginFailureTextFrom } from "../../../projection/common/plugin-failure-text.js";

export interface PluginRecommendationSettings {
  readonly enabled: boolean;
  readonly dismissedPlugins: readonly string[];
}

export function PluginRecommendationSettingsDialog({
  open,
  onLoad,
  onSave,
  onClose,
}: {
  readonly open: boolean;
  readonly onLoad: () => Promise<unknown>;
  readonly onSave: (input: {
    readonly enabled?: boolean;
    readonly resetDismissed?: boolean;
  }) => Promise<unknown>;
  readonly onClose: () => void;
}): ReactElement {
  const { dom } = useWebuiBrowserCapabilities();
  const portalTarget = dom.portalTarget();
  const [settings, setSettings] = useState<PluginRecommendationSettings | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const onLoadRef = useRef(onLoad);
  onLoadRef.current = onLoad;

  const read = (value: unknown): PluginRecommendationSettings => {
    const record = (value ?? {}) as {
      enabled?: unknown;
      dismissedPlugins?: unknown;
    };
    return {
      enabled: record.enabled !== false,
      dismissedPlugins: Array.isArray(record.dismissedPlugins)
        ? record.dismissedPlugins.filter((item): item is string => typeof item === "string")
        : [],
    };
  };

  useEffect(() => {
    if (!open) return;
    setError("");
    setNotice("");
    setBusy(true);
    void onLoadRef.current()
      .then((value) => setSettings(read(value)))
      .catch((cause) => setError(webuiPluginFailureTextFrom(cause)))
      .finally(() => setBusy(false));
  }, [open]);

  const save = async (input: {
    readonly enabled?: boolean;
    readonly resetDismissed?: boolean;
  }): Promise<void> => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      setSettings(read(await onSave(input)));
      setNotice(input.resetDismissed ? "已重置忽略列表。" : "推荐设置已保存。");
    } catch (cause) {
      setError(webuiPluginFailureTextFrom(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <WebuiDialog
      id="plugin-recommendation-settings-dialog"
      open={open}
      title="插件推荐"
      description="在对话中推荐适合当前任务的官方插件。"
      onClose={onClose}
      dismissOnEscape={!busy}
      width="standard"
      portalTarget={portalTarget}
      footer={
        <WebuiButton variant="secondary" size="dialog" onClick={onClose} disabled={busy}>
          关闭
        </WebuiButton>
      }
    >
      <p className="webui-plugin-recommendation-state">
        {settings?.enabled === false ? "插件推荐已关闭。" : "插件推荐已开启。"}
      </p>
      <p className="webui-plugin-recommendation-state">
        已忽略 {settings?.dismissedPlugins.length ?? 0} 个插件。
      </p>
      {error ? (
        <FeedbackLiveRegion politeness="assertive" className="webui-plugin-recommendation-error">
          {error}
        </FeedbackLiveRegion>
      ) : null}
      {notice ? (
        <FeedbackLiveRegion className="webui-plugin-recommendation-notice">
          {notice}
        </FeedbackLiveRegion>
      ) : null}
      <div className="webui-plugin-recommendation-actions">
        <WebuiButton
          variant="secondary"
          size="compact"
          disabled={busy || !settings}
          onClick={() => void save({ enabled: settings?.enabled === false })}
        >
          {settings?.enabled === false ? "开启插件推荐" : "关闭插件推荐"}
        </WebuiButton>
        <WebuiButton
          variant="secondary"
          size="compact"
          disabled={busy || !settings || settings.dismissedPlugins.length === 0}
          onClick={() => void save({ resetDismissed: true })}
        >
          重置忽略列表
        </WebuiButton>
      </div>
    </WebuiDialog>
  );
}
