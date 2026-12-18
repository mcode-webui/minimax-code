// One Connector application's read-only detail, shared by the 应用 page and the
// plugin detail's app row.
//
// Desktop opens the same modal from both places (`plugin-app-detail-modal`),
// and reads detail + status + tools for it. The three reads land independently:
// a failed tool read is shown as a failed tool read with a retry, never as an
// application that has no tools; a failed status read leaves the status 未知.
//
// The write half (connect / disconnect / credential form) is not here yet: it
// needs the OAuth completion contract verified against the cloud, so the modal
// states the surface is read-only instead of offering a command that cannot
// finish.

import { useEffect, type ReactElement } from "react";
import { PLUGIN_APP_CONTROL_LABELS } from "@mavis/shared/questionnaire";
import { useWebuiBrowserCapabilities } from "../../../bindings/browser-capabilities.js";
import { WebuiButton } from "../../../ui/button.js";
import { WebuiDialog } from "../../../ui/dialog.js";
import { FeedbackEmpty, FeedbackError, FeedbackSkeleton } from "../../../ui/feedback.js";
import { useWebuiToastError, useWebuiToastSuccess } from "../../../ui/toast.js";
import {
  useWebuiConnectorWorkflows,
  useWebuiConnectorWorkflowsState,
} from "../bindings/use-connectors.js";
import {
  connectorConnectionTimes,
  connectorWaitingCopy,
  connectorWriteStatusOverlay,
  readConnectorAppStatus,
  readConnectorStatusView,
  readConnectorToolsSection,
  type ConnectorStatusView,
} from "../projection/connector-view.public.js";
import type {
  ConnectorAppRow,
  ConnectorToolRow,
  ConnectorWriteState,
} from "../contracts/connector-port.js";

const AUTH_METHOD_LABELS: Readonly<Record<string, string>> = {
  oauth_mcp: "OAuth 授权",
  platform_managed: "平台托管",
  credential_mcp: "手动填写凭据",
};

/** Tools shown at once; the count note says how many were left out. */
const VISIBLE_TOOLS = 20;

export interface WebuiConnectorAppDetailDialogProps {
  readonly provider: string | undefined;
  readonly open: boolean;
  readonly onClose: () => void;
  /** Where the connect started: management (the 应用 page) or a plugin detail. */
  readonly origin?: "management" | "plugin";
  readonly pluginName?: string;
  readonly pluginDisplayName?: string;
  readonly appDisplayName?: string;
}

export function WebuiConnectorAppDetailDialog({
  provider,
  open,
  onClose,
  origin = "management",
  pluginName,
  pluginDisplayName,
  appDisplayName,
}: WebuiConnectorAppDetailDialogProps): ReactElement {
  const workflows = useWebuiConnectorWorkflows();
  const snapshot = useWebuiConnectorWorkflowsState();
  const { dom } = useWebuiBrowserCapabilities();
  const portalTarget = dom.portalTarget();
  useEffect(() => {
    if (!open || provider === undefined) return;
    void workflows?.openDetail(provider);
  }, [open, provider, workflows]);

  const detail =
    provider !== undefined && snapshot.detail?.provider === provider
      ? snapshot.detail
      : undefined;
  // The settled write is fresher than a detail snapshot that was read before
  // it settled (or re-read from a lagging cloud), so the dialog's status, time
  // rows and action derivation all follow this overlay.
  const writeOverlay =
    provider !== undefined ? connectorWriteStatusOverlay(provider, snapshot.write) : undefined;
  const overlayStatus = writeOverlay
    ? readConnectorStatusView(writeOverlay.status, writeOverlay.statusReason)
    : undefined;
  const unavailable = !workflows || !workflows.canRead;
  const close = (): void => {
    workflows?.closeDetail();
    onClose();
  };
  const retry = (): void => {
    if (provider !== undefined) void workflows?.openDetail(provider);
  };

  return (
    <WebuiDialog
      id="connector-app-detail-dialog"
      testId="connector-app-detail"
      portalTarget={portalTarget}
      open={open}
      loading={detail?.state === "loading"}
      width="standard"
      dismissOnEscape
      onClose={close}
      title={detail?.app?.displayName ?? provider ?? "应用详情"}
      description={
        detail?.app?.provider ? `连接器标识：${detail.app.provider}` : undefined
      }
      footer={
        <div className="webui-dialog-actions">
          <WebuiButton variant="secondary" onClick={close}>
            关闭
          </WebuiButton>
        </div>
      }
    >
      {unavailable || detail?.state === "unavailable" ? (
        <FeedbackEmpty
          testId="connector-app-detail-unavailable"
          title="应用连接能力未接入"
          description="当前运行时没有提供连接器读取接口。"
        />
      ) : detail?.state === "error" ? (
        <FeedbackError
          testId="connector-app-detail-error"
          message={detail.error ?? "应用详情读取失败"}
          action={
            <WebuiButton variant="outline-secondary" size="compact" onClick={retry}>
              重试
            </WebuiButton>
          }
        />
      ) : detail?.state === "ready" ? (
        <ConnectorAppDetailBody
          app={detail.app}
          tools={detail.tools}
          toolsState={detail.toolsState}
          toolsError={detail.toolsError}
          toolsErrorCode={detail.toolsErrorCode}
          status={overlayStatus ?? detail.status}
          write={snapshot.write}
          onRetryTools={retry}
          onConnect={() => {
            if (provider === undefined) return;
            void workflows?.beginConnect({
              provider,
              origin,
              appDisplayName: appDisplayName ?? detail.app?.displayName ?? provider,
              ...(pluginName ? { pluginName } : {}),
              ...(pluginDisplayName ? { pluginDisplayName } : {}),
            });
          }}
          onDisconnect={() => {
            if (provider !== undefined) void workflows?.disconnect(provider);
          }}
          onCancelWrite={() => workflows?.clearWrite()}
        />
      ) : null}
    </WebuiDialog>
  );
}

