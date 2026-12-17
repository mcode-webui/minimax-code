// The MCP authorization dialog, shared by the plugin manager and the session notice.
//
// It renders the controller's state: the source confirmation a `confirm`-trust
// server requires, the wait for a loopback callback, the paste path for a remote
// WebUI, and the failure with retry. It owns only the pasted text.

import { useEffect, useState, type ReactElement } from "react";

import { useWebuiToast } from "../../../ui/toast.js";
import { WebuiButton } from "../../../ui/button.js";
import { WebuiDialog } from "../../../ui/dialog.js";
import { WebuiField, WebuiTextInput } from "../../../ui/field.js";
import { useWebuiBrowserCapabilities } from "../../../bindings/browser-capabilities.js";
import { FeedbackBusy } from "../../../ui/feedback.js";
import type { WebuiMcpAuthFlowState } from "../application/mcp-auth-controller.js";

export interface McpAuthDialogProps {
  /** Unique per mounted surface: the plugin manager and the session notice own one each. */
  readonly id?: string;
  readonly state: WebuiMcpAuthFlowState;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  readonly onComplete: (callbackUrl: string) => void;
  readonly onRetry: () => void;
}

export function McpAuthDialog({
  id = "plugin-mcp-auth-dialog",
  state,
  onConfirm,
  onCancel,
  onComplete,
  onRetry,
}: McpAuthDialogProps): ReactElement {
  const toast = useWebuiToast();
  const { dom } = useWebuiBrowserCapabilities();
  const portalTarget = dom.portalTarget();
  const [callbackUrl, setCallbackUrl] = useState("");
  useEffect(() => {
    setCallbackUrl("");
  }, [state.attemptId, state.phase]);
  const open = state.phase !== "idle";
  const busy = state.phase === "starting";
  const copy = (): void => {
    if (!state.authUrl || typeof navigator === "undefined" || !navigator.clipboard) {
      toast.error("当前浏览器无法复制，请手动选中地址。");
      return;
    }
    void navigator.clipboard
      .writeText(state.authUrl)
      .then(() => toast.success("授权地址已复制"))
      .catch(() => toast.error("复制失败，请手动选中地址。"));
  };
  return (
    <WebuiDialog
      id={id}
      open={open}
      title={state.phase === "confirming" ? "确认授权来源" : "MCP 授权"}
      description={
        state.phase === "confirming"
          ? "这个服务器的来源需要你确认后才会打开登录页。"
          : "在浏览器完成授权后会自动继续；远程访问时也可以粘贴回调地址。"
      }
      onClose={onCancel}
      dismissOnEscape={!busy}
      width="standard"
      portalTarget={portalTarget}
      footer={
        state.phase === "confirming" ? (
          <>
            <WebuiButton variant="secondary" size="dialog" onClick={onCancel}>
              取消
            </WebuiButton>
            <WebuiButton variant="primary" size="dialog" onClick={onConfirm}>
              继续授权
            </WebuiButton>
          </>
        ) : state.phase === "failed" ? (
          <>
            <WebuiButton variant="secondary" size="dialog" onClick={onCancel}>
              关闭
            </WebuiButton>
            <WebuiButton variant="primary" size="dialog" onClick={onRetry}>
              重试授权
            </WebuiButton>
          </>
        ) : (
          <>
            <WebuiButton variant="secondary" size="dialog" onClick={onCancel} disabled={busy}>
              取消授权
            </WebuiButton>
            <WebuiButton
              variant="primary"
              size="dialog"
              disabled={!callbackUrl.trim()}
              onClick={() => onComplete(callbackUrl)}
            >
              完成授权
            </WebuiButton>
          </>
        )
      }
    >
      <div className="webui-mcp-auth-dialog">
        {state.phase === "confirming" && state.confirmation ? (
          <dl className="webui-mcp-auth-source">
            <dt>来源</dt>
            <dd>{state.confirmation.sourceLabel}</dd>
            <dt>服务器</dt>
            <dd>{state.confirmation.serverOrigin}</dd>
            <dt>签发者</dt>
            <dd>{state.confirmation.issuer}</dd>
            <dt>客户端</dt>
            <dd>{state.confirmation.clientId}</dd>
            {state.confirmation.authorizationHost ? (
              <>
                <dt>授权域名</dt>
                <dd>{state.confirmation.authorizationHost}</dd>
              </>
            ) : null}
          </dl>
        ) : null}
        {state.phase === "starting" ? <FeedbackBusy label="正在准备授权" /> : null}
        {state.phase === "waiting" || state.phase === "starting" ? (
          <>
            <p>正在等待浏览器完成授权。授权完成后会自动关闭并刷新。</p>
            {state.authUrl ? (
              <p className="webui-mcp-auth-url">
                <a href={state.authUrl} target="_blank" rel="noopener noreferrer">
                  打开授权页面
                </a>
                <WebuiButton variant="secondary" size="compact" onClick={copy}>
                  复制地址
                </WebuiButton>
              </p>
            ) : null}
            {state.popupBlocked ? (
              <p className="webui-mcp-auth-error">
                浏览器拦截了授权窗口，请点上方链接，或复制地址到新标签页打开。
              </p>
            ) : null}
            <WebuiField
              className="wide"
              label="回调地址（远程访问时粘贴）"
              control={(props) => (
                <WebuiTextInput
                  {...props}
                  value={callbackUrl}
                  onChange={(event) => setCallbackUrl(event.currentTarget.value)}
                  placeholder="http://127.0.0.1:.../callback?code=..."
                />
              )}
            />
          </>
        ) : null}
        {state.phase === "failed" ? (
          <p className="webui-mcp-auth-error">{state.errorText ?? "授权失败，请重试。"}</p>
        ) : null}
        {state.phase === "waiting" && state.errorText ? (
          <p className="webui-mcp-auth-error">{state.errorText}</p>
        ) : null}
      </div>
    </WebuiDialog>
  );
}
