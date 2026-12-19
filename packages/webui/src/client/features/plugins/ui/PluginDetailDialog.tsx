// The plugin detail dialog: one catalogue entry opened.
//
// The reference surface is a single column — header with its overflow menu,
// description, the showcase band, then one section per declared capability — with
// one full-width action pinned at the bottom. This markup keeps that order and
// adds nothing between sections, so a plugin with no Apps, Skills or MCP servers is
// shorter rather than padded with empty headings.
//
// Three rules come from the reference surface and are load-bearing:
//
//  1. **The bottom action is what the state says it is.** Not installed: 安装.
//     Installed: 试用 — starting a conversation with the plugin — while
//     reinstalling moves into the header's overflow menu. The screenshot's 安装 is
//     the uninstalled case, not a universal label.
//  2. **An App's connection never gates the action.** The reference shows 待连接
//     beside an enabled 安装; the readiness gate belongs to the recommendation and
//     use paths.
//  3. **A section exists only if it has something true to say.** An unknown App
//     state is a pending App, an absent showcase is no band, and a Mini App section
//     needs a Mini App.
//
// The dialog owns no requests: opening, reading, caching and installing belong to
// the owner (`plugin-workflows.ts`), and this surface renders the projection and
// reports the commands it was given.

import { useEffect, useRef, useState, type ReactElement } from "react";
import { IconArrowRight, IconDots, IconFileCode, IconInfoCircle, IconPlugConnected } from "@tabler/icons-react";
import { useWebuiBrowserCapabilities } from "../../../bindings/browser-capabilities.js";
import { webuiPluginIconSource } from "./PluginIconSource.public.js";
import { scrollWebuiTargetIntoView } from "../../../bindings/browser-effects.js";
import { WebuiButton, WebuiIconButton } from "../../../ui/button.js";
import { WebuiDialog } from "../../../ui/dialog.js";
import { FeedbackEmpty, FeedbackError, FeedbackLiveRegion } from "../../../ui/feedback.js";
import { useWebuiToastError, useWebuiToastSuccess } from "../../../ui/toast.js";
import { ToggleSwitch } from "../../../ui/ToggleSwitch.js";
import { WebuiDropdown } from "../../../ui/Dropdown.js";
import { WebuiMenuItem } from "../../../ui/menu-item.js";
import type {
  WebuiPluginAppRow,
  WebuiPluginDetailView,
  WebuiPluginPermissionRow,
  WebuiPluginSkillRow,
  WebuiPluginShowcaseCase,
} from "../projection/plugin-detail-view.js";
import type { ConnectorWriteState } from "../../connectors/contracts/connector-port.js";
import {
  connectorWaitingCopy,
  connectorWaitingLabel,
} from "../../connectors/projection/connector-view.public.js";
import {
  PLUGIN_APP_CONTROL_LABELS,
  pluginAppWriteResultCopy,
} from "@mavis/shared/questionnaire";

function ShowcaseMedia({ item }: { readonly item: WebuiPluginShowcaseCase }): ReactElement | null {
  const [page, setPage] = useState(0);
  const [failed, setFailed] = useState(false);
  const [preview, setPreview] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const { dom } = useWebuiBrowserCapabilities();
  const images = item.pageUrls.length ? item.pageUrls : item.mediaUrl && item.mediaType !== 'video' ? [item.mediaUrl] : [];
  if (!item.mediaUrl && !item.pageUrls.length && !item.referenceImages.length && !item.referenceFiles.length) return null;
  return <div className="webui-plugin-showcase-media" data-testid="plugin-showcase-media">
    {item.mediaType === 'video' && item.mediaUrl ? <><video controls preload="metadata" src={item.mediaUrl} poster={item.posterUrl} onError={() => setFailed(true)} /><WebuiButton variant="secondary" size="compact" onClick={() => { setPreviewFailed(false); setPreview(true); }}>查看完整视频</WebuiButton><WebuiDialog id="plugin-showcase-video-preview" parentLayerId="plugin-detail-dialog" open={preview} portalTarget={dom.portalTarget()} title={item.text} width="expanded" dismissOnEscape onClose={() => setPreview(false)} testId="plugin-showcase-video-preview"><video controls autoPlay src={item.mediaUrl} poster={item.posterUrl} onError={() => setPreviewFailed(true)} />{previewFailed ? <FeedbackLiveRegion>视频加载失败</FeedbackLiveRegion> : null}</WebuiDialog></> : images.length > 0 && !failed ? <img src={images[Math.min(page, images.length - 1)]} alt={item.mediaAlt ?? item.text} onError={() => setFailed(true)} /> : null}
    {failed ? <FeedbackLiveRegion>示例媒体加载失败</FeedbackLiveRegion> : null}
    {images.length > 1 ? <div><button type="button" disabled={page === 0} onClick={() => { setFailed(false); setPage(page - 1); }}>上一页</button><span>{page + 1} / {images.length}</span><button type="button" disabled={page >= images.length - 1} onClick={() => { setFailed(false); setPage(page + 1); }}>下一页</button></div> : null}
    {item.referenceImages.length > 0 ? (
      <div className="webui-plugin-showcase-references">
        <span>参考图</span>
        {item.referenceImages.map((ref) => <img key={ref.url} src={ref.url} alt={ref.fileName ?? "参考图片"} loading="lazy" />)}
      </div>
    ) : null}
    {item.referenceFiles.map((ref) => <p key={ref.url}>参考文件：{ref.fileName ?? ref.url}</p>)}
  </div>;
}

