import type { ChangeEvent, ComponentProps, ReactElement, ReactNode, RefObject } from "react";
import { WebuiProjectList } from "./SessionRail.js";
import { RailRow } from "./RailRow.js";
import { WebuiIconBrand, WebuiIconContextExport, WebuiIconLaunchpad, WebuiIconNewTask, WebuiIconPlugins, WebuiIconRemote, WebuiIconSchedule, WebuiIconSessionImport, WebuiIconSpace } from "../../../shell/icons.js";
import { IconSearch } from "@tabler/icons-react";
import { WebuiFileInput, WebuiSearchField } from "../../../ui/field.js";
import { WebuiButton } from "../../../ui/button.js";
import { WebuiStack } from "../../../ui/layout-primitives.js";
import { WebuiPage } from "../../../ui/page.js";
import { MiniAppLauncher } from "../../miniapp/ui/MiniAppPicker.public.js";

type ProjectListProps = ComponentProps<typeof WebuiProjectList>;

/** Rail content composed from session presentation state and named navigation commands. */
export function SessionRailRegion(props: {
  readonly collapsed: boolean;
  readonly drawer?: boolean;
  readonly drawerOpen?: boolean;
  readonly homeMode: boolean;
  readonly pluginManagementOpen: boolean;
  /** The scheduled-task panel is the surface (ADR 0027). */
  readonly schedulingOpen: boolean;
  /** The 远程 page is the surface. */
  readonly remoteOpen: boolean;
  /** The 资料空间 page is the surface. */
  readonly spaceOpen: boolean;
  /** The Launchpad page is the surface. */
  readonly launchpadOpen: boolean;
  readonly startNewTask: () => void;
  readonly importInputRef: RefObject<HTMLInputElement>;
  readonly openImportPicker: () => void;
  readonly importBusy: boolean;
  readonly onImportPicked: (event: ChangeEvent<HTMLInputElement>) => void;
  readonly searchOpen: boolean;
  readonly searchQuery: string;
  readonly searchInputRef: RefObject<HTMLInputElement>;
  readonly setSearchQuery: (query: string) => void;
  readonly closeSearch: () => void;
  readonly openPlugins: () => void;
  readonly openScheduling: () => void;
  readonly openRemote: () => void;
  readonly openSpace: () => void;
  readonly openLaunchpad: () => void;
  readonly openDesign?: () => void;
  readonly selectedSessionId?: string;
  readonly projectList: ProjectListProps;
  readonly hasSearchResults: boolean;
  readonly footer?: ReactNode;
}): ReactElement {
  return (
    <WebuiPage
      as="aside"
      kind={props.drawer ? "drawer" : "panel"}
      visible={props.drawer ? props.drawerOpen ?? false : true}
      motion={{ kind: props.drawer ? "surface" : "disclosure" }}
      aria-label="Primary navigation"
      data-webui-shell-region="rail"
      data-webui-rail-width={props.collapsed ? "64" : "240"}
      className={`webui-rail relative flex h-full select-none flex-col overflow-visible ${props.collapsed ? "bg-transparent" : "bg-bg_default_scrim"}`}
    >
      {/* Keep the compact rail aligned with the shell toolbar; the expanded
          rail's product mark is integrated into its create-task control. */}
      {props.collapsed
        ? <div className="h-[50px] flex-shrink-0" aria-hidden="true" />
        : null}
      {!props.collapsed ? <div data-webui-rail-brand="true">
          <div className="webui-rail-primary-action flex-shrink-0 px-4 pb-2" data-webui-rail-fixed-row="true">
            <img className="webui-brand-create-mascot" src="/assets/img/minimax-octopus-rail.png" alt="" aria-hidden="true" />
            <WebuiButton
              variant="plain"
              size="regular"
              title="新建任务"
              onClick={() => props.startNewTask()}
              className="webui-nav-item webui-brand-pill webui-brand-create-button"
              data-webui-nav-item="新建任务"
              data-webui-nav-active={props.homeMode && !props.pluginManagementOpen ? "true" : "false"}
            >
              <WebuiIconBrand className="webui-brand-create-mark" />
              {/* The wordmark is the mark, not the name: the button is named "new task",
                  and reading the brand into the label made the visible text disagree
                  with it. Hiding it here is what lets the name stay the name. */}
              <span className="webui-brand-create-wordmark" aria-hidden="true">
                <span>MiniMax</span><span>Code</span>
              </span>
              <span className="webui-brand-create-action">
                <WebuiIconNewTask />
                <span>新建</span>
              </span>
            </WebuiButton>
          </div>
          <div className="webui-rail-design-action px-4" data-webui-rail-fixed-row="true">
            <WebuiButton
              variant="plain"
              size="regular"
              title="Design"
              aria-label="MiniMax Design"
              onClick={props.openDesign}
              className="webui-nav-item webui-brand-pill webui-brand-design-button"
              data-webui-nav-item="Design"
            >
              <img className="webui-brand-create-mark" src="/assets/img/minimax-design-brand.png" alt="" aria-hidden="true" />
              {/* The wordmark is this button's visible label, so the accessible
                  name has to carry it: the rule that a visible text must be
                  part of the accessible name reads the rendered text, and
                  "MiniMax" and "Design" are two words to it. The space
                  between them is in the text, not in the layout — the word
                  mark's own gap still draws them apart. */}
              <span className="webui-brand-create-wordmark webui-brand-design-wordmark" aria-hidden="true">
                <span>MiniMax</span>{" "}<span>Design</span>
              </span>
              <img className="webui-brand-design-mascot" src="/assets/img/minimax-design-octopus.svg" alt="" aria-hidden="true" />
            </WebuiButton>
          </div>
        </div> : null}
        {!props.collapsed && props.searchOpen ? <div className="flex-shrink-0 px-4 pb-px pt-1" data-webui-rail-fixed-row="true">
          <WebuiSearchField
            icon={<IconSearch />}
            id="webui-rail-search"
            inputRef={props.searchInputRef}
            data-webui-rail-search-input="true"
            label="搜索会话"
            placeholder="搜索会话"
            value={props.searchQuery}
            onChange={(event) => props.setSearchQuery(event.target.value)}
            onKeyDown={(event) => { if (event.key !== "Escape") return; event.preventDefault(); props.closeSearch(); }}
          />
        </div> : null}
        <div className="relative min-h-0 flex-1" hidden={props.collapsed}>
          <div className="webui-rail-scroll h-full overflow-x-hidden overflow-y-auto px-4">
            <WebuiStack gap="hairline" className="pb-0.5">
              <WebuiFileInput ref={props.importInputRef} accept=".json,application/json" data-webui-session-import-input="true" aria-label="导入会话文件" onChange={props.onImportPicked} />
              <div className="webui-rail-navigation-group">
                <div className="webui-rail-group-label">工作区</div>
                <RailRow label="导入会话" icon={<WebuiIconSessionImport className="flex-shrink-0" />} active={false} inert={props.importBusy} onSelect={props.openImportPicker} />
                <RailRow label="插件" icon={<WebuiIconPlugins />} active={props.pluginManagementOpen} onSelect={props.openPlugins} />
                <RailRow label="资料空间" icon={<WebuiIconSpace />} active={props.spaceOpen} onSelect={props.openSpace} />
                <RailRow label="定时任务" icon={<WebuiIconSchedule />} active={props.schedulingOpen} onSelect={props.openScheduling} />
                <MiniAppLauncher sessionId={props.selectedSessionId} />
                <RailRow label="Launchpad" icon={<WebuiIconLaunchpad />} active={props.launchpadOpen} onSelect={props.openLaunchpad} />
                <RailRow label="远程" icon={<WebuiIconRemote />} active={props.remoteOpen} onSelect={props.openRemote} />
              </div>
            </WebuiStack>
            <WebuiProjectList {...props.projectList} />
            {props.searchQuery.trim() && !props.hasSearchResults ? <p data-webui-rail-search-empty="true" className="px-2 py-3 text-sm text-text_default_tertiary">没有匹配的会话</p> : null}
          </div>
          <div className="webui-scroll-fade pointer-events-none absolute inset-x-0 bottom-0 z-10 h-6" aria-hidden="true" data-webui-scroll-fade="true" />
        </div>

      {props.footer}
    </WebuiPage>
  );
}
