import { useState, type ReactElement } from "react";
import { IconRefresh, IconTrash } from "@tabler/icons-react";
import { WebuiButton, WebuiIconButton } from "../../../ui/button.js";
import { WebuiDialog } from "../../../ui/dialog.js";
import { WebuiField, WebuiTextInput } from "../../../ui/field.js";
import { FeedbackBusy, FeedbackEmpty } from "../../../ui/feedback.js";
import { ToggleSwitch } from "../../../ui/ToggleSwitch.js";
import { useWebuiBrowserCapabilities } from "../../../bindings/browser-capabilities.js";

/** One added marketplace, as the runtime's list answer carries it. */
export interface WebuiPluginMarketplaceSource {
  readonly name: string;
  readonly displayName?: string;
  readonly description?: string;
  readonly source?: {
    readonly kind?: number;
    readonly url?: string;
    readonly ref?: string;
    readonly path?: string;
  };
  readonly builtIn?: boolean;
  readonly autoUpdate?: boolean;
  readonly pluginCount?: number;
  readonly lastErrorCode?: string;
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

export function PluginMarketplaceSourcesDialog({
  open,
  sources,
  busy,
  error,
  onAdd,
  onRefresh,
  onRemove,
  onSetAutoUpdate,
  onClose,
}: {
  readonly open: boolean;
  readonly sources: readonly WebuiPluginMarketplaceSource[];
  readonly busy: boolean;
  readonly error: string;
  readonly onAdd: (source: string) => Promise<void>;
  readonly onRefresh: (name?: string) => Promise<void>;
  readonly onRemove: (name: string) => Promise<void>;
  readonly onSetAutoUpdate: (name: string, autoUpdate: boolean) => Promise<void>;
  readonly onClose: () => void;
}): ReactElement {
  const { dom } = useWebuiBrowserCapabilities();
  const portalTarget = dom.portalTarget();
  const [source, setSource] = useState("");
  const [removing, setRemoving] = useState<string | undefined>();
  const added = sources.filter((item) => item.builtIn !== true);
  const submit = async (): Promise<void> => {
    const value = source.trim();
    if (!value) return;
    await onAdd(value);
    setSource("");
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
            刷新全部
          </WebuiButton>
        </>
      }
    >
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
        {error ? <p className="webui-plugin-import-error">{error}</p> : null}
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
              return (
                <li key={item.name} className="webui-plugin-source-row">
                  <div className="webui-plugin-source-copy">
                    <strong>{item.displayName || item.name}</strong>
                    <span>{location}</span>
                    <span>
                      插件 {item.pluginCount ?? 0}
                      {item.lastErrorCode ? ` · 同步失败 ${item.lastErrorCode}` : ""}
                    </span>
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
                    <WebuiIconButton
                      label={`刷新 ${item.name}`}
                      disabled={busy}
                      onClick={() => {
                        void onRefresh(item.name);
                      }}
                    >
                      <IconRefresh size={16} stroke={1.6} />
                    </WebuiIconButton>
                    <WebuiIconButton
                      label={`移除 ${item.name}`}
                      disabled={busy || removing === item.name}
                      onClick={() => {
                        setRemoving(item.name);
                        void onRemove(item.name).finally(() => setRemoving(undefined));
                      }}
                    >
                      <IconTrash size={16} stroke={1.6} />
                    </WebuiIconButton>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </WebuiDialog>
  );
}
