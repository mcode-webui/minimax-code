// The settings business's published dialog component.
//
// `account/ui/UserMenu.tsx` is the only cross-business consumer: it mounts this
// dialog as the account menu's 「设置」 action. Every other settings surface
// (`WebuiWorktreePanel`, `GenericPage`, the constants `SETTINGS_GROUPS` and
// friends) is the settings business's own concern and stays in the private
// sibling `SettingsModal.tsx`.
//
// This module is `.public` because the account business needs the dialog
// component to render the settings page from its user menu. The `.public`
// suffix is a publication marker; the dialog and the pages it mounts are
// unchanged, and every other settings surface stays in the private sibling.

import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement, type ReactNode } from "react";
import { IconArchive, IconArrowLeft, IconBraces, IconBrowser, IconChartBar, IconCode, IconGitBranch, IconLayoutDashboard, IconLink, IconMessageCircle, IconSearch, IconTrash, IconUserCircle, IconX, IconBook, IconCircle, IconCircleDot } from "@tabler/icons-react";
import { WebuiSearchField, WebuiTextInput } from "../../../ui/field.js";
import { WebuiInline } from "../../../ui/layout-primitives.js";
import type { WebuiSessionListItem } from "../../../../shared/contracts/session.js";
import type { WebuiVersionInfo } from "../../../../shared/contracts/version.js";
import { buildWebuiModelSelectionRequest, webuiModelFromOptionValue } from "../../../features/models/contracts/model-selection.js";
import { formatWebuiError } from "../../../contracts/value-readers.js";
import { basenamePath } from "../../../projection/common/paths.js";
import { groupWebuiWorktreeWorkspaces, selectWebuiPrimaryWorkspace, selectWebuiWorktreeWorkspaces, type WebuiWorktreeSourceSession, type WebuiWorktreeWorkspace } from "../../../features/sessions/projection/worktree-state.public.js";
import { ToggleSwitch as Switch } from "../../../ui/ToggleSwitch.js";
import { FolderIcon, SearchIcon } from "../../../ui/settings-glyphs.js";
import { SettingsDivider, SettingsPage, SettingsRow, SettingsSection } from "../../../ui/settings-layout.js";
import { SettingsButton as Button } from "./settings-atoms.js";
import { ReviewSettingsPage } from "../../../features/review/ui/ReviewSettingsPage.public.js";
import { AccountUsageSettings, AccountUsageShareAction } from "./AccountUsageSettings.js";
import { UsageModelSettings } from "./UsageModelSettings.js";
import { PersonalizationSettings } from "./PersonalizationSettings.js";
import { SuggestionPreferencesSection } from "./SuggestionPreferencesSection.js";
import type { MemoryHandoff } from "../contracts/memory-handoff.js";
import { useWebuiArchivedSessionsState, useWebuiSessionWorkflows, useWebuiSettingsWorkflows, useWebuiModelsWorkflows, useWebuiModelsWorkflowsState, useWebuiSettingsWorkflowsState } from "../../../bindings/use-query-state.js";
import { useWebuiAccountWorkflows, useWebuiAccountWorkflowsState } from "../../../features/account/bindings/use-account-workflows.public.js";
import { useWebuiSessionStoreContext } from "../../../bindings/application-context.js";
import { useWebuiBrowserCapabilities } from "../../../bindings/browser-capabilities.js";
import { selectWebuiCatalogFlatPage } from "../../../features/sessions/application/session-catalog.public.js";
import { BrowserSettingsPage } from "../../browser/ui/BrowserSettingsPage.public.js";
import { ConnectionSettingsPage } from "./ConnectionSettingsPage.js";
import { WEBUI_SETTINGS_TABS, resolveThemePreference, filterSettingsTabs, HIDDEN_SETTINGS_GROUPS, SETTINGS_GROUPS } from "../projection/settings-view.js";
import type { SettingsTabKey } from "../projection/settings-view.js";
import { DEFAULT_SHORTCUT_BINDINGS, parseShortcutBindings, serializeShortcutBindings, SHORTCUT_STORAGE_KEY } from "../../../projection/common/shortcuts.js";
import { ShortcutsSettings } from "./ShortcutsSettings.js";
import { WebuiZoneBoundary } from "../../../shell/WebuiZoneBoundary.js";
import { WebuiWorktreePanel } from "./SettingsModal.js";
import { ManagedOverlayBoundary, useDialogLayer } from "../../../ui/overlay-listeners.js";
import { useOverlayCoordinator } from "../../../ui/overlay-coordinator.js";
import { useWebuiToast, useWebuiToastError } from "../../../ui/toast.js";
import { WebuiButton, WebuiIconButton } from "../../../ui/button.js";
import {
  WEBUI_APP_MODE_DEFAULT,
  WEBUI_APP_MODE_STORAGE_KEY,
  parseWebuiAppMode,
  type WebuiAppMode,
} from "../../../platform/app-mode.js";
import { WEBUI_BROWSER_AUTO_OPEN_STORAGE_KEY } from "../../../platform/browser-auto-open.js";
import { WebuiMotion, WebuiPage } from "../../../ui/page.js";

