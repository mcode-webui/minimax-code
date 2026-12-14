// The plugin detail dialog: one catalogue entry opened.
//
// The reference surface is a single column — header, description, the showcase
// band, then one section per declared capability — with one full-width action
// pinned at the bottom. This markup keeps that order and adds nothing between
// the sections, so a plugin with no Apps, Skills or MCP servers is simply
// shorter rather than padded with empty headings.
//
// The dialog owns no requests: opening, reading, caching and installing belong to
// the owner (`plugin-workflows.ts`), and this surface renders the projection of
// the answer and reports the one command it was given.

import { useId, type ReactElement } from "react";
import { IconArrowRight, IconFileCode, IconPlugConnected } from "@tabler/icons-react";
import { useWebuiBrowserCapabilities } from "../../../bindings/browser-capabilities.js";
import { WebuiButton } from "../../../ui/button.js";
import { WebuiDialog } from "../../../ui/dialog.js";
import { FeedbackEmpty, FeedbackError } from "../../../ui/feedback.js";
import type {
  WebuiPluginDetailView,
  WebuiPluginSkillRow,
} from "../projection/plugin-detail-view.js";

export interface PluginDetailDialogProps {
  readonly open: boolean;
  readonly loading: boolean;
  /** A failed detail read, already turned into text by the owner. */
  readonly error?: string;
  /** `undefined` while loading, or when the answer carried no detail. */
  readonly detail?: WebuiPluginDetailView;
  readonly busy: boolean;
  readonly onInstall: () => void;
  /**
   * Start a conversation from a showcase prompt.
   *
   * Absent means this client has no route from the catalogue into a composer,
   * and the pills then render with their reference styling and
   * `aria-disabled`, stating the reason instead of pretending to start a turn.
   */
  readonly onUseShowcase?: ((query: string) => void) | undefined;
  readonly onOpenSkill: (skill: WebuiPluginSkillRow) => void;
  readonly onClose: () => void;
}

