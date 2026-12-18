import { useState, type ReactElement } from "react";
import { IconRefresh, IconTrash } from "@tabler/icons-react";
import { WebuiButton, WebuiIconButton } from "../../../ui/button.js";
import { WebuiDialog } from "../../../ui/dialog.js";
import { WebuiField, WebuiTextInput } from "../../../ui/field.js";
import { FeedbackBusy, FeedbackEmpty } from "../../../ui/feedback.js";
import { useWebuiToastError } from "../../../ui/toast.js";
import { ToggleSwitch } from "../../../ui/ToggleSwitch.js";
import { useWebuiBrowserCapabilities } from "../../../bindings/browser-capabilities.js";
import {
  describeMarketplaceEntryUnavailable,
  isDirectoryMarketplaceSource,
  type WebuiMarketplaceEntry,
} from "../projection/marketplace-sources.js";

/** One added marketplace, as the runtime's list answer carries it. */
export interface WebuiPluginMarketplaceSource {
  readonly name: string;
  readonly displayName?: string;
  readonly description?: string;
  readonly source?: {
    readonly kind?: number;
    readonly url?: string;
    readonly ref?: string;
    readonly sparsePaths?: readonly string[];
    readonly path?: string;
  };
  readonly builtIn?: boolean;
  readonly autoUpdate?: boolean;
  readonly pluginCount?: number;
  readonly installedPlugins?: readonly string[];
  readonly lastSyncedAtMs?: number;
  readonly lastErrorCode?: string;
}

export interface WebuiPluginMarketplaceAddInput {
  readonly source: string;
  readonly ref?: string;
  readonly sparsePaths?: string[];
}

export function readWebuiPluginMarketplaceSources(
  result: unknown,
): readonly WebuiPluginMarketplaceSource[] {
  const list =
    result && typeof result === "object"
      ? (result as { marketplaces?: unknown }).marketplaces
      : undefined;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (item): item is WebuiPluginMarketplaceSource =>
      !!item &&
      typeof item === "object" &&
      typeof (item as { name?: unknown }).name === "string",
  );
}

/** The runtime's stable codes, said in the management surface's own words. */
const MARKETPLACE_ERROR_TEXT: Readonly<Record<string, string>> = {
  PLUGIN_MARKETPLACE_SOURCE_INVALID: "地址不可用：需要 Git 仓库地址或绝对目录",
  PLUGIN_MARKETPLACE_UNREACHABLE: "无法访问仓库：请检查网络、权限或地址",
  PLUGIN_MARKETPLACE_REF_NOT_FOUND: "找不到指定的分支、标签或提交",
  PLUGIN_MARKETPLACE_REPO_EMPTY: "仓库是空的",
  PLUGIN_MARKETPLACE_MANIFEST_NOT_FOUND: "仓库里没有市场目录文件",
  PLUGIN_MARKETPLACE_MANIFEST_INVALID: "市场目录文件格式不正确",
  PLUGIN_MARKETPLACE_NAME_INVALID: "市场源名称不合法",
  PLUGIN_MARKETPLACE_NAME_RESERVED: "市场源名称被保留",
  PLUGIN_MARKETPLACE_NAME_TAKEN: "同名市场源已经添加",
  PLUGIN_MARKETPLACE_NOT_FOUND: "市场源不存在",
  PLUGIN_MARKETPLACE_ENTRY_UNAVAILABLE: "市场源中的插件不可用",
  PLUGIN_MARKETPLACE_UPDATE_UNSUPPORTED: "目录源不支持升级",
  PLUGIN_MARKETPLACE_SYNC_FAILED: "同步失败，请稍后重试",
  PLUGIN_MARKETPLACE_UNINSTALL_FAILED: "有插件卸载失败，市场源已保留",
  PLUGIN_MARKETPLACE_DISABLED: "第三方市场源在当前配置或构建中未启用",
  PLUGIN_MARKETPLACE_POLICY_DISABLED: "当前配置只允许官方插件，第三方市场源不可用",
};

export function webuiMarketplaceErrorText(code: string | undefined): string {
  if (!code) return "";
  return MARKETPLACE_ERROR_TEXT[code] ?? "操作失败，请检查地址与访问权限";
}

function syncText(item: WebuiPluginMarketplaceSource): string {
  if (item.lastSyncedAtMs === undefined) return "从未同步";
  const at = new Date(item.lastSyncedAtMs);
  return `上次同步 ${at.toLocaleString()}`;
}

