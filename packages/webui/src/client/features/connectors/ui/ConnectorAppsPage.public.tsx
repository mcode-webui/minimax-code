// The 应用 page: connected Connector applications, read-only.
//
// This is Desktop's `app` tab, whose rows are Connector providers rather than
// Mini Apps. Every row states what the cloud answered and nothing more: an
// answer that omitted the status reads 状态未知, and a failed read is shown as a
// failed read with a retry instead of as an empty account. A host without the
// Connector capability says so instead of rendering an empty account too.
//
// The row's detail is the shared read-only modal; the write half (connect /
// disconnect / credential submission) waits for the OAuth completion contract
// to be verified against the cloud.

import { useEffect, useState, type ReactElement } from "react";
import { PLUGIN_APP_CONTROL_LABELS } from "@mavis/shared/questionnaire";
import { WebuiButton } from "../../../ui/button.js";
import { FeedbackEmpty, FeedbackError, FeedbackSkeleton } from "../../../ui/feedback.js";
import {
  PluginRow,
  PluginRowActions,
  PluginRowCopy,
  PluginRowIcon,
  PluginRowList,
} from "../../plugins/ui/PluginRow.public.js";
import {
  useWebuiConnectorWorkflows,
  useWebuiConnectorWorkflowsState,
} from "../bindings/use-connectors.js";
import {
  connectorConnectionTimes,
  connectorWaitingCopy,
  readConnectorAppStatus,
  readConnectorSourceStatusView,
  type ConnectorStatusView,
} from "../projection/connector-view.public.js";
import type { ConnectorAppRow, ConnectorWriteState } from "../contracts/connector-port.js";
import { WebuiConnectorAppDetailDialog } from "./ConnectorAppDetailDialog.public.js";

export function WebuiConnectorAppsPage({
  query,
  onBrowsePlugins,
}: {
  readonly query: string;
  /** Switch to the plugin list, where a plugin detail exposes its App connect control. */
  readonly onBrowsePlugins?: () => void;
}): ReactElement {
  const workflows = useWebuiConnectorWorkflows();
  const snapshot = useWebuiConnectorWorkflowsState();
  const [selectedProvider, setSelectedProvider] = useState<string>();
  const keyword = query.trim();
  // No provider (SSR, a unit test on the view alone) or a host without the
  // capability is "not wired", never an empty account. The effect only runs
  // when an owner exists.
  useEffect(() => {
    if (!workflows) return;
    void workflows.loadApps({ keyword });
  }, [workflows, keyword]);

  const listing = snapshot.listing;
  const write = snapshot.write;
  const unavailable =
    !workflows || !workflows.canRead || listing.state === "unavailable";

  return (
    <section className="webui-connector-apps" data-testid="connector-apps-page" aria-label="应用">
      {write.state === "failed" && write.error ? (
        <FeedbackError
          testId="connector-app-write-error"
          message={write.error}
          action={
            <WebuiButton
              variant="outline-secondary"
              size="compact"
              onClick={() => workflows?.clearWrite()}
            >
              关闭
            </WebuiButton>
          }
        />
      ) : null}
      {write.state === "succeeded" && write.notice ? (
        <p className="webui-connector-write-note" data-testid="connector-app-write-notice">
          {write.notice}
        </p>
      ) : null}
      {unavailable ? (
        <FeedbackEmpty
          testId="connector-apps-unavailable"
          title="应用连接能力未接入"
          description="当前运行时没有提供连接器读取接口。"
        />
      ) : listing.state === "idle" || listing.state === "loading" ? (
        <FeedbackSkeleton rows={6} testId="connector-apps-skeleton" />
      ) : listing.state === "error" ? (
        <FeedbackError
          testId="connector-apps-error"
          message={listing.error ?? "应用列表读取失败"}
          action={
            <WebuiButton
              variant="outline-secondary"
              size="compact"
              onClick={() => void workflows?.loadApps({ keyword })}
            >
              重试
            </WebuiButton>
          }
        />
      ) : listing.apps.length === 0 ? (
        <FeedbackEmpty
          testId="connector-apps-empty"
          title="暂无已连接的应用"
          description="在应用或插件中使用连接功能后，授权状态会显示在这里。"
          action={
            onBrowsePlugins ? (
              <WebuiButton
                variant="outline-secondary"
                size="compact"
                data-testid="connector-apps-browse-plugins"
                onClick={onBrowsePlugins}
              >
                去插件页连接应用
              </WebuiButton>
            ) : undefined
          }
        />
      ) : (
        <PluginRowList>
          {listing.apps.map((app) => (
            <ConnectorAppListRow
              key={app.provider}
              app={app}
              status={readConnectorSourceStatusView(app.provider, snapshot) ?? readConnectorAppStatus(app)}
              writeState={write}
              onOpen={() => setSelectedProvider(app.provider)}
              onConnect={() =>
                void workflows?.beginConnect({
                  provider: app.provider,
                  origin: "management",
                  appDisplayName: app.displayName ?? app.provider,
                })
              }
              onDisconnect={() => void workflows?.disconnect(app.provider)}
            />
          ))}
        </PluginRowList>
      )}
      <WebuiConnectorAppDetailDialog
        provider={selectedProvider}
        open={selectedProvider !== undefined}
        onClose={() => setSelectedProvider(undefined)}
      />
    </section>
  );
}