export function PluginDetailDialog({
  open,
  loading,
  error,
  detail,
  busy,
  onInstall,
  onUseShowcase,
  onOpenSkill,
  onClose,
}: PluginDetailDialogProps): ReactElement {
  const headingId = useId();
  const { dom } = useWebuiBrowserCapabilities();
  const portalTarget = dom.portalTarget();
  return (
    <WebuiDialog
      id="plugin-detail-dialog"
      testId="plugin-detail-dialog"
      open={open}
      loading={loading}
      width="wide"
      portalTarget={portalTarget}
      dismissOnEscape
      onClose={onClose}
      title={
        detail ? (
          <span className="webui-plugin-detail-title" id={headingId}>
            <span className="webui-plugin-detail-icon" aria-hidden="true">
              {detail.iconUrl ? <img src={detail.iconUrl} alt="" loading="lazy" /> : "▦"}
            </span>
            <span className="webui-plugin-detail-name">{detail.displayName}</span>
          </span>
        ) : (
          "插件详情"
        )
      }
      description={detail?.authorLine || undefined}
      footer={
        detail ? (
          <WebuiButton
            className="webui-plugin-detail-primary"
            variant="primary"
            size="dialog"
            disabled={busy || !detail.canInstall}
            onClick={onInstall}
          >
            {detail.installLabel}
          </WebuiButton>
        ) : undefined
      }
    >
      {error ? (
        <FeedbackError message={error} />
      ) : !detail ? (
        loading ? null : (
          <FeedbackEmpty title="该插件暂无详情" />
        )
      ) : (
        <div className="webui-plugin-detail" data-testid="plugin-detail-body">
          {detail.description ? (
            <p className="webui-plugin-detail-description">{detail.description}</p>
          ) : null}

          {detail.showcase.length > 0 ? (
            <section
              className="webui-plugin-detail-showcase"
              aria-label="示例"
              data-testid="plugin-detail-showcase"
            >
              {detail.showcase.map((item) => (
                <button
                  type="button"
                  className="webui-plugin-showcase-pill"
                  key={item.id}
                  {...(onUseShowcase
                    ? { onClick: () => onUseShowcase(item.query) }
                    : {
                        disabled: true,
                        "aria-disabled": true,
                        title: "尚未接入从插件详情发起对话的入口",
                      })}
                >
                  <span className="webui-plugin-showcase-text">{item.text}</span>
                  <span className="webui-plugin-showcase-arrow" aria-hidden="true">
                    <IconArrowRight size={16} stroke={1.75} />
                  </span>
                </button>
              ))}
            </section>
          ) : null}

          {detail.apps.length > 0 ? (
            <section
              className="webui-plugin-detail-section"
              aria-label={`应用 ${detail.apps.length}`}
              data-testid="plugin-detail-apps"
            >
              <h3 className="webui-plugin-detail-section-title">应用 {detail.apps.length}</h3>
              <ul className="webui-plugin-detail-rows">
                {detail.apps.map((app) => (
                  <li className="webui-plugin-detail-row" key={app.provider}>
                    <span className="webui-plugin-detail-row-icon" aria-hidden="true">
                      {app.logoUrl ? <img src={app.logoUrl} alt="" loading="lazy" /> : <IconPlugConnected size={18} stroke={1.6} />}
                    </span>
                    <span className="webui-plugin-detail-row-name">{app.displayName}</span>
                    {/*
                      A status chip, never a control: connecting an App is the
                      Apps tab's business, and an unconnected App does not block
                      the install action above.
                    */}
                    <span
                      className="webui-plugin-detail-status"
                      data-app-status={app.status ?? "unknown"}
                    >
                      {app.statusLabel}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {detail.skills.length > 0 ? (
            <section
              className="webui-plugin-detail-section"
              aria-label={`技能 ${detail.skills.length}`}
              data-testid="plugin-detail-skills"
            >
              <h3 className="webui-plugin-detail-section-title">技能 {detail.skills.length}</h3>
              <ul className="webui-plugin-detail-rows">
                {detail.skills.map((skill) => (
                  <li className="webui-plugin-detail-row" key={skill.name}>
                    <button
                      type="button"
                      className="webui-plugin-detail-row-button"
                      onClick={() => onOpenSkill(skill)}
                    >
                      <span className="webui-plugin-detail-row-icon" aria-hidden="true">
                        <IconFileCode size={18} stroke={1.6} />
                      </span>
                      <span className="webui-plugin-detail-row-name">
                        {skill.displayName || skill.name}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {detail.mcpServers.length > 0 ? (
            <section
              className="webui-plugin-detail-section"
              aria-label={`MCP ${detail.mcpServers.length}`}
              data-testid="plugin-detail-mcp"
            >
              <h3 className="webui-plugin-detail-section-title">
                MCP 服务 {detail.mcpServers.length}
              </h3>
              <ul className="webui-plugin-detail-rows">
                {detail.mcpServers.map((server) => (
                  <li className="webui-plugin-detail-row" key={server.name}>
                    <span className="webui-plugin-detail-row-name">{server.name}</span>
                    <span className="webui-plugin-detail-status">{server.transport}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {detail.agents.length > 0 ? (
            <section
              className="webui-plugin-detail-section"
              aria-label={`子代理 ${detail.agents.length}`}
              data-testid="plugin-detail-agents"
            >
              <h3 className="webui-plugin-detail-section-title">
                子代理 {detail.agents.length}
              </h3>
              <ul className="webui-plugin-detail-rows">
                {detail.agents.map((agent) => (
                  <li className="webui-plugin-detail-row" key={agent.name}>
                    <span className="webui-plugin-detail-row-name">{agent.name}</span>
                    {agent.description ? (
                      <span className="webui-plugin-detail-row-copy">{agent.description}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {detail.dependencies.length > 0 || detail.version || detail.marketplace ? (
            <section
              className="webui-plugin-detail-section"
              aria-label="详情"
              data-testid="plugin-detail-meta"
            >
              <ul className="webui-plugin-detail-meta">
                {detail.version ? <li>版本 {detail.version}</li> : null}
                {detail.marketplace ? <li>市场 {detail.marketplace}</li> : null}
                {detail.dependencies.length > 0 ? (
                  <li>依赖 {detail.dependencies.join("、")}</li>
                ) : null}
              </ul>
            </section>
          ) : null}

          {/*
            The post-install action is offered only once the plugin is actually
            installed and enabled: it exists to continue the setup, so showing it
            before that would offer a step the person cannot take yet.
          */}
          {detail.postInstall && detail.installExists && detail.enabled ? (
            <section
              className="webui-plugin-detail-section"
              aria-label="安装后"
              data-testid="plugin-detail-post-install"
            >
              <a
                className="webui-plugin-detail-post-install"
                href={detail.postInstall.url ?? "#"}
                target="_blank"
                rel="noreferrer noopener"
              >
                {detail.postInstall.label}
              </a>
            </section>
          ) : null}
        </div>
      )}
    </WebuiDialog>
  );
}