import { FeedbackEmpty } from "../../../ui/feedback.js";
const ICONS = {
  general: IconLayoutDashboard,
  browser: IconBrowser,
  shortcuts: IconBraces,
  "custom-instructions": IconBook,
  chart: IconChartBar,
  link: IconLink,
  user: IconUserCircle,
  coding: IconCode,
  worktree: IconGitBranch,
  work: IconMessageCircle,
  archived: IconArchive,
  search: IconSearch,
  close: IconX,
  back: IconArrowLeft,
} as const;

function Icon({ name, size = 18 }: { readonly name: string; readonly size?: number }): ReactElement {
  const Glyph = ICONS[name as keyof typeof ICONS] ?? IconLayoutDashboard;
  return <Glyph aria-hidden="true" className="webui-settings-icon" size={size} stroke={1.4} />;
}
function stored(key: string, fallback: string, storage: ReturnType<typeof useWebuiBrowserCapabilities>["storage"]): string {
  return storage.getItem(key) ?? fallback;
}

/** Compatibility alias for the settings modal's capability surface.
 *
 *  The modal does not accept a `transport` prop — it reads the application
 *  owners directly — but the name is kept exported for consumers that used to
 *  thread that prop through (`UserMenu`). It now names the settings owner's
 *  command surface. */
export interface SettingsModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /**
   * The tab the dialog opens on.
   *
   * The 远程 page's 设置 entry opens the connection tab, the way the 设置 entry opens
   * the settings at 连接. Without this the dialog would always open on the general tab and
   * the entry would land the reader one step away from what they asked for.
   */
  readonly initialTab?: SettingsTabKey;
  readonly dataDir?: string;
  readonly version?: WebuiVersionInfo;
  readonly sessionId?: string;
  /** Workspace the code-review page reads its change set from. Every
   *  workspace review operation is keyed by an absolute directory, so without
   *  this the page has nothing to ask about. */
  readonly workspaceDir?: string;
  /** Opens a file at a line. This is what makes a review line a real jump
   *  rather than decoration: the editor receives the path and the new-side
   *  line number the diff projection resolved. */
  readonly onOpenFileLine?: (path: string, line: number) => void;
  /** 「在会话中创建」 on the memory manager. Not a transport capability: the
   *  memory is already client-side, and what is missing is a composer to put it
   *  in, which only the shell owns. Sibling of `getSigninPanel` upstream. */
  readonly onCreateMemorySession?: (input: MemoryHandoff) => void;
}

