// The session banner for MCP servers that need authorization.
//
// The runtime publishes `mcp.auth_required` when a turn or tool hits one; the
// application's event route keeps the notice list, and this surface renders it
// where the conversation is. "授权" starts the same attempt the plugin manager
// starts; project and Plugin servers are listed here because only the project
// scope names a session, which the plugin manager cannot see.

import { useEffect, type ReactElement } from "react";

import { WebuiButton } from "../../../ui/button.js";
import { useWebuiToast } from "../../../ui/toast.js";
import { useWebuiPluginWorkflows } from "../../../bindings/use-query-state.js";
import {
  useWebuiMcpAuthAttention,
  useWebuiMcpAuthController,
  webuiMcpAuthNoticeLabel,
  webuiMcpAuthNoticeServer,
} from "../bindings/use-mcp-auth.js";
import { webuiMcpAuthTargetKey } from "../application/mcp-auth-attention.js";
import { McpAuthDialog } from "./McpAuthDialog.public.js";

export interface McpAuthNoticeProps {
  readonly sessionId?: string;
  /** The selected session's workspace: project bindings need both to be read. */
  readonly workspaceRoot?: string;
}

export function McpAuthNotice({
  sessionId,
  workspaceRoot,
}: McpAuthNoticeProps): ReactElement | null {
  const workflows = useWebuiPluginWorkflows();
  const attention = useWebuiMcpAuthAttention();
  const toast = useWebuiToast();
  const { controller, state } = useWebuiMcpAuthController({
    onAuthorized: (target) => {
      attention.forget(target);
      toast.success("MCP 授权已完成");
      void workflows?.reload();
    },
  });

  // Re-read the authoritative states when the session changes or the page
  // loads: a turn that asked for authorization before this mount must still
  // show its banner, and a reload must not lose it.
  useEffect(() => {
    if (!workflows || !sessionId) return;
    let cancelled = false;
    void workflows
      .listMcpAuthStates({
        sessionId,
        ...(workspaceRoot ? { workspaceRoot } : {}),
      })
      .then((result) => {
        if (cancelled) return;
        const states = (result as { states?: unknown }).states;
        if (Array.isArray(states)) {
          attention.applyStates(
            states as Parameters<typeof attention.applyStates>[0],
            sessionId,
          );
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // The attention methods are stable per application instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workflows, sessionId, workspaceRoot]);

  const notices = attention.notices.filter(
    (notice) => notice.sessionId === undefined || notice.sessionId === sessionId,
  );
  if (notices.length === 0 && state.phase === "idle") return null;
  return (
    <>
      {notices.length > 0 ? (
        <section className="webui-mcp-auth-notice" aria-label="需要授权的 MCP 服务">
          <div className="webui-mcp-auth-notice-copy">
            <strong>MCP 服务需要授权</strong>
            <span>授权后才能继续使用相关工具。</span>
          </div>
          <ul>
            {notices.map((notice) => (
              <li key={webuiMcpAuthTargetKey(notice.target)}>
                <span className="webui-mcp-auth-notice-server">
                  {webuiMcpAuthNoticeServer(notice)}
                </span>
                <span className="webui-mcp-auth-notice-state">
                  {webuiMcpAuthNoticeLabel(notice)}
                </span>
                <WebuiButton
                  variant="secondary"
                  size="compact"
                  onClick={() => {
                    controller?.authorize(notice.target, sessionId);
                  }}
                >
                  授权
                </WebuiButton>
                <WebuiButton
                  variant="quiet-secondary"
                  size="compact"
                  onClick={() => attention.forget(notice.target)}
                >
                  忽略
                </WebuiButton>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <McpAuthDialog
        id="session-mcp-auth-dialog"
        state={state}
        onConfirm={() => controller?.confirm()}
        onCancel={() => {
          void controller?.cancel();
        }}
        onComplete={(callbackUrl) => {
          void controller?.complete(callbackUrl);
        }}
        onRetry={() => controller?.retry()}
      />
    </>
  );
}