export interface PluginDetailDialogProps {
  readonly open: boolean;
  readonly loading: boolean;
  /** A failed detail read, already turned into text by the owner. */
  readonly error?: string;
  /** `undefined` while loading, or when the answer carried no detail. */
  readonly detail?: WebuiPluginDetailView;
  readonly preview?: WebuiPluginDetailView;
  readonly busy: boolean;
  /**
   * The declared Mini App permissions, once read.
   *
   * Three states, told apart on purpose: `undefined` means the read has not
   * answered, `loading` means it is in flight, `error` means it failed, and an
   * empty list is the only one that may claim the package declares none.
   */
  readonly permissions?: readonly WebuiPluginPermissionRow[];
  readonly permissionsLoading?: boolean;
  readonly permissionsError?: string;
  readonly permissionsSaving?: string;
  readonly permissionsApplyHint?: string;
  /** Declared Mini App permissions shown before install (WebUI preview). */
  readonly declaredPermissions?: readonly WebuiPluginPermissionRow[];
  readonly onReloadPermissions?: (() => void) | undefined;
  readonly onInstall: () => void;
  /** Reinstall, from the header's overflow menu, when the plugin is installed. */
  readonly onReinstall: () => void;
  readonly onUninstall: () => void;
  readonly onFeedback?: (() => void) | undefined;
  /** Start a conversation from a showcase prompt, or from 试用 on an installed plugin. */
  readonly onUseShowcase?: ((query: string) => void) | undefined;
  readonly onTry?: (() => void) | undefined;
  /** Open one Host settings page named by the package's post-install action. */
  readonly onOpenSettingsPage?: ((page: string) => void) | undefined;
  readonly onOpenSkill: (skill: WebuiPluginSkillRow) => void;
  /**
   * Open one declared App's Connector detail.
   *
   * Desktop opens the app detail modal from the row (`plugin-app-detail-modal`
   * reads getDetail/status/tools); when the host gives no opener the row stays
   * a plain label, which is what a host without the Connector client renders.
   */
  readonly onOpenApp?: ((app: WebuiPluginAppRow) => void) | undefined;
  /**
   * Start a connection for one declared App from its status control.
   *
   * The command travels through the same Connector owner the 应用 page uses,
   * which dispatches on the provider's `auth_type` (OAuth, credential form or
   * direct) and polls to completion; this dialog only renders its progress.
   */
  readonly onConnectApp?: ((app: WebuiPluginAppRow) => void) | undefined;
  /** The Connector owner's write state, shown in the App section while it applies. */
  readonly appWrite?: ConnectorWriteState | undefined;
  readonly onSetPermission?: ((permission: string, enabled: boolean) => void) | undefined;
  readonly onRetry?: (() => void) | undefined;
  /** A failed prepare, stated where the person was (Desktop's `detail.try_failed`). */
  readonly trialError?: string;
  readonly onClose: () => void;
}