function ConnectorAppListRow({
  app,
  status,
  writeState,
  onOpen,
  onConnect,
  onDisconnect,
}: {
  readonly app: ConnectorAppRow;
  readonly status: ConnectorStatusView;
  readonly writeState: ConnectorWriteState;
  readonly onOpen: () => void;
  readonly onConnect: () => void;
  readonly onDisconnect: () => void;
}): ReactElement {
  const name = app.displayName ?? app.provider;
  const description =
    app.description ??
    app.connection?.statusReason ??
    "云端没有提供该应用的说明。";
  const busy =
    writeState.provider === app.provider &&
    (writeState.state === "connecting" ||
      writeState.state === "polling" ||
      writeState.state === "disconnecting");
  const connectedish =
    status.key === "connected" ||
    status.key === "needs_reconnect" ||
    status.key === "error";
  // The row's controls follow the effective status so a stale write-settled
  // snapshot cannot keep 断开连接 on a 待连接 row.
  const canDisconnect = connectedish && app.actions?.canDisconnect !== false;
  const canConnect =
    status.key === "disconnected" ||
    (status.key !== "connected" && app.actions?.canConnect !== false);
  const connectDisabled =
    status.key !== "disconnected" && app.actions?.canConnect === false;
  const connectLabel =
    status.key === "needs_reconnect" || status.key === "error"
      ? PLUGIN_APP_CONTROL_LABELS.reconnect
      : PLUGIN_APP_CONTROL_LABELS.connect;
  return (
    <PluginRow hoverable>
      <PluginRowIcon>
        {app.logoUrl ? (
          <>
            <img
              src={app.logoUrl}
              alt=""
              loading="lazy"
              onError={(event) => {
                event.currentTarget.hidden = true;
                event.currentTarget.nextElementSibling?.removeAttribute("hidden");
              }}
            />
            <span hidden>▦</span>
          </>
        ) : (
          "▦"
        )}
      </PluginRowIcon>
      <PluginRowCopy>
        <h2>{name}</h2>
        <p>{description}</p>
        {status.key === "connected"
          ? connectorConnectionTimes(app.connection).map((time) => (
              <p key={time.label}>{time.label}：{time.value}{time.expired ? "（已过期）" : ""}</p>
            ))
          : null}
      </PluginRowCopy>
      <PluginRowActions className="webui-plugin-row-action">
        <span
          className="webui-plugin-detail-status"
          data-app-status={status.key}
          data-testid="connector-app-status"
          title={status.detail}
        >
          {status.label}
        </span>
        {busy ? (
          <span className="webui-connector-write-note" data-testid="connector-app-write-busy">
            {writeState.state === "connecting"
              ? PLUGIN_APP_CONTROL_LABELS.connecting
              : writeState.state === "polling"
                ? writeState.waiting
                  ? connectorWaitingCopy(writeState.waiting)
                  : PLUGIN_APP_CONTROL_LABELS.connecting
                : PLUGIN_APP_CONTROL_LABELS.disconnecting}
          </span>
        ) : (
          <>
            {canConnect ? (
              <WebuiButton
                variant="outline-secondary"
                size="compact"
                disabled={connectDisabled}
                title={app.actions?.disabledReason}
                onClick={onConnect}
              >
                {connectLabel}
              </WebuiButton>
            ) : null}
            {canDisconnect ? (
              <WebuiButton
                variant="outline-secondary"
                size="compact"
                disabled={app.actions?.canDisconnect === false}
                title={app.actions?.disabledReason}
                onClick={onDisconnect}
              >
                {PLUGIN_APP_CONTROL_LABELS.disconnect}
              </WebuiButton>
            ) : null}
          </>
        )}
        <WebuiButton variant="outline-secondary" size="compact" onClick={onOpen}>
          查看
        </WebuiButton>
      </PluginRowActions>
    </PluginRow>
  );
}
