// The two suggestion preferences in Settings → General.
//
// Desktop keeps them as two independent switches with their own copies:
// 下一句建议 (Beta) and 轻应用创建建议. The Mini App switch is an account
// preference saved on this machine; the next-message switch persists in the
// runtime config. Each answers with its effective value after a write.

import { useCallback, useEffect, useState, type ReactElement } from "react";
import { ToggleSwitch } from "../../../ui/ToggleSwitch.js";
import { FeedbackError } from "../../../ui/feedback.js";
import {
  SettingsDivider,
  SettingsRow,
  SettingsSection,
} from "../../../ui/settings-layout.js";

export interface SuggestionPreferencesSectionProps {
  readonly getPromptSuggestionEnabled?: () => Promise<boolean>;
  readonly setPromptSuggestionEnabled?: (request: {
    readonly enabled: boolean;
  }) => Promise<boolean>;
  readonly getMiniAppSuggestionEnabled?: () => Promise<boolean>;
  readonly setMiniAppSuggestionEnabled?: (request: {
    readonly enabled: boolean;
  }) => Promise<boolean>;
}

export function SuggestionPreferencesSection({
  getPromptSuggestionEnabled,
  setPromptSuggestionEnabled,
  getMiniAppSuggestionEnabled,
  setMiniAppSuggestionEnabled,
}: SuggestionPreferencesSectionProps): ReactElement {
  const [promptEnabled, setPromptEnabled] = useState<boolean>();
  const [promptBusy, setPromptBusy] = useState(false);
  const [promptError, setPromptError] = useState<string>();
  const [miniAppEnabled, setMiniAppEnabled] = useState<boolean>();
  const [miniAppBusy, setMiniAppBusy] = useState(false);
  const [miniAppError, setMiniAppError] = useState<string>();

  useEffect(() => {
    if (!getPromptSuggestionEnabled) return;
    let cancelled = false;
    void getPromptSuggestionEnabled()
      .then((value) => {
        if (!cancelled && typeof value === "boolean") setPromptEnabled(value);
      })
      .catch((cause: unknown) => {
        if (!cancelled)
          setPromptError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => {
      cancelled = true;
    };
  }, [getPromptSuggestionEnabled]);

  useEffect(() => {
    if (!getMiniAppSuggestionEnabled) return;
    let cancelled = false;
    void getMiniAppSuggestionEnabled()
      .then((value) => {
        if (!cancelled && typeof value === "boolean") setMiniAppEnabled(value);
      })
      .catch((cause: unknown) => {
        if (!cancelled)
          setMiniAppError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => {
      cancelled = true;
    };
  }, [getMiniAppSuggestionEnabled]);

  const togglePrompt = useCallback(
    async (enabled: boolean) => {
      if (!setPromptSuggestionEnabled || promptBusy) return;
      setPromptBusy(true);
      setPromptError(undefined);
      const previous = promptEnabled;
      setPromptEnabled(enabled);
      try {
        const next = await setPromptSuggestionEnabled({ enabled });
        if (typeof next === "boolean") setPromptEnabled(next);
      } catch (cause: unknown) {
        setPromptEnabled(previous);
        setPromptError(
          cause instanceof Error ? cause.message : "保存失败，请重试",
        );
      } finally {
        setPromptBusy(false);
      }
    },
    [promptBusy, promptEnabled, setPromptSuggestionEnabled],
  );

  const toggleMiniApp = useCallback(
    async (enabled: boolean) => {
      if (!setMiniAppSuggestionEnabled || miniAppBusy) return;
      setMiniAppBusy(true);
      setMiniAppError(undefined);
      const previous = miniAppEnabled;
      setMiniAppEnabled(enabled);
      try {
        const next = await setMiniAppSuggestionEnabled({ enabled });
        if (typeof next === "boolean") setMiniAppEnabled(next);
      } catch (cause: unknown) {
        setMiniAppEnabled(previous);
        setMiniAppError(
          cause instanceof Error ? cause.message : "保存失败，请重试",
        );
      } finally {
        setMiniAppBusy(false);
      }
    },
    [miniAppBusy, miniAppEnabled, setMiniAppSuggestionEnabled],
  );

  return (
    <SettingsSection title="偏好" testId="suggestion-preferences-section">
      <SettingsRow
        title="下一句建议（Beta）"
        description="回复结束后，在输入框中给出一句可以接着发送的建议，按 Tab、→、Enter 或点击建议后的“Tab 填入”即可填入。会额外消耗少量额度。"
        testId="prompt-suggestion-switch-row"
      >
        <ToggleSwitch
          checked={promptEnabled === true}
          label="下一句建议"
          testId="prompt-suggestion-switch"
          disabled={
            promptBusy ||
            promptEnabled === undefined ||
            !getPromptSuggestionEnabled ||
            !setPromptSuggestionEnabled
          }
          onChange={(checked) => void togglePrompt(checked)}
        />
      </SettingsRow>
      {!getPromptSuggestionEnabled || !setPromptSuggestionEnabled ? (
        <p
          data-testid="prompt-suggestion-settings-unavailable"
          className="webui-settings-error"
        >
          当前运行时不支持下一句建议开关。
        </p>
      ) : null}
      {promptError ? (
        <FeedbackError
          message={promptError}
          testId="prompt-suggestion-settings-error"
          className="webui-settings-error"
        />
      ) : null}
      <SettingsDivider />
      <SettingsRow
        title="轻应用创建建议"
        description="任务结束后，在对应回复下推荐适合做成轻应用的方案。不影响轻应用页中的推荐和手动创建。此开关按当前登录账号保存，只在这台机器上生效。"
        testId="miniapp-suggestion-switch-row"
      >
        <ToggleSwitch
          checked={miniAppEnabled === true}
          label="轻应用创建建议"
          testId="miniapp-suggestion-switch"
          disabled={
            miniAppBusy ||
            miniAppEnabled === undefined ||
            !getMiniAppSuggestionEnabled ||
            !setMiniAppSuggestionEnabled
          }
          onChange={(checked) => void toggleMiniApp(checked)}
        />
      </SettingsRow>
      {!getMiniAppSuggestionEnabled || !setMiniAppSuggestionEnabled ? (
        <p
          data-testid="miniapp-suggestion-settings-unavailable"
          className="webui-settings-error"
        >
          当前运行时不支持轻应用创建建议开关。
        </p>
      ) : null}
      {miniAppError ? (
        <FeedbackError
          message={miniAppError}
          testId="miniapp-suggestion-settings-error"
          className="webui-settings-error"
        />
      ) : null}
    </SettingsSection>
  );
}
