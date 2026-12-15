// The "许愿新插件" dialog (Desktop's plugin_wish feedback variant).
//
// The form only collects the wish text; submission goes through the runtime's
// feedback ticket client, so the dialog says what happened and keeps the draft
// when the request fails.

import { useEffect, useState, type ReactElement } from "react";
import { useWebuiBrowserCapabilities } from "../../../bindings/browser-capabilities.js";
import { WebuiButton } from "../../../ui/button.js";
import { WebuiDialog } from "../../../ui/dialog.js";
import { FeedbackLiveRegion } from "../../../ui/feedback.js";
import { webuiPluginFailureTextFrom } from "../../../projection/common/plugin-failure-text.js";

const MAX_DESCRIPTION_LENGTH = 2000;

export interface PluginWishDialogProps {
  readonly open: boolean;
  readonly onSubmit: (description: string) => Promise<unknown>;
  readonly onClose: () => void;
}

export function PluginWishDialog({ open, onSubmit, onClose }: PluginWishDialogProps): ReactElement {
  const { dom } = useWebuiBrowserCapabilities();
  const portalTarget = dom.portalTarget();
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    if (!open) {
      setDescription("");
      setBusy(false);
      setError("");
      setSuccess("");
    }
  }, [open]);

  const submit = async (): Promise<void> => {
    const text = description.trim();
    if (!text) {
      setError("请描述你想要的插件，以及它要完成的事情。");
      return;
    }
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      await onSubmit(text);
      setSuccess("已提交插件许愿，感谢反馈。");
      setDescription("");
    } catch (cause) {
      setError(webuiPluginFailureTextFrom(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <WebuiDialog
      id="plugin-wish-dialog"
      open={open}
      title="许愿新插件"
      description="告诉我们你希望有什么插件，以及现在是怎么处理的。"
      onClose={onClose}
      dismissOnEscape={!busy}
      width="standard"
      portalTarget={portalTarget}
      footer={
        <>
          <WebuiButton variant="secondary" size="dialog" onClick={onClose} disabled={busy}>
            关闭
          </WebuiButton>
          <WebuiButton
            variant="primary"
            size="dialog"
            disabled={busy || description.trim().length === 0}
            onClick={() => {
              void submit();
            }}
          >
            {busy ? "提交中…" : "提交许愿"}
          </WebuiButton>
        </>
      }
    >
      <label className="webui-plugin-wish-field">
        <span>希望的插件</span>
        <textarea
          className="webui-plugin-wish-textarea"
          value={description}
          maxLength={MAX_DESCRIPTION_LENGTH}
          rows={5}
          placeholder="例如：每天汇总我飞书群里的待办事项。现在我是一个个群手动看的。"
          onChange={(event) => {
            setDescription(event.target.value);
            if (error) setError("");
            if (success) setSuccess("");
          }}
        />
      </label>
      {error || success ? (
        <FeedbackLiveRegion
          className={`webui-plugin-wish-message${error ? " is-error" : ""}`}
          politeness={error ? "assertive" : "polite"}
        >
          {error || success}
        </FeedbackLiveRegion>
      ) : null}
      <p className="webui-plugin-wish-tip">你的描述只用于评估插件需求。</p>
    </WebuiDialog>
  );
}