export function PluginDetailDialog({
  open,
  loading,
  error,
  preview,
  detail,
  busy,
  permissions,
  permissionsLoading = false,
  permissionsError,
  permissionsSaving,
  permissionsApplyHint,
  declaredPermissions,
  onReloadPermissions,
  onInstall,
  onReinstall,
  onUninstall,
  onFeedback,
  onUseShowcase,
  onTry,
  onOpenSettingsPage,
  onOpenSkill,
  onOpenApp,
  onConnectApp,
  appWrite,
  onSetPermission,
  onRetry,
  trialError,
  onClose,
}: PluginDetailDialogProps): ReactElement {
  const { dom } = useWebuiBrowserCapabilities();
  const portalTarget = dom.portalTarget();
  const [menuOpen, setMenuOpen] = useState(false);
  const [permissionHintOpen, setPermissionHintOpen] = useState(false);
  const [showcaseIndex, setShowcaseIndex] = useState(0);
  const showcaseRef = useRef<HTMLDivElement>(null);
  useEffect(() => { setShowcaseIndex(0); setPermissionHintOpen(false); }, [detail?.name, open]);
  const selectShowcase = (index: number) => {
    setShowcaseIndex(index);
    const item = showcaseRef.current?.children[index];
    if (item) scrollWebuiTargetIntoView(item, { block: "nearest", inline: "center" });
  };
  const heading = detail ?? preview;
  const icon = webuiPluginIconSource(heading?.iconUrl);
  const carousel = detail?.showcase.some(item =>
    item.mediaUrl || item.pageUrls.length || item.referenceImages.length || item.referenceFiles.length,
  );
  const installed = detail?.installExists === true;
  const postInstall = detail?.postInstall;
  // Connect/disconnect outcomes and a failed prepare are events, not state:
  // they are said once through the shared toast instead of drawn in the dialog.
  const writeApp =
    detail && appWrite ? detail.apps.find((app) => app.provider === appWrite.provider) : undefined;
  const writeOutcome =
    writeApp && appWrite && (appWrite.state === "failed" || appWrite.state === "succeeded")
      ? {
          state: appWrite.state,
          message:
            appWrite.state === "failed"
              ? appWrite.error ??
                pluginAppWriteResultCopy(
                  appWrite.operation === "disconnect" ? "disconnect_failed" : "connect_failed",
                  writeApp.displayName,
                )
              : appWrite.notice ??
                pluginAppWriteResultCopy(
                  appWrite.operation === "disconnect" ? "disconnect_success" : "connect_success",
                  writeApp.displayName,
                ),
        }
      : undefined;
  useWebuiToastError(writeOutcome?.state === "failed" ? writeOutcome.message : undefined, {
    testId: "plugin-detail-app-connect-error",
  });
  useWebuiToastSuccess(writeOutcome?.state === "succeeded" ? writeOutcome.message : undefined, {
    testId: "plugin-detail-app-connect-result",
  });
  useWebuiToastError(trialError ? `插件准备失败，请重试：${trialError}` : undefined, {
    testId: "plugin-detail-trial-error",
  });
  return (
    <WebuiDialog
      id="plugin-detail-dialog"
      testId="plugin-detail-dialog"
      open={open}
      loading={loading && !preview}
      width="wide"
      widthPx={600}
      portalTarget={portalTarget}
      dismissOnEscape
      onClose={onClose}
      title={heading?.displayName ?? "插件详情"}
      headerContent={
        <div className="webui-plugin-detail-header" data-testid="plugin-detail-header">
          <span className="webui-plugin-detail-icon" aria-hidden="true">
            {icon ? <img src={icon} alt="" /> : "▦"}
          </span>
          <div className="webui-plugin-detail-heading">
            <h2 className="webui-plugin-detail-name">{heading?.displayName ?? ""}{detail?.hasLocalChanges === true ? <span className="webui-plugin-update-badge">本地已修改</span> : null}</h2>
            {heading?.authorLine ? (
              <p className="webui-plugin-detail-author">{heading.authorLine}</p>
            ) : null}
          </div>
        </div>
      }
      headerActions={
        /* The owner supplies feedback only for an eligible source, and the
           reinstall/uninstall entries exist only once installed: with neither
           the menu has no items, so it is not rendered at all. */
        detail && (installed || onFeedback) ? (
          <WebuiDropdown
            managed
            managedLayerId="plugin-detail"
            open={menuOpen}
            onOpen={() => setMenuOpen(true)}
            onClose={() => setMenuOpen(false)}
            role="menu"
            ariaLabel="更多操作"
            align="end"
            wrapperClassName="webui-plugin-detail-menu"
            trigger={(triggerProps) => {
              const { ref, ...rest } = triggerProps;
              return (
                <WebuiIconButton
                  {...rest}
                  ref={ref}
                  tone="bare"
                  size="compact"
                  label="更多操作"
                  data-testid="plugin-detail-menu"
                >
                  <IconDots aria-hidden="true" size={18} stroke={1.7} />
                </WebuiIconButton>
              );
            }}
          >
            {installed ? <WebuiMenuItem
              onClick={() => {
                setMenuOpen(false);
                onReinstall();
              }}
            >
              重新安装
            </WebuiMenuItem> : null}
            {onFeedback ? <WebuiMenuItem onClick={() => { setMenuOpen(false); onFeedback(); }}>报告问题</WebuiMenuItem> : null}
            {installed ? <WebuiMenuItem
              onClick={() => {
                setMenuOpen(false);
                onUninstall();
              }}
            >
              卸载
            </WebuiMenuItem> : null}
          </WebuiDropdown>
        ) : undefined
      }
      footer={
        detail ? (
          installed ? (
            <WebuiButton
              className="webui-plugin-detail-primary"
              variant="primary"
              size="dialog"
              disabled={busy || !onTry}
              onClick={onTry}
            >
              试用
            </WebuiButton>
          ) : (
            <WebuiButton
              className="webui-plugin-detail-primary"
              variant="primary"
              size="dialog"
              disabled={busy || !detail.canInstall}
              onClick={onInstall}
            >
              {detail.installLabel}
            </WebuiButton>
          )
        ) : undefined
      }
    >
      {error ? (
        <div className="webui-plugin-detail-error">
          <FeedbackError message={`插件详情加载失败：${error}`} />
          {onRetry ? (
            <WebuiButton variant="secondary" size="compact" onClick={onRetry}>
              重试
            </WebuiButton>
          ) : null}
        </div>
      ) : !detail ? (
        loading ? (
          <p className="webui-plugin-detail-description">{preview?.description}</p>
        ) : (
          <FeedbackEmpty title="该插件暂无详情" />
        )
      ) : (
        <div className="webui-plugin-detail" data-testid="plugin-detail-body">
          {detail.diagnostics?.length ? <FeedbackLiveRegion className="webui-plugin-detail-error">部分包声明未被解析或已忽略：{detail.diagnostics.join("、")}</FeedbackLiveRegion> : null}
          {/* The reference groups the description and the case band in one block
              with 12 between them; the 40 belongs between blocks. */}
          <div className="webui-plugin-detail-intro">
          {detail.description ? (
            <p className="webui-plugin-detail-description">{detail.description}</p>
          ) : null}
          {detail.dependencies.length > 0 ? (
            <p className="webui-plugin-detail-notice" data-testid="plugin-detail-dependencies">
              声明依赖：{detail.dependencies.join("、")}，需另行安装
            </p>
          ) : null}

          {detail.showcase.length > 0 ? (
            <section
              className="webui-plugin-detail-showcase"
              aria-label="示例"
              data-testid="plugin-detail-showcase"
            >
              {carousel && detail.showcase.length > 1 ? (
                <div className="webui-plugin-showcase-navigation">
                  <WebuiButton variant="secondary" size="compact" disabled={showcaseIndex <= 0} onClick={() => selectShowcase(showcaseIndex - 1)}>上一例</WebuiButton>
                  <span>{showcaseIndex + 1} / {detail.showcase.length}</span>
                  <WebuiButton variant="secondary" size="compact" disabled={showcaseIndex >= detail.showcase.length - 1} onClick={() => selectShowcase(showcaseIndex + 1)}>下一例</WebuiButton>
                </div>
              ) : null}
              <div
                ref={showcaseRef}
                className={carousel ? "webui-plugin-showcase-carousel" : "webui-plugin-showcase-list"}
                onScroll={event => {
                  const { scrollLeft, clientWidth } = event.currentTarget;
                  if (carousel && clientWidth) setShowcaseIndex(Math.max(0, Math.min(detail.showcase.length - 1, Math.round(scrollLeft / clientWidth))));
                }}
              >
              {detail.showcase.map((item, index) => (
                <div key={item.id} className={carousel ? "webui-plugin-showcase-card" : undefined} aria-current={index === showcaseIndex ? "true" : undefined}>
                <ShowcaseMedia item={item} />
                <button
                  type="button"
                  className="webui-plugin-showcase-pill"
                  {...(onUseShowcase
                    ? { onClick: () => onUseShowcase(item.query) }
                    : {
                        // Only a client with no conversation route renders an
                        // inert pill, and it says so instead of accepting a click
                        // that would go nowhere.
                        disabled: true,
                        "aria-disabled": true,
                        title: "当前客户端没有从插件详情发起对话的入口",
                      })}
                >
                  <span className="webui-plugin-showcase-text">{item.text}</span>
                  <span className="webui-plugin-showcase-arrow" aria-hidden="true">
                    <IconArrowRight size={16} stroke={1.75} />
                  </span>
                </button>
                </div>
              ))}
              </div>
            </section>
          ) : null}
          </div>

          {/*
            The pre-install declaration is a WebUI-only preview of the package's
            manifest (Desktop shows it in the GitHub import preview): before a
            local marketplace entry is installed there is no stored switch to
            read, so the same permission position lists declarations without
            switches; once installed, the Host switches take its place.
          */}
          {declaredPermissions ? (
            <section
              className="webui-plugin-detail-section webui-plugin-detail-section--wide"
              aria-label="安装前权限声明"
              data-testid="plugin-detail-declared-permissions"
            >
              <div className="webui-plugin-detail-section-heading">
                <h3 className="webui-plugin-detail-section-title">安装前权限声明</h3>
              </div>
              <p className="webui-plugin-detail-permission-description">
                来自插件包的声明；安装后可查看和修改实际权限。
              </p>
              {declaredPermissions.length > 0 ? (
                <ul className="webui-plugin-detail-permission-list">
                  {declaredPermissions.map((permission) => (
                    <li className="webui-plugin-detail-permission-row" key={permission.id}>
                      <span className="webui-plugin-detail-permission-copy">
                        <span className="webui-plugin-detail-permission-label">
                          {permission.label || permission.id}
                        </span>
                        {permission.description ? (
                          <span className="webui-plugin-detail-permission-description">
                            {permission.description}
                          </span>
                        ) : null}
                        {permission.note ? (
                          <span className="webui-plugin-detail-permission-description">
                            {permission.note}
                          </span>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="webui-plugin-detail-row-copy">
                  这个 Mini App 没有声明额外权限
                </p>
              )}
            </section>
          ) : null}

          {/*
            Desktop places the Mini App's permission switches directly after the
            intro and before the App/MCP lists. The switches are the Host's and
            exist only for an installed, enabled package.
          */}
          {detail.miniapp && onSetPermission && detail.installExists && detail.enabled ? (
            <section
              className="webui-plugin-detail-section webui-plugin-detail-section--wide"
              aria-label="轻应用权限"
              data-testid="plugin-detail-miniapp-permissions"
            >
              <div className="webui-plugin-detail-section-heading">
                <h3 className="webui-plugin-detail-section-title">轻应用权限</h3>
                {permissionsApplyHint ? (
                  <button
                    type="button"
                    className="webui-plugin-detail-section-info"
                    data-testid="plugin-detail-permissions-info"
                    aria-label={permissionsApplyHint}
                    title={permissionsApplyHint}
                    aria-expanded={permissionHintOpen}
                    onClick={() => setPermissionHintOpen((openHint) => !openHint)}
                  >
                    <IconInfoCircle aria-hidden="true" size={16} stroke={1.6} />
                  </button>
                ) : null}
              </div>
              {permissionHintOpen && permissionsApplyHint ? (
                <p className="webui-plugin-detail-permission-hint" role="note">
                  {permissionsApplyHint}
                </p>
              ) : null}
              {permissionsLoading ? (
                <p className="webui-plugin-detail-row-copy">读取中…</p>
              ) : permissionsError ? (
                <FeedbackError
                  className="webui-plugin-detail-error"
                  message={`无法读取轻应用权限：${permissionsError}`}
                  action={
                    onReloadPermissions ? (
                      <WebuiButton
                        variant="secondary"
                        size="compact"
                        data-testid="plugin-detail-permissions-retry"
                        onClick={onReloadPermissions}
                      >
                        重试
                      </WebuiButton>
                    ) : undefined
                  }
                />
              ) : permissions === undefined ? (
                <p className="webui-plugin-detail-row-copy">读取中…</p>
              ) : permissions.length > 0 ? (
                <ul className="webui-plugin-detail-permission-list">
                  {permissions.map((permission) => (
                    <li
                      className="webui-plugin-detail-permission-row"
                      key={permission.id}
                      data-permission-id={permission.id}
                    >
                      <span className="webui-plugin-detail-permission-copy">
                        <span className="webui-plugin-detail-permission-label">
                          {permission.label || permission.id}
                        </span>
                        {permission.description ? (
                          <span className="webui-plugin-detail-permission-description">
                            {permission.description}
                          </span>
                        ) : null}
                        {permission.note ? (
                          <span className="webui-plugin-detail-permission-description">
                            {permission.note}
                          </span>
                        ) : null}
                      </span>
                      <ToggleSwitch
                        checked={permission.enabled}
                        label={permission.label || permission.id}
                        disabled={permissionsSaving !== undefined}
                        loading={permissionsSaving === permission.id}
                        onChange={() => onSetPermission(permission.id, !permission.enabled)}
                      />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="webui-plugin-detail-row-copy">
                  这个 Mini App 没有声明额外权限
                </p>
              )}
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
                {detail.apps.map((app) => {
                  const writeHere = appWrite?.provider === app.provider ? appWrite : undefined;
                  const busyHere =
                    writeHere !== undefined &&
                    (writeHere.state === "connecting" ||
                      writeHere.state === "polling" ||
                      writeHere.state === "disconnecting");
                  const label = busyHere
                    ? writeHere?.waiting
                      ? connectorWaitingLabel(writeHere.waiting)
                      : writeHere?.state === "polling"
                        ? PLUGIN_APP_CONTROL_LABELS.connecting
                        : writeHere?.state === "disconnecting"
                          ? PLUGIN_APP_CONTROL_LABELS.disconnecting
                          : PLUGIN_APP_CONTROL_LABELS.connecting
                    : app.statusLabel;
                  const actionTitle =
                    app.actions?.disabledReason ??
                    (app.status === "connected"
                      ? `查看 ${app.displayName} 的连接操作`
                      : `连接 ${app.displayName}`);
                  return (
                    <li className="webui-plugin-detail-row webui-plugin-detail-app-target" key={app.provider}>
                      <span className="webui-plugin-detail-row-icon" aria-hidden="true">
                        {app.logoUrl ? (
                          <img src={app.logoUrl} alt="" loading="lazy" />
                        ) : (
                          <IconPlugConnected size={18} stroke={1.6} />
                        )}
                      </span>
                      <span className="webui-plugin-detail-row-name">{app.displayName}</span>
                      {onOpenApp ? (
                        /*
                          An invisible hit target over the row: the reference row
                          paints only its name and status control, so the open
                          control adds no pixels and the status button keeps its
                          own layer.
                        */
                        <button
                          type="button"
                          className="webui-plugin-detail-app-open"
                          data-testid="plugin-detail-app-open"
                          data-app-provider={app.provider}
                          aria-label={`${app.displayName} 应用详情`}
                          onClick={() => onOpenApp(app)}
                        />
                      ) : null}
                      {/*
                        The status control is the row's connect command, the same
                        action the 应用 page offers: the provider's auth_type picks
                        OAuth, the credential form or a direct connect in the
                        shared Connector owner. Connected rows keep their action
                        in the shared detail dialog the row opens.
                      */}
                      <button
                        type="button"
                        className="webui-plugin-detail-status"
                        data-testid="plugin-detail-app-status"
                        data-app-status={app.status ?? "unknown"}
                        data-write-state={writeHere?.state}
                        aria-busy={busyHere ? "true" : undefined}
                        aria-label={actionTitle}
                        title={actionTitle}
                        onClick={onConnectApp ? () => onConnectApp(app) : undefined}
                      >
                        {label}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {detail.apps.map((app) => {
                const write = appWrite?.provider === app.provider ? appWrite : undefined;
                if (
                  !write ||
                  write.state === "idle" ||
                  write.state === "failed" ||
                  write.state === "succeeded"
                )
                  return null;
                const progress =
                  write.state === "credential"
                    ? `请在凭据对话框中填写 ${app.displayName} 的连接信息。`
                    : write.state === "polling"
                      ? write.waiting
                        ? connectorWaitingCopy(write.waiting)
                        : PLUGIN_APP_CONTROL_LABELS.connecting
                      : write.state === "disconnecting"
                        ? PLUGIN_APP_CONTROL_LABELS.disconnecting
                        : PLUGIN_APP_CONTROL_LABELS.connecting;
                return (
                  <FeedbackLiveRegion
                    className="webui-plugin-detail-app-write"
                    key={`write-${app.provider}`}
                    testId="plugin-detail-app-connect-progress"
                  >
                    {progress}
                  </FeedbackLiveRegion>
                );
              })}
            </section>
          ) : null}

          {detail.mcpServers.length > 0 ? (
            <section
              className="webui-plugin-detail-section"
              aria-label={`MCP ${detail.mcpServers.length}`}
              data-testid="plugin-detail-mcp"
            >
              <h3 className="webui-plugin-detail-section-title">
                MCP {detail.mcpServers.length}
              </h3>
              <ul className="webui-plugin-detail-rows">
                {detail.mcpServers.map((server) => (
                  <li className="webui-plugin-detail-row" key={server.name}>
                    <span className="webui-plugin-detail-row-icon" aria-hidden="true">
                      <IconPlugConnected size={18} stroke={1.6} />
                    </span>
                    <span className="webui-plugin-detail-row-name">{server.name}</span>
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

          {detail.agents.length > 0 ? (
            <section
              className="webui-plugin-detail-section webui-plugin-detail-section--wide"
              aria-label={`子 Agent ${detail.agents.length}`}
              data-testid="plugin-detail-agents"
            >
              <h3 className="webui-plugin-detail-section-title">
                子 Agent {detail.agents.length}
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



          {detail.marketplace || detail.version || detail.author || detail.hookCount > 0 ? (
            <section
              className="webui-plugin-detail-section webui-plugin-detail-section--wide"
              aria-label="详情"
              data-testid="plugin-detail-meta"
            >
              <h3 className="webui-plugin-detail-section-title">详情</h3>
              <dl className="webui-plugin-detail-details">
                {detail.marketplace ? (
                  <div className="webui-plugin-detail-detail-item">
                    <dt>市场</dt>
                    <dd title={detail.marketplace}>{detail.marketplace}</dd>
                  </div>
                ) : null}
                {detail.version ? (
                  <div className="webui-plugin-detail-detail-item">
                    <dt>版本</dt>
                    <dd title={detail.version}>{detail.version}</dd>
                  </div>
                ) : null}
                {detail.author ? (
                  <div className="webui-plugin-detail-detail-item">
                    <dt>作者</dt>
                    <dd title={detail.author}>{detail.author}</dd>
                  </div>
                ) : null}
                {detail.hookCount > 0 ? (
                  <div className="webui-plugin-detail-detail-item">
                    <dt>Hooks</dt>
                    <dd>{detail.hookCount}</dd>
                  </div>
                ) : null}
              </dl>
            </section>
          ) : null}

          {/*
            The post-install action is offered only once the plugin is installed and
            enabled: it continues the setup, so showing it earlier would offer a step
            the person cannot take yet. Its kind decides the control — a settings page
            is opened by this client, a URL is opened outside it.
          */}
          {postInstall && installed && detail.enabled ? (
            <section
              className="webui-plugin-detail-section"
              aria-label="安装后"
              data-testid="plugin-detail-post-install"
            >
              {postInstall.settingsPage ? (
                onOpenSettingsPage ? (
                  <button
                    type="button"
                    className="webui-plugin-detail-post-install"
                    onClick={() => onOpenSettingsPage(postInstall.settingsPage ?? "")}
                  >
                    {postInstall.label}
                  </button>
                ) : (
                  <span
                    className="webui-plugin-detail-post-install"
                    aria-disabled="true"
                    title="当前客户端没有打开设置页的入口"
                  >
                    {postInstall.label}
                  </span>
                )
              ) : postInstall.url ? (
                <a
                  className="webui-plugin-detail-post-install"
                  href={postInstall.url}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  {postInstall.label}
                </a>
              ) : null}
            </section>
          ) : null}
        </div>
      )}
    </WebuiDialog>
  );
}