export function PluginMarketplaceSourcesDialog({
  open,
  sources,
  busy,
  error,
  onAdd,
  onRefresh,
  onRemove,
  onSetAutoUpdate,
  onBrowse,
  browsing,
  onCloseBrowse,
  onInstallEntry,
  onUpdateEntry,
  onOpenDetail,
  onClose,
}: {
  readonly open: boolean;
  readonly sources: readonly WebuiPluginMarketplaceSource[];
  readonly busy: boolean;
  readonly error: string;
  readonly onAdd: (input: WebuiPluginMarketplaceAddInput) => Promise<boolean>;
  readonly onRefresh: (name?: string) => Promise<void>;
  readonly onRemove: (name: string) => Promise<void>;
  readonly onSetAutoUpdate: (name: string, autoUpdate: boolean) => Promise<void>;
  readonly browsing?:
    | {
        readonly name: string;
        readonly rows: readonly WebuiMarketplaceEntry[];
        readonly loading: boolean;
        readonly error?: string;
      }
    | undefined;
  readonly onBrowse: (name: string) => void;
  readonly onCloseBrowse: () => void;
  readonly onInstallEntry: (name: string) => Promise<void>;
  readonly onUpdateEntry: (name: string) => Promise<void>;
  readonly onOpenDetail: (name: string, marketplace: string) => void;
  readonly onClose: () => void;
}): ReactElement {
  const { dom } = useWebuiBrowserCapabilities();
  const portalTarget = dom.portalTarget();
  const [source, setSource] = useState("");
  const [ref, setRef] = useState("");
  const [sparsePaths, setSparsePaths] = useState("");
  const [removing, setRemoving] = useState<string | undefined>();
  const [confirming, setConfirming] = useState<string | undefined>();
  useWebuiToastError(open ? error : undefined);
  const added = sources.filter((item) => item.builtIn !== true);
  // A folder source ignores ref/sparse; showing them would suggest they apply.
  const directoryLike = isDirectoryMarketplaceSource(source);
  const submit = async (): Promise<void> => {
    const value = source.trim();
    if (!value) return;
    const paths = isDirectoryMarketplaceSource(value)
      ? []
      : sparsePaths
          .split(/[\n,]+/u)
          .map((item) => item.trim())
          .filter(Boolean);
    const addedOk = await onAdd({
      source: value,
      ...(!isDirectoryMarketplaceSource(value) && ref.trim() ? { ref: ref.trim() } : {}),
      ...(paths.length > 0 ? { sparsePaths: paths } : {}),
    });
    if (!addedOk) return;
    setSource("");
    setRef("");
    setSparsePaths("");
  };
  return (
    <WebuiDialog
      id="plugin-marketplace-sources-dialog"
      open={open}
      title="插件市场源"
      description="添加 Git 仓库或本机目录，刷新并管理第三方插件市场。"
      onClose={onClose}
      dismissOnEscape
      width="standard"
      portalTarget={portalTarget}
      footer={
        <>
          <WebuiButton variant="secondary" size="dialog" onClick={onClose}>
            关闭
          </WebuiButton>
          <WebuiButton
            variant="secondary"
            size="dialog"
            disabled={busy}
            onClick={() => {
              void onRefresh();
            }}
          >
            刷新全部市场源
          </WebuiButton>
        </>
      }
    >
      {browsing ? (
        <div className="webui-plugin-import-body">
          <div className="webui-plugin-source-browse-head">
            <WebuiButton
              variant="quiet-secondary"
              size="compact"
              onClick={onCloseBrowse}
            >
              ‹ {browsing.name}
            </WebuiButton>
            <span>市场源中的插件</span>
          </div>
          {browsing.error ? (
            <p className="webui-plugin-import-error">{browsing.error}</p>
          ) : null}
          {browsing.loading ? <FeedbackBusy label="正在读取插件条目" /> : null}
          {!browsing.loading && !browsing.error && browsing.rows.length === 0 ? (
            <FeedbackEmpty title="这个市场源没有插件" description="刷新市场源后再看。" />
          ) : null}
          {browsing.rows.length > 0 ? (
            <ul className="webui-plugin-sources">
              {browsing.rows.map((entry) => {
                const unavailable = describeMarketplaceEntryUnavailable(
                  entry.unavailableReason,
                );
                const counts = entry.capabilities;
                return (
                  <li key={entry.name} className="webui-plugin-source-row">
                    <div className="webui-plugin-source-copy">
                      <strong>{entry.displayName || entry.name}</strong>
                      <span>{entry.description || entry.version || ""}</span>
                      {entry.installExists ? (
                        <span>
                          技能 {counts?.skillCount ?? 0} · MCP {counts?.mcpServerCount ?? 0} ·
                          应用 {counts?.appCount ?? 0} · Agent {counts?.agentCount ?? 0}
                        </span>
                      ) : <span>包内能力请查看详情</span>}
                      {entry.installExists ? <span>已安装</span> : null}
                      {unavailable ? (
                        <span className="webui-plugin-source-error">{unavailable}</span>
                      ) : null}
                    </div>
                    <div className="webui-plugin-source-actions">
                      <WebuiButton variant="secondary" size="compact" onClick={() => onOpenDetail(entry.name, browsing.name)}>详情</WebuiButton>
                      {entry.installExists && entry.updateAvailable ? (
                        <WebuiButton
                          variant="primary"
                          size="compact"
                          disabled={Boolean(unavailable) || browsing.loading}
                          onClick={() => {
                            void onUpdateEntry(entry.name);
                          }}
                        >
                          更新
                        </WebuiButton>
                      ) : null}
                      <WebuiButton
                        variant="secondary"
                        size="compact"
                        disabled={entry.installExists === true || Boolean(unavailable) || browsing.loading}
                        onClick={() => {
                          void onInstallEntry(entry.name);
                        }}
                      >
                        {entry.installExists ? "已安装" : "安装"}
                      </WebuiButton>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : (
      <div className="webui-plugin-import-body">
        <WebuiField
          className="wide"
          label="市场源"
          control={(props) => (
            <WebuiTextInput
              {...props}
              value={source}
              onChange={(event) => setSource(event.currentTarget.value)}
              placeholder="https://github.com/owner/repository 或 /abs/path"
            />
          )}
        />
        {directoryLike ? null : (
          <WebuiField
            className="wide"
            label="分支或标签（可选）"
          control={(props) => (
            <WebuiTextInput
              {...props}
              value={ref}
              onChange={(event) => setRef(event.currentTarget.value)}
              placeholder="main"
            />
          )}
          />
        )}
        {directoryLike ? null : (
          <WebuiField
            className="wide"
            label="稀疏目录（可选，逗号分隔）"
          control={(props) => (
            <WebuiTextInput
              {...props}
              value={sparsePaths}
              onChange={(event) => setSparsePaths(event.currentTarget.value)}
              placeholder="plugins/team"
            />
          )}
          />
        )}
        <div className="webui-plugin-import-body-actions">
          <WebuiButton
            variant="primary"
            size="dialog"
            disabled={busy || !source.trim()}
            onClick={() => {
              void submit();
            }}
          >
            添加市场源
          </WebuiButton>
        </div>
        {busy ? <FeedbackBusy label="正在读取市场源" /> : null}
        {!busy && added.length === 0 ? (
          <FeedbackEmpty title="还没有第三方市场源" description="添加后可以浏览其中的插件。" />
        ) : null}
        {added.length > 0 ? (
          <ul className="webui-plugin-sources">
            {added.map((item) => {
              const isGit = item.source?.kind === 3;
              const location = isGit
                ? `${item.source?.url ?? ""}${item.source?.ref ? `#${item.source.ref}` : ""}`
                : (item.source?.path ?? "");
              const installed = item.installedPlugins?.length ?? 0;
              const errorText = webuiMarketplaceErrorText(item.lastErrorCode);
              return (
                <li key={item.name} className="webui-plugin-source-row">
                  <div className="webui-plugin-source-copy">
                    <strong>{item.displayName || item.name}</strong>
                    <span>{location}</span>
                    <span>
                      插件 {item.pluginCount ?? 0} · 已安装 {installed} · {syncText(item)}
                    </span>
                    {isGit ? null : <span>目录源安装后会复制到本机，可直接从源目录更新。</span>}
                    {errorText ? <span className="webui-plugin-source-error">{errorText}</span> : null}
                  </div>
                  <div className="webui-plugin-source-actions">
                    {isGit ? (
                      <ToggleSwitch
                        label={`${item.name} 自动同步`}
                        checked={item.autoUpdate === true}
                        disabled={busy}
                        onChange={(checked) => {
                          void onSetAutoUpdate(item.name, checked);
                        }}
                      />
                    ) : null}
                    <WebuiButton
                      variant="secondary"
                      size="compact"
                      disabled={busy}
                      onClick={() => onBrowse(item.name)}
                    >
                      查看插件
                    </WebuiButton>
                    <WebuiIconButton
                      label={`刷新 ${item.name}`}
                      disabled={busy}
                      onClick={() => {
                        void onRefresh(item.name);
                      }}
                    >
                      <IconRefresh size={16} stroke={1.6} />
                    </WebuiIconButton>
                    {confirming === item.name ? (
                      <>
                        <span className="webui-plugin-source-confirm">
                          {installed > 0
                            ? `将卸载 ${String(installed)} 个已安装插件，确认移除？`
                            : "确认移除该市场源？"}
                        </span>
                        <WebuiButton
                          variant="secondary"
                          size="compact"
                          onClick={() => setConfirming(undefined)}
                        >
                          取消
                        </WebuiButton>
                        <WebuiButton
                          variant="primary"
                          size="compact"
                          loading={removing === item.name}
                          onClick={() => {
                            setRemoving(item.name);
                            setConfirming(undefined);
                            void onRemove(item.name).finally(() => setRemoving(undefined));
                          }}
                        >
                          确认移除
                        </WebuiButton>
                      </>
                    ) : (
                      <WebuiIconButton
                        label={`移除 ${item.name}`}
                        disabled={busy}
                        onClick={() => setConfirming(item.name)}
                      >
                        <IconTrash size={16} stroke={1.6} />
                      </WebuiIconButton>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
      )}
    </WebuiDialog>
  );
}