export function SettingsModal({ open, onClose, initialTab, dataDir, version, sessionId, workspaceDir, onOpenFileLine, onCreateMemorySession }: SettingsModalProps): ReactElement | null {
  // The shell's settings modal is a layer in the client's order: it answers a
  // dismissal itself, so nothing behind it answers the same key or press.
  const layerId = useDialogLayer({
    id: "settings-modal",
    active: open,
    onClose,
  });
  const { dom, storage } = useWebuiBrowserCapabilities();
  const toast = useWebuiToast();
  const coordinator = useOverlayCoordinator();
  const maskRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const mask = maskRef.current;
    const surface = surfaceRef.current;
    if (!open || !mask || !surface) return;
    const descendantLayerIds = () => {
      const layers = coordinator?.layers() ?? [];
      const descendants = new Set<string>();
      let changed = true;
      while (changed) {
        changed = false;
        for (const layer of layers) {
          if ((layer.parentId === layerId || (layer.parentId && descendants.has(layer.parentId))) && !descendants.has(layer.id)) {
            descendants.add(layer.id);
            changed = true;
          }
        }
      }
      return descendants;
    };
    const deactivate = dom.activateModalSurface(surface, mask, descendantLayerIds);
    surface.focus();
    return deactivate;
  }, [coordinator, dom, layerId, open]);
  // The modal reads the four application owners directly: the `transport` prop
  // and its bound capability map are gone, and so is every business request
  // this component used to hold.
  const settingsWorkflows = useWebuiSettingsWorkflows();
  const settingsState = useWebuiSettingsWorkflowsState();
  // The model list is `models`': read and select through that owner.
  const modelsWorkflows = useWebuiModelsWorkflows();
  const modelsState = useWebuiModelsWorkflowsState();
  const accountWorkflows = useWebuiAccountWorkflows();
  const accountState = useWebuiAccountWorkflowsState();
  const sessionWorkflows = useWebuiSessionWorkflows();
  const archivedState = useWebuiArchivedSessionsState();

  const models = modelsState.models.value ?? [];
  const account = accountState.account.value;
  const archived = archivedState.sessions;
  const [active, setActive] = useState<SettingsTabKey>(initialTab ?? "general");
  const [query, setQuery] = useState("");
  const [theme, setTheme] = useState(() => stored("webui-theme", "light", storage));
  const [systemDark, setSystemDark] = useState(() => typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches);
  const [language] = useState(() => stored("mavis-locale", "en", storage));
  const [wrap, setWrap] = useState(() => stored("file_line_wrap", "true", storage) === "true");
  const [newTab, setNewTab] = useState(() => stored("file_open_in_new_tab", "false", storage) === "true");
  const [contextWindow, setContextWindow] = useState(() => stored("webui-context-window-usage", "true", storage) !== "false");
  // The application mode: what a session created from this client runs as. The
  // runtime owns what the mode means; this page owns the choice.
  const [appMode, setAppMode] = useState(() => parseWebuiAppMode(stored(WEBUI_APP_MODE_STORAGE_KEY, WEBUI_APP_MODE_DEFAULT, storage)));
  // Agent 控制权限 › 自动打开浏览器面板 is off by default.
  const [autoOpenBrowser, setAutoOpenBrowser] = useState(
    () => stored(WEBUI_BROWSER_AUTO_OPEN_STORAGE_KEY, "false", storage) === "true",
  );
  const [shortcuts, setShortcuts] = useState(() => parseShortcutBindings(storage.getItem(SHORTCUT_STORAGE_KEY)));
  const actualTheme = resolveThemePreference(theme, systemDark);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = () => setSystemDark(media.matches);
    listener();
    media.addEventListener?.("change", listener);
    return () => media.removeEventListener?.("change", listener);
  }, []);
  useEffect(() => {
    dom.updateDocumentAppearance(actualTheme, language);
    storage.setItem("webui-theme", theme);
    storage.setItem("mavis-locale", language);
    storage.setItem("file_line_wrap", String(wrap));
    storage.setItem("file_open_in_new_tab", String(newTab));
    storage.setItem("webui-context-window-usage", String(contextWindow));
    storage.setItem(WEBUI_APP_MODE_STORAGE_KEY, appMode);
    storage.setItem(WEBUI_BROWSER_AUTO_OPEN_STORAGE_KEY, String(autoOpenBrowser));
    storage.setItem(SHORTCUT_STORAGE_KEY, serializeShortcutBindings(shortcuts));
    dom.dispatchContextWindowUsageChange();
  }, [actualTheme, appMode, autoOpenBrowser, contextWindow, dom, language, newTab, shortcuts, storage, theme, wrap]);
  useEffect(() => {
    if (!open) return;
    void modelsWorkflows?.loadModels(sessionId);
    void accountWorkflows?.loadAccount(sessionId);
    void sessionWorkflows?.loadArchived();
  }, [accountWorkflows, modelsWorkflows, open, sessionId, sessionWorkflows]);
  const visibleTabs = useMemo(() => filterSettingsTabs(query), [query]);
  if (!open) return null;
  const selected = models.find((model) => model.selected);
  const modelValue = selected ? `${selected.providerId}/${selected.modelId}/${selected.variant ?? ""}` : "";
  // A hidden group takes its tabs out of the column and out of the search
  // results both: the tabs come from `visibleTabs`, so a search hit inside a
  // hidden section would otherwise list a nav item the sidebar has dropped.
  const groups = SETTINGS_GROUPS.filter((group) => !HIDDEN_SETTINGS_GROUPS.includes(group.key)).map((group) => ({
    ...group,
    tabs: visibleTabs.filter((tab) => tab.group === group.key),
  })).filter((group) => group.tabs.length > 0);
  const label = WEBUI_SETTINGS_TABS.find((tab) => tab.key === active)?.label;
  // The request is Models' to build: the option value and the selection are two
  // halves of one round trip, and this panel used to spell its own thinner copy
  // of the builder, so a field added to a selection could reach the composer and
  // not arrive here.
  const changeModel = async (value: string) => {
    const model = webuiModelFromOptionValue(models, value);
    if (!model || !modelsWorkflows) return;
    try {
      await modelsWorkflows.selectModel(buildWebuiModelSelectionRequest(model, {}, sessionId));
    } catch (error) {
      toast.error(formatWebuiError(error));
    }
  };
  const handleDeleteAllArchived = async () => {
    if (!sessionWorkflows || !archived.length || !window.confirm("确定删除全部已归档任务吗？此操作无法撤销")) return;
    const ids = archived.map((session) => session.sessionId);
    try {
      await Promise.all(ids.map((id) => sessionWorkflows.removeArchived(id)));
    } catch (error) {
      toast.error(`删除失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };
  return (
    <WebuiMotion as="div" kind="surface" state="enter" direction="none" className="webui-settings-mask" ref={maskRef}>
      <ManagedOverlayBoundary layerId={layerId}>
        <WebuiPage as="section" kind="dialog" motion={{ kind: "surface", state: "enter", direction: "none" }} ref={surfaceRef} tabIndex={-1} className="webui-settings-modal" data-overlay-layer={layerId} role="dialog" aria-modal="true" aria-label="设置">
          <aside className="webui-settings-sidebar">
            <WebuiButton variant="quiet-secondary" size="header" type="button" className="webui-settings-back" onClick={onClose}>
              <Icon name="back" />
              <span>返回应用</span>
            </WebuiButton>
            <WebuiSearchField
              icon={<SearchIcon />}
              label="搜索设置"
              placeholder="搜索设置..."
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="webui-settings-search"
              trailing={query ? (
                <WebuiIconButton label="清空设置搜索" tone="bare" className="webui-settings-search-clear" onClick={() => setQuery("")}>
                  <Icon name="close" />
                </WebuiIconButton>
              ) : null}
            />
            <nav aria-label="设置分类" className="webui-settings-nav">
              {groups.length ? (
                groups.map((group) => (
                  <div key={group.key} className="webui-settings-group">
                    <h3>{group.label}</h3>
                    {group.tabs.map((tab) => (
                      <WebuiButton variant="selectable-row" size="header" type="button" key={tab.key} data-menu-key={tab.key} disabled={tab.disabled} className="webui-settings-nav-item" aria-current={active === tab.key ? "page" : undefined} onClick={() => setActive(tab.key)}>
                        <span className="menu-icon">
                          <Icon name={tab.icon} />
                        </span>
                        <span className="menu-label">{tab.label}</span>
                      </WebuiButton>
                    ))}
                  </div>
                ))
              ) : (
                <p className="webui-settings-no-results">没有匹配的设置</p>
              )}
            </nav>
          </aside>
          <WebuiPage as="main" kind="settings" motion={{ kind: "surface", state: "enter", direction: "left" }} className="webui-settings-content" key={active}>
            <header className="webui-settings-content-header">
              <h2>{label}</h2>
              {active === "archived" ? (
                <WebuiButton variant="danger" size="regular" type="button" className="webui-archived-delete-all" disabled={!archived.length || !sessionWorkflows} onClick={() => void handleDeleteAllArchived()}>
                  <TrashIcon />
                  全部删除
                </WebuiButton>
              ) : null}
              {active === "account" ? <AccountUsageShareAction /> : null}
            </header>
            <WebuiZoneBoundary zone={active === "coding" ? "review" : "settings"}>
              {active === "general" ? <GenericPage theme={theme} setTheme={setTheme} wrap={wrap} setWrap={setWrap} newTab={newTab} setNewTab={setNewTab} contextWindow={contextWindow} setContextWindow={setContextWindow} appMode={appMode} setAppMode={setAppMode} autoOpenBrowser={autoOpenBrowser} setAutoOpenBrowser={setAutoOpenBrowser} version={version?.version ?? ""} /> : null}
              {active === "custom-instructions" ? <PersonalizationSettings {...(onCreateMemorySession ? { onCreateInSession: onCreateMemorySession } : {})} /> : null}
              {active === "shortcuts" ? <ShortcutsSettings bindings={shortcuts} onChange={setShortcuts} onReset={() => setShortcuts(DEFAULT_SHORTCUT_BINDINGS)} /> : null}
              {active === "browser" ? <BrowserSettingsPage /> : null}
              {active === "usage" ? <UsageModelSettings sessionId={sessionId} /> : null}
              {active === "connection" ? <ConnectionSettingsPage /> : null}
              {active === "account" ? <AccountUsageSettings /> : null}
              {active === "archived" ? (
                <ArchivedSessionsPage
                  sessions={archived}
                  canDelete={Boolean(sessionWorkflows)}
                  canUnarchive={Boolean(sessionWorkflows?.canUnarchive)}
                  onDelete={async (id) => {
                    if (!sessionWorkflows) return;
                    await sessionWorkflows.removeArchived(id);
                  }}
                  onUnarchive={async (id) => {
                    await sessionWorkflows?.unarchive(id);
                  }}
                />
              ) : null}
              {active === "coding" ? <ReviewSettingsPage workspaceDir={workspaceDir} onOpenFileLine={onOpenFileLine} /> : null}
              {active === "worktree" ? <SettingsWorktreePage /> : null}
              {active !== "general" && active !== "usage" && active !== "account" && active !== "archived" && active !== "coding" && active !== "worktree" && active !== "custom-instructions" && active !== "browser" && active !== "shortcuts" && active !== "connection" ? <div className="webui-settings-empty-panel" aria-label="空设置面板" /> : null}
              {active === "general" && dataDir ? <p className="webui-settings-data-dir">{dataDir}</p> : null}
            </WebuiZoneBoundary>
          </WebuiPage>
        </WebuiPage>
      </ManagedOverlayBoundary>
    </WebuiMotion>
  );
}

function GenericPage({ theme, setTheme, wrap, setWrap, newTab, setNewTab, contextWindow, setContextWindow, appMode, setAppMode, autoOpenBrowser, setAutoOpenBrowser, version }: { readonly theme: string; readonly setTheme: (value: string) => void; readonly wrap: boolean; readonly setWrap: (value: boolean) => void; readonly newTab: boolean; readonly setNewTab: (value: boolean) => void; readonly contextWindow: boolean; readonly setContextWindow: (value: boolean) => void; readonly appMode: WebuiAppMode; readonly setAppMode: (value: WebuiAppMode) => void; readonly autoOpenBrowser: boolean; readonly setAutoOpenBrowser: (value: boolean) => void; readonly version: string }): ReactElement {
  const settingsWorkflows = useWebuiSettingsWorkflows();
  const getPromptSuggestionEnabled = useMemo(
    () =>
      settingsWorkflows
        ? async (): Promise<boolean> => {
            const outcome = await settingsWorkflows.loadPromptSuggestionEnabled();
            if (outcome.status === "ready") return outcome.value;
            throw new Error(
              outcome.status === "failed" && outcome.error instanceof Error
                ? outcome.error.message
                : "当前运行时不支持下一句建议开关。",
            );
          }
        : undefined,
    [settingsWorkflows],
  );
  const setPromptSuggestionEnabled = useMemo(
    () =>
      settingsWorkflows
        ? (request: { readonly enabled: boolean }): Promise<boolean> =>
            settingsWorkflows.savePromptSuggestionEnabled(request.enabled)
        : undefined,
    [settingsWorkflows],
  );
  const getMiniAppSuggestionEnabled = useMemo(
    () =>
      settingsWorkflows
        ? async (): Promise<boolean> => {
            const outcome = await settingsWorkflows.loadMiniAppSuggestionEnabled();
            if (outcome.status === "ready") return outcome.value;
            throw new Error(
              outcome.status === "failed" && outcome.error instanceof Error
                ? outcome.error.message
                : "当前运行时不支持轻应用创建建议开关。",
            );
          }
        : undefined,
    [settingsWorkflows],
  );
  const setMiniAppSuggestionEnabled = useMemo(
    () =>
      settingsWorkflows
        ? (request: { readonly enabled: boolean }): Promise<boolean> =>
            settingsWorkflows.saveMiniAppSuggestionEnabled(request.enabled)
        : undefined,
    [settingsWorkflows],
  );
  return (
    <SettingsPage testId="content-body">
      <SettingsSection title="模式" testId="app-mode-section" bare>
        <div data-testid="app-mode-options" className="webui-mode-options" role="radiogroup" aria-label="应用模式">
          <ModeCard testId="app-mode-option-coding" title="适用于编程开发" description="保留技术细节与开发工具" icon="coding" selected={appMode === "coding"} onSelect={() => setAppMode("coding")} />
          <ModeCard testId="app-mode-option-work" title="适用于日常工作" description="同样强大，减少技术细节干扰" icon="work" selected={appMode === "work"} onSelect={() => setAppMode("work")} />
        </div>
      </SettingsSection>
      <SettingsSection title="应用" testId="application-section">
        <Appearance theme={theme} setTheme={setTheme} />
      </SettingsSection>
      <SuggestionPreferencesSection
        {...(getPromptSuggestionEnabled ? { getPromptSuggestionEnabled } : {})}
        {...(setPromptSuggestionEnabled ? { setPromptSuggestionEnabled } : {})}
        {...(getMiniAppSuggestionEnabled ? { getMiniAppSuggestionEnabled } : {})}
        {...(setMiniAppSuggestionEnabled ? { setMiniAppSuggestionEnabled } : {})}
      />
      <SettingsSection title="文件" testId="file-section">
        <SettingsRow title="在新的标签页打开文件" description="关闭后，默认复用未固定的文件标签页；已固定的标签页会保留。" testId="file-open-in-new-tab-switch">
          <Switch checked={newTab} onChange={setNewTab} label="在新的标签页打开文件" />
        </SettingsRow>
        <SettingsDivider />
        <SettingsRow title="文件预览自动换行" description="开启后，超出预览区域宽度的文本和代码会自动折行；关闭后可横向滚动查看。不修改文件内容。" testId="file-line-wrap-switch">
          <Switch checked={wrap} onChange={setWrap} label="文件预览自动换行" />
        </SettingsRow>
      </SettingsSection>
      <SettingsSection title="会话管理" testId="session-management-section">
        <SettingsRow title="显示上下文窗口使用情况" testId="context-window-usage-switch">
          <Switch checked={contextWindow} onChange={setContextWindow} label="显示上下文窗口使用情况" />
        </SettingsRow>
      </SettingsSection>
      <SettingsSection title="Agent 控制权限" testId="agent-control-permission-section">
        <SettingsRow title="自动打开浏览器面板" description="Agent 操作网页时，自动打开右侧浏览器面板" testId="browser-use-auto-open-row">
          <Switch checked={autoOpenBrowser} label="自动打开浏览器面板" onChange={setAutoOpenBrowser} testId="browser-use-auto-open-switch" />
        </SettingsRow>
      </SettingsSection>
      <SettingsSection title="关于" testId="about-section">
        <SettingsRow title="应用版本" description={version}>
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}
function Appearance({ theme, setTheme }: { readonly theme: string; readonly setTheme: (value: string) => void }): ReactElement {
  return (
    <SettingsRow title="外观" description="选择应用的显示主题" testId="mavis-settings-appearance-row">
      <div className="mavis-settings-theme-selector">
        {(
          [
            ["light", "浅色模式", "light.d3fbb1aa.svg"],
            ["dark", "深色模式", "dark.14c569ba.svg"],
            ["system", "跟随系统", "system.aba90841.svg"],
          ] as const
        ).map(([value, text, src]) => (
          <WebuiButton variant="quiet-secondary" size="inline-dense" type="button" key={value} aria-pressed={theme === value} className="mavis-settings-theme-option" onClick={() => setTheme(value)}>
            <span className={`mavis-settings-theme-preview${theme === value ? " is-selected" : ""}`}>
              <span>
                <img src={`/assets/img/${src}`} alt={`${text}预览`} draggable="false" />
              </span>
            </span>
            <span>{text}</span>
          </WebuiButton>
        ))}
      </div>
    </SettingsRow>
  );
}
function ModeCard({ testId, title, description, icon, selected = false, onSelect }: { readonly testId: string; readonly title: string; readonly description: string; readonly icon: string; readonly selected?: boolean; readonly onSelect?: () => void }): ReactElement {
  return (
    <WebuiButton variant="plain" size="regular" type="button" data-testid={testId} data-selected={selected} aria-pressed={selected} role="radio" aria-checked={selected} onClick={onSelect} className="webui-mode-card">
      <span className="webui-mode-inner">
        <span className="webui-mode-icon">
          <Icon name={icon} size={24} />
        </span>
        <span className="webui-mode-copy">
          <strong data-testid={`${testId}-title`}>{title}</strong>
          <span data-testid={`${testId}-description`}>{description}</span>
        </span>
        <span data-testid={`${testId}-radio`} className={`webui-mode-radio${selected ? " is-selected" : ""}`}>
          {selected ? <IconCircleDot aria-hidden="true" size={20} stroke={1.5} /> : <IconCircle aria-hidden="true" size={16} stroke={1.5} />}
        </span>
      </span>
    </WebuiButton>
  );
}
/** The worktree page: see which parallel experiment branches exist and switch
 * into one.
 *
 * Creating an isolated worktree already works from the rail's context menu;
 * this is the other half of the feature. The session list is read from the
 * session catalog the rail already loaded; grouping is done by
 * `groupWebuiWorktreeWorkspaces`, so the list a test asserts on is the same
 * list the page renders. */
function SettingsWorktreePage(): ReactElement {
  const store = useWebuiSessionStoreContext();
  const catalog = useSyncExternalStore(
    store.subscribe,
    () => store.getSnapshot().catalog,
    () => store.getSnapshot().catalog,
  );
  const sessions = selectWebuiCatalogFlatPage(catalog).sessions as readonly WebuiWorktreeSourceSession[];
  const workspaces = groupWebuiWorktreeWorkspaces(sessions);
  const worktrees = selectWebuiWorktreeWorkspaces(workspaces);
  const primary = selectWebuiPrimaryWorkspace(workspaces);

  if (catalog.flat.error && sessions.length === 0) {
    return <WebuiWorktreePanel workspaces={workspaces} error={catalog.flat.error} />;
  }
  if (catalog.flat.loading && sessions.length === 0) {
    return (
      <SettingsPage loading testId="settings-worktree-page" dataAttributes={{ "data-webui-worktree-state": "loading" }} />
    );
  }
  return <WebuiWorktreePanel workspaces={workspaces} worktrees={worktrees} primary={primary} />;
}

/** Presentational half of the worktree page, split for the same reason as
 * `WebuiReviewPanel`: `renderToStaticMarkup` runs no effects, so a page that
 * only reaches its populated state through a fetch cannot be asserted on.
 *
 * The panel itself stays in the private sibling `SettingsModal.tsx`: the page
 * here imports it (intra-feature), and the worktree-panel test asserts on it
 * through the same private module. Both pieces belong to the settings
 * business; neither is consumed cross-business. */

function ArchivedSessionsPage({ sessions, canDelete, canUnarchive, onDelete, onUnarchive }: { readonly sessions: readonly WebuiSessionListItem[]; readonly canDelete: boolean; readonly canUnarchive: boolean; readonly onDelete: (id: string) => Promise<void>; readonly onUnarchive: (id: string) => Promise<void> }): ReactElement {
  const [search, setSearch] = useState("");
  const [actionError, setActionError] = useState("");
  const runDelete = async (id: string) => {
    try {
      setActionError("");
      await onDelete(id);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error));
    }
  };
  const runUnarchive = async (id: string) => {
    try {
      setActionError("");
      await onUnarchive(id);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error));
    }
  };
  const filtered = sessions.filter((session) => {
    const title = session.title || session.sessionId;
    const matchesSearch = !search.trim() || `${title} ${session.workspaceDir ?? ""}`.toLowerCase().includes(search.trim().toLowerCase());
    return matchesSearch;
  });
  const grouped = new Map<string, WebuiSessionListItem[]>();
  for (const session of filtered) {
    const key = session.workspaceDir?.trim() || "未关联项目";
    grouped.set(key, [...(grouped.get(key) ?? []), session]);
  }
  return (
    <SettingsPage testId="settings-archived-page">
      {actionError ? <SettingsErrorNotice message={actionError} /> : null}
      <div className="webui-archived-filters">
        <WebuiSearchField icon={<SearchIcon />} label="搜索已归档聊天" placeholder="搜索已归档聊天" value={search} onChange={(event) => setSearch(event.target.value)} />
      </div>
      {filtered.length ? (
        [...grouped].map(([path, rows]) => (
          <SettingsSection
            key={path}
            title={
              <>
                <FolderIcon />
                {path === "未关联项目" ? path : basenamePath(path)}
              </>
            }
            actions={<span className="webui-archived-count">{rows.length} 个聊天</span>}
          >
            {rows.map((session, index) => (
              <Fragment key={session.sessionId}>
                {index > 0 ? <SettingsDivider /> : null}
                <SettingsRow title={session.title || session.sessionId} description={<time>{formatArchivedDate(session.updatedAt)}</time>} testId="archived-session-row">
                  <WebuiButton
                    variant="quiet-secondary"
                    size="compact"
                    type="button"
                    className="webui-archived-icon-button"
                    aria-label={`删除：${session.title || session.sessionId}`}
                    title="删除"
                    disabled={!canDelete}
                    onClick={() => {
                      if (window.confirm("确定删除这个已归档聊天吗？此操作无法撤销。")) void runDelete(session.sessionId);
                    }}
                  >
                    <TrashIcon />
                  </WebuiButton>
                  <WebuiButton variant="secondary" size="regular" type="button" className="webui-archived-unarchive" disabled={!canUnarchive} onClick={() => void runUnarchive(session.sessionId)}>
                    取消归档
                  </WebuiButton>
                </SettingsRow>
              </Fragment>
            ))}
          </SettingsSection>
        ))
      ) : (
        <FeedbackEmpty className="webui-archived-empty" title={sessions.length ? "没有符合条件的聊天" : "暂无已归档聊天"} />
      )}
    </SettingsPage>
  );
}
function formatArchivedDate(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "";
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(timestamp));
}
function TrashIcon(): ReactElement {
  return <IconTrash aria-hidden="true" size={16} stroke={1.4} />;
}

/**
 * The failure notice.
 *
 * The toast is said from a component of its own, mounted only while there is
 * something to say: the toast reads the client-wide provider, and a surface
 * that is rendered on its own — a page test, a static frame — has no provider
 * to say it through. `SettingsSavedNotice` has the same shape for the same
 * reason.
 */
function SettingsErrorNotice({
  message,
  testId,
}: {
  readonly message: string;
  readonly testId?: string;
}): ReactElement | null {
  useWebuiToastError(message, { testId });
  return null;
}