function ConnectorAppDetailBody({
  app,
  tools,
  toolsState,
  toolsError,
  toolsErrorCode,
  status,
  write,
  onRetryTools,
  onConnect,
  onDisconnect,
  onCancelWrite,
}: {
  readonly app: ConnectorAppRow | undefined;
  readonly tools: readonly ConnectorToolRow[];
  readonly toolsState: string;
  readonly toolsError?: string;
  readonly toolsErrorCode?: string;
  readonly status: ConnectorStatusView | undefined;
  readonly write: ConnectorWriteState;
  readonly onRetryTools: () => void;
  readonly onConnect: () => void;
  readonly onDisconnect: () => void;
  readonly onCancelWrite: () => void;
}): ReactElement {
  const statusView = status ?? readConnectorAppStatus(app ?? { provider: "" });
  const authLabel = app?.authType
    ? (AUTH_METHOD_LABELS[app.authType] ?? app.authType)
    : "未知";
  const shown = tools.slice(0, VISIBLE_TOOLS);
  const toolsSection = readConnectorToolsSection(toolsState, toolsErrorCode);
  const provider = app?.provider;
  const writeHere = provider !== undefined && write.provider === provider;
  const busy =
    writeHere &&
    (write.state === "connecting" ||
      write.state === "polling" ||
      write.state === "disconnecting");
  const connectedish =
    statusView.key === "connected" ||
    statusView.key === "needs_reconnect" ||
    statusView.key === "error";
  // Actions derive from the effective status: a pre-disconnect snapshot can
  // still carry canDisconnect/canConnect hints for the previous connection.
  const canDisconnect = connectedish && app?.actions?.canDisconnect !== false;
  const canConnect =
    statusView.key === "disconnected" ||
    (statusView.key !== "connected" && app?.actions?.canConnect !== false);
  const connectDisabled =
    statusView.key !== "disconnected" && app?.actions?.canConnect === false;
  const connectLabel =
    statusView.key === "needs_reconnect" || statusView.key === "error"
      ? PLUGIN_APP_CONTROL_LABELS.reconnect
      : PLUGIN_APP_CONTROL_LABELS.connect;
  useWebuiToastError(
    writeHere && write.state === "failed" && write.error ? write.error : undefined,
    { testId: "connector-app-write-error" },
  );
  useWebuiToastSuccess(
    writeHere && write.state === "succeeded" && write.notice ? write.notice : undefined,
    { testId: "connector-app-write-notice" },
  );
  return (
    <div className="webui-connector-detail">
      <section className="webui-connector-detail-section" aria-label="连接状态">
        <h3 className="webui-plugin-detail-section-title">连接状态</h3>
        <p data-testid="connector-app-detail-status" data-status={statusView.key}>
          {statusView.label}
        </p>
        <p className="webui-connector-detail-note">{statusView.detail}</p>
        {statusView.key === "connected"
          ? connectorConnectionTimes(app?.connection).map((time) => (
              <p key={time.label} className="webui-connector-detail-note">{time.label}：{time.value}{time.expired ? "（已过期）" : ""}</p>
            ))
          : null}
        {statusView.key !== "disconnected" && app?.connection?.statusReason ? (
          <p className="webui-connector-detail-note">{app.connection.statusReason}</p>
        ) : null}
        <div className="webui-connector-detail-actions">
          {busy ? (
            <>
              <span className="webui-connector-write-note" data-testid="connector-app-write-busy">
                {write.state === "connecting"
                  ? PLUGIN_APP_CONTROL_LABELS.connecting
                  : write.state === "polling"
                    ? write.waiting
                      ? connectorWaitingCopy(write.waiting)
                      : PLUGIN_APP_CONTROL_LABELS.connecting
                    : PLUGIN_APP_CONTROL_LABELS.disconnecting}
              </span>
              <WebuiButton variant="outline-secondary" size="compact" onClick={onCancelWrite}>
                取消
              </WebuiButton>
            </>
          ) : (
            <>
              {canConnect ? (
                <WebuiButton
                  variant="outline-secondary"
                  size="compact"
                  disabled={connectDisabled}
                  title={app?.actions?.disabledReason}
                  onClick={onConnect}
                >
                  {connectLabel}
                </WebuiButton>
              ) : null}
              {canDisconnect ? (
                <WebuiButton
                  variant="outline-secondary"
                  size="compact"
                  disabled={app?.actions?.canDisconnect === false}
                  title={app?.actions?.disabledReason}
                  onClick={onDisconnect}
                >
                  {PLUGIN_APP_CONTROL_LABELS.disconnect}
                </WebuiButton>
              ) : null}
            </>
          )}
        </div>
        {writeHere && write.state === "credential" ? (
          <p className="webui-connector-detail-note" data-testid="connector-app-write-credential">
            请在凭据对话框中填写该应用所需的凭证。
          </p>
        ) : null}
      </section>
      <section className="webui-connector-detail-section" aria-label="授权方式">
        <h3 className="webui-plugin-detail-section-title">授权方式</h3>
        <p>{authLabel}</p>
        {app?.credentialFieldCount ? (
          <p className="webui-connector-detail-note">
            该应用需要 {app.credentialFieldCount} 项凭据字段。
          </p>
        ) : null}
        {app?.permissions && app.permissions.length > 0 ? (
          <p className="webui-connector-detail-note">
            应用权限：{app.permissions.join("、")}
          </p>
        ) : null}
      </section>
      <section
        className="webui-connector-detail-section"
        aria-label="工具"
        data-testid="connector-app-detail-tools"
        data-tools-state={toolsState}
      >
        <h3 className="webui-plugin-detail-section-title">
          {toolsState === "error" ? "工具" : `工具 ${tools.length}`}
        </h3>
        {toolsSection.kind === "loading" ? (
          <FeedbackSkeleton rows={2} testId="connector-app-detail-tools-loading" />
        ) : toolsSection.kind === "requires-connect" ? (
          <p
            className="webui-connector-detail-note"
            data-testid="connector-app-detail-tools-requires-connect"
          >
            {toolsSection.message}
          </p>
        ) : toolsSection.kind === "error" ? (
          <FeedbackError
            testId="connector-app-detail-tools-error"
            layout="inline"
            message={toolsError ?? "工具列表读取失败"}
            action={
              <WebuiButton
                variant="outline-secondary"
                size="compact"
                onClick={onRetryTools}
              >
                重试
              </WebuiButton>
            }
          />
        ) : tools.length === 0 ? (
          <p className="webui-connector-detail-note">该应用没有报告可用的工具。</p>
        ) : (
          <>
            <ul className="webui-connector-detail-tools">
              {shown.map((tool) => (
                <li key={tool.name}>
                  <span className="webui-connector-detail-tool-name">
                    {tool.displayName ?? tool.name}
                  </span>
                  {tool.description ? (
                    <span className="webui-connector-detail-note">
                      {" "}
                      {tool.description}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
            {tools.length > shown.length ? (
              <p className="webui-connector-detail-note">
                仅显示前 {shown.length} 个工具，共 {tools.length} 个。
              </p>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}
