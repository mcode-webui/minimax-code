// The 应用 page: connected Connector applications, read-only.
//
// This is Desktop's `app` tab, whose rows are Connector providers rather than
// Mini Apps. Every row states what the cloud answered and nothing more: an
// answer that omitted the status reads 状态未知, and a failed read is shown as a
// failed read with a retry instead of as an empty account.
//
// The write half (connect / disconnect / credential submission) is not wired:
// it needs the OAuth completion surface and origin the cloud accepts, so the
// page says the surface is read-only rather than offering a button that cannot
// finish.

import { useEffect, useState, type ReactElement } from "react";
import { useWebuiBrowserCapabilities } from "../../../bindings/browser-capabilities.js";
import { WebuiButton } from "../../../ui/button.js";
import { FeedbackEmpty, FeedbackError, FeedbackSkeleton } from "../../../ui/feedback.js";
import { WebuiDialog } from "../../../ui/dialog.js";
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
  readConnectorAppStatus,
  type ConnectorStatusView,
} from "../projection/connector-view.js";
import type { ConnectorAppRow } from "../contracts/connector-port.js";

const AUTH_METHOD_LABELS: Readonly<Record<string, string>> = {
  oauth_mcp: "OAuth 授权",
  platform_managed: "平台托管",
  credential_mcp: "手动填写凭据",
};

export function WebuiConnectorAppsPage({
  query,
}: {
  readonly query: string;
}): ReactElement {
  const workflows = useWebuiConnectorWorkflows();
  const snapshot = useWebuiConnectorWorkflowsState();
  const { dom } = useWebuiBrowserCapabilities();
  const portalTarget = dom.portalTarget();
  const [selectedProvider, setSelectedProvider] = useState<string>();
  const keyword = query.trim();
  // The page is the owner of this read: the plugin catalogue's area switch only
  // mounts it, and it reloads when the search box's value changes.
  useEffect(() => {
    if (!workflows) return;
    void workflows.loadApps({ keyword });
  }, [workflows, keyword]);

  const listing = snapshot.listing;
  const detail = snapshot.detail;
  const detailOpen = selectedProvider !== undefined;

  const openDetail = (provider: string): void => {
    setSelectedProvider(provider);
    void workflows?.openDetail(provider);
  };
  const closeDetail = (): void => {
    setSelectedProvider(undefined);
    workflows?.closeDetail();
  };

  return (
    <section className="webui-connector-apps" data-testid="connector-apps-page" aria-label="应用">
      {listing.state === "unavailable" ? (
        <FeedbackEmpty
          testId="connector-apps-unavailable"
          title="应用连接能力未接入"
          description="当前运行时没有提供连接器读取接口。"
        />
      ) : listing.state === "loading" ? (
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
        />
      ) : (
        <PluginRowList>
          {listing.apps.map((app) => (
            <ConnectorAppListRow
              key={app.provider}
              app={app}
              onOpen={() => openDetail(app.provider)}
            />
          ))}
        </PluginRowList>
      )}
      <WebuiDialog
        id="connector-app-detail-dialog"
        testId="connector-app-detail"
        portalTarget={portalTarget}
        open={detailOpen}
        loading={detail?.state === "loading"}
        width="standard"
        dismissOnEscape
        onClose={closeDetail}
        title={detail?.app?.displayName ?? selectedProvider ?? "应用详情"}
        description={
          detail?.app?.provider ? `连接器标识：${detail.app.provider}` : undefined
        }
        footer={
          <div className="webui-dialog-actions">
            <WebuiButton variant="secondary" onClick={closeDetail}>
              关闭
            </WebuiButton>
          </div>
        }
      >
        {detail?.state === "error" ? (
          <FeedbackError
            testId="connector-app-detail-error"
            message={detail.error ?? "应用详情读取失败"}
            action={
              <WebuiButton
                variant="outline-secondary"
                size="compact"
                onClick={() => void workflows?.openDetail(detail.provider)}
              >
                重试
              </WebuiButton>
            }
          />
        ) : detail?.state === "ready" ? (
          <ConnectorAppDetailBody
            app={detail.app}
            tools={detail.tools}
            status={detail.status}
          />
        ) : detail?.state === "unavailable" ? (
          <FeedbackEmpty
            title="应用连接能力未接入"
            description="当前运行时没有提供连接器读取接口。"
          />
        ) : null}
      </WebuiDialog>
    </section>
  );
}

function ConnectorAppListRow({
  app,
  onOpen,
}: {
  readonly app: ConnectorAppRow;
  readonly onOpen: () => void;
}): ReactElement {
  const status = readConnectorAppStatus(app);
  const name = app.displayName ?? app.provider;
  const description =
    app.description ??
    app.connection?.statusReason ??
    "云端没有提供该应用的说明。";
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
        <WebuiButton variant="outline-secondary" size="compact" onClick={onOpen}>
          查看
        </WebuiButton>
      </PluginRowActions>
    </PluginRow>
  );
}

function ConnectorAppDetailBody({
  app,
  tools,
  status,
}: {
  readonly app: ConnectorAppRow | undefined;
  readonly tools: readonly { readonly name: string; readonly displayName?: string; readonly description?: string }[];
  readonly status: ConnectorStatusView | undefined;
}): ReactElement {
  const statusView = status ?? readConnectorAppStatus(app ?? { provider: "" });
  const authLabel = app?.authType
    ? (AUTH_METHOD_LABELS[app.authType] ?? app.authType)
    : "未知";
  return (
    <div className="webui-connector-detail">
      <section className="webui-connector-detail-section" aria-label="连接状态">
        <h3 className="webui-plugin-detail-section-title">连接状态</h3>
        <p data-testid="connector-app-detail-status" data-status={statusView.key}>
          {statusView.label}
        </p>
        <p className="webui-connector-detail-note">{statusView.detail}</p>
        {app?.connection?.statusReason ? (
          <p className="webui-connector-detail-note">{app.connection.statusReason}</p>
        ) : null}
        <p className="webui-connector-detail-note">
          当前版本只读：连接、断开与凭据提交尚未开放。
        </p>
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
      >
        <h3 className="webui-plugin-detail-section-title">工具 {tools.length}</h3>
        {tools.length === 0 ? (
          <p className="webui-connector-detail-note">该应用没有报告可用的工具。</p>
        ) : (
          <ul className="webui-connector-detail-tools">
            {tools.slice(0, 20).map((tool) => (
              <li key={tool.name}>
                <span className="webui-connector-detail-tool-name">
                  {tool.displayName ?? tool.name}
                </span>
                {tool.description ? (
                  <span className="webui-connector-detail-note"> {tool.description}</span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
