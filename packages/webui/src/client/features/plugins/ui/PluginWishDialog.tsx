// The "许愿新插件" dialog (Desktop's plugin_wish feedback variant).
//
// The form only collects the wish text; submission goes through the runtime's
// feedback ticket client, so the dialog says what happened and keeps the draft
// when the request fails.

import { useEffect, useRef, useState, type ClipboardEvent, type ReactElement } from "react";
import { useWebuiBrowserCapabilities } from "../../../bindings/browser-capabilities.js";
import { WebuiButton } from "../../../ui/button.js";
import { WebuiDialog } from "../../../ui/dialog.js";
import { FeedbackLiveRegion } from "../../../ui/feedback.js";
import { webuiPluginFailureTextFrom } from "../../../projection/common/plugin-failure-text.js";
import {
  PLUGIN_FEEDBACK_ATTACHMENT_LIMIT,
  PLUGIN_FEEDBACK_ATTACHMENT_MAX_BYTES,
  PLUGIN_FEEDBACK_ATTACHMENT_MIME_TYPES,
  isPluginFeedbackAttachmentMimeType,
} from "../../../../shared/plugin-management.js";

const MAX_DESCRIPTION_LENGTH = 2000;
const MAX_ATTACHMENT_SIZE_MIB = PLUGIN_FEEDBACK_ATTACHMENT_MAX_BYTES / (1024 * 1024);
const ATTACHMENT_ERROR = `最多添加 ${PLUGIN_FEEDBACK_ATTACHMENT_LIMIT} 张 PNG、JPEG、GIF 或 WebP 图片，每张不超过 ${MAX_ATTACHMENT_SIZE_MIB} MiB。`;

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
export function PluginFeedbackDialog({
  target,
  onSubmit,
  onClose,
}: {
  readonly target: { readonly name: string; readonly displayName: string } | null;
  readonly onSubmit: (description: string, contact: string, attachments: readonly File[]) => Promise<unknown>;
  readonly onClose: () => void;
}): ReactElement {
  const { dom } = useWebuiBrowserCapabilities();
  const [description, setDescription] = useState("");
  const [contact, setContact] = useState("");
  const [attachments, setAttachments] = useState<readonly File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  // Desktop keeps an unsent report-issue draft per plugin (module 33958,
  // `plugin_feedback:${pluginName}`), saving it on cancel and restoring it on
  // reopen; only a successful submit clears it.
  const draftsRef = useRef(
    new Map<
      string,
      { readonly description: string; readonly contact: string; readonly attachments: readonly File[] }
    >(),
  );
  const openNameRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    const nextName = target?.name;
    const previousName = openNameRef.current;
    if (nextName === previousName) return;
    if (previousName) {
      draftsRef.current.set(previousName, { description, contact, attachments });
    }
    if (nextName) {
      const draft = draftsRef.current.get(nextName);
      setDescription(draft?.description ?? "");
      setContact(draft?.contact ?? "");
      setAttachments(draft?.attachments ?? []);
    }
    setError("");
    setSuccess("");
    openNameRef.current = nextName;
  }, [target?.name]);

  const addAttachments = (files: readonly File[]): void => {
    if (busy || files.length === 0) return;
    const invalid =
      attachments.length + files.length > PLUGIN_FEEDBACK_ATTACHMENT_LIMIT ||
      files.some(
        (file) =>
          !isPluginFeedbackAttachmentMimeType(file.type) ||
          file.size === 0 ||
          file.size > PLUGIN_FEEDBACK_ATTACHMENT_MAX_BYTES,
      );
    if (invalid) {
      setError(ATTACHMENT_ERROR);
      return;
    }
    setAttachments((current) => [...current, ...files]);
    setError("");
    setSuccess("");
  };

  const pasteImages = (event: ClipboardEvent<HTMLElement>): void => {
    const images = Array.from(event.clipboardData.files).filter((file) =>
      file.type.startsWith("image/"),
    );
    if (images.length === 0) return;
    event.preventDefault();
    addAttachments(images);
  };

  const submit = async (): Promise<void> => {
    if (busy || !description.trim()) return;
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      await onSubmit(description.trim(), contact.trim(), attachments);
      setDescription("");
      setContact("");
      setAttachments([]);
      if (target?.name) draftsRef.current.delete(target.name);
      setSuccess("问题已提交，感谢反馈。");
    } catch {
      setError("提交失败，请检查登录状态或稍后重试。你的内容仍在这里。");
    } finally {
      setBusy(false);
    }
  };

  return (
    <WebuiDialog
      id="plugin-feedback-dialog"
      parentLayerId="plugin-detail-dialog"
      open={target !== null}
      title={`报告问题：${target?.displayName ?? ""}`}
      onClose={() => {
        if (!busy) onClose();
      }}
      dismissOnEscape={!busy}
      width="standard"
      portalTarget={dom.portalTarget()}
      footer={
        <>
          <WebuiButton variant="secondary" size="dialog" disabled={busy} onClick={onClose}>
            取消
          </WebuiButton>
          <WebuiButton
            variant="primary"
            size="dialog"
            disabled={busy || !description.trim()}
            onClick={() => {
              void submit();
            }}
          >
            {busy ? "提交中…" : "提交"}
          </WebuiButton>
        </>
      }
    >
      <label className="webui-plugin-wish-field">
        <span>问题描述（必填）</span>
        <textarea
          className="webui-plugin-wish-textarea"
          rows={5}
          maxLength={1000}
          value={description}
          onPaste={pasteImages}
          onChange={(event) => {
            setDescription(event.target.value);
            setError("");
            setSuccess("");
          }}
        />
      </label>
      <label className="webui-plugin-wish-field">
        <span>联系方式（选填）</span>
        <input
          value={contact}
          onChange={(event) => setContact(event.target.value)}
        />
      </label>
      <div onPaste={pasteImages}>
        <label>
          添加截图（可粘贴图片）
          <input
            type="file"
            accept={PLUGIN_FEEDBACK_ATTACHMENT_MIME_TYPES.join(",")}
            multiple
            disabled={busy || attachments.length >= PLUGIN_FEEDBACK_ATTACHMENT_LIMIT}
            onChange={(event) => {
              const input = event.currentTarget;
              addAttachments(Array.from(input.files ?? []));
              input.value = "";
            }}
          />
        </label>
        <ul>
          {attachments.map((file, index) => (
            <li key={`${file.name}-${index}`}>
              {file.name}{" "}
              <WebuiButton
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  setAttachments((current) => current.filter((_, itemIndex) => itemIndex !== index))
                }
              >
                移除
              </WebuiButton>
            </li>
          ))}
        </ul>
      </div>
      <p className="webui-plugin-wish-tip">仅在提交时上传所选截图，不包含会话或诊断日志。</p>
      {error || success ? (
        <FeedbackLiveRegion politeness={error ? "assertive" : "polite"}>
          {error || success}
        </FeedbackLiveRegion>
      ) : null}
    </WebuiDialog>
  );
}
