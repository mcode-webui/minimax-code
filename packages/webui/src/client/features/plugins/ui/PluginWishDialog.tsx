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
/** Submit only through the explicit button, never on dismissal. */
export function PluginFeedbackDialog({ target, onSubmit, onClose }: {
  readonly target: { readonly name: string; readonly displayName: string } | null;
  readonly onSubmit: (description: string, contact: string) => Promise<unknown>;
  readonly onClose: () => void;
}): ReactElement {
  const { dom } = useWebuiBrowserCapabilities();
  const [description, setDescription] = useState("");
  const [contact, setContact] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  useEffect(() => { setDescription(""); setContact(""); setError(""); setSuccess(""); }, [target?.name]);
  const submit = async (): Promise<void> => {
    if (busy || !description.trim()) return;
    setBusy(true); setError(""); setSuccess("");
    try {
      await onSubmit(description.trim(), contact.trim());
      setDescription(""); setContact(""); setSuccess("问题已提交，感谢反馈。");
    } catch { setError("提交失败，请检查登录状态或稍后重试。你的内容仍在这里。"); }
    finally { setBusy(false); }
  };
  return <WebuiDialog id="plugin-feedback-dialog" parentLayerId="plugin-detail-dialog" open={target !== null}
    title={`报告问题：${target?.displayName ?? ""}`} onClose={() => { if (!busy) onClose(); }}
    dismissOnEscape={!busy} width="standard" portalTarget={dom.portalTarget()}
    footer={<><WebuiButton variant="secondary" size="dialog" disabled={busy} onClick={onClose}>取消</WebuiButton>
      <WebuiButton variant="primary" size="dialog" disabled={busy || !description.trim()} onClick={() => { void submit(); }}>{busy ? "提交中…" : "提交"}</WebuiButton></>}>
    <label className="webui-plugin-wish-field"><span>问题描述（必填）</span>
      <textarea className="webui-plugin-wish-textarea" rows={5} maxLength={1000} value={description} onChange={(event) => { setDescription(event.target.value); setError(""); setSuccess(""); }} />
    </label>
    <label className="webui-plugin-wish-field"><span>联系方式（选填）</span>
      <input value={contact} onChange={(event) => setContact(event.target.value)} />
    </label>
    <p className="webui-plugin-wish-tip">仅提交上述内容与插件名称，不包含截图、会话或诊断日志。</p>
    {error || success ? <FeedbackLiveRegion politeness={error ? "assertive" : "polite"}>{error || success}</FeedbackLiveRegion> : null}
  </WebuiDialog>;
}
