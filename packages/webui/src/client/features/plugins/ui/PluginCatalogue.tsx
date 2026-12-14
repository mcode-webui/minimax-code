import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { IconPlus, IconSettings } from "@tabler/icons-react";
import { InstalledPluginSource } from "@mavis/protocol/local";
import {
  useWebuiPluginWorkflows,
  useWebuiPluginWorkflowsState,
} from "../../../bindings/use-query-state.js";
import { WebuiAgentAvatar } from "../../../ui/agent-avatar.js";
import { WebuiDropdown } from "../../../ui/Dropdown.js";
import { WebuiMenuItem } from "../../../ui/menu-item.js";
import {
  readWebuiPluginRow as read,
  readWebuiAgentModel,
  type WebuiPluginRow as Row,
} from "../contracts/plugin-rows.js";
import { PluginImportDialog } from "./PluginImportDialog.js";
import { PluginDetailDialog } from "./PluginDetailDialog.js";
import { SkillDetailDialog } from "./SkillDetailDialog.js";
import {
  projectWebuiPluginDetail,
  type WebuiPluginDetailView,
  type WebuiPluginSkillRow,
} from "../projection/plugin-detail-view.js";
import type { WebuiSkillDetailHeader } from "./SkillDetailDialog.js";
import { PluginItemDialog } from "./PluginItemDialog.js";
import {
  projectWebuiPluginCatalogue,
  type WebuiPluginCatalogueRow,
} from "../projection/catalogue-view.js";
import {
  buildPluginMarketplaceSections,
  PluginMarketplace,
  PluginMarketplaceFilters,
} from "./PluginMarketplace.js";
import {
  PluginManagementFilters,
  PluginManagementList,
} from "./PluginManagementList.js";
import { PluginPageLayout } from "./PluginPageLayout.js";
import type {
  WebuiPluginGithubSource,
  WebuiPluginIntent,
} from "../contracts/plugin-actions.js";
import { MiniAppAppsList } from "../../miniapp/ui/MiniAppAppsList.public.js";
import { useWebuiMiniAppCatalogueSummary } from "../../miniapp/bindings/use-miniapp-catalogue.public.js";
import {
  FeedbackBusy,
} from "../../../ui/feedback.js";
import { useWebuiToastError } from "../../../ui/toast.js";
import { WebuiButton, WebuiIconButton } from "../../../ui/button.js";
import { WebuiPage } from "../../../ui/page.js";
import { WebuiSegmentedControl } from "../../../ui/segmented-control.js";
import { scrollWebuiContainerTo } from "../../../bindings/browser-effects.js";

type Area = "plugins" | "skills" | "apps" | "mcp" | "agents";
type PluginCatalogueSelection = {
  readonly area: Area;
  readonly view: "market" | "personal";
  readonly query: string;
};
type PluginDetailIdentity = {
  readonly kind: "mcp-server";
  readonly name: string;
  readonly selection: PluginCatalogueSelection;
  readonly attachment: number;
};
type PluginPreviewIdentity = {
  readonly kind: "github-import-preview";
  readonly url: string;
  readonly attachment: number;
  readonly request: number;
};
const sameSelection = (
  left: PluginCatalogueSelection,
  right: PluginCatalogueSelection,
): boolean =>
  left.area === right.area &&
  left.view === right.view &&
  left.query === right.query;

export function PluginCatalogue({
  initialArea = "plugins",
  onChatWithAgent,
  selectedSessionId,
}: {
  readonly initialArea?: Area;
  readonly onChatWithAgent?: (name: string) => Promise<void>;
  readonly selectedSessionId?: string;
}): ReactElement {
  const [area, setArea] = useState<Area>(initialArea);
  const [view, setView] = useState<"market" | "personal">("market");
  const [managementOpen, setManagementOpen] = useState(false);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const pluginPageRef = useRef<HTMLElement>(null);
  const selectionRef = useRef<PluginCatalogueSelection>({
    area,
    view,
    query,
  });
  selectionRef.current = { area, view, query };
  const dialogAttachmentRef = useRef(0);
  const pluginPreviewRequestRef = useRef(0);
  const [showAllCatalogue, setShowAllCatalogue] = useState(true);
  /* Local form-level messages only. A load or mutation failure belongs to the
   * application plugin owner and is read from its snapshot. */
  const [localError, setLocalError] = useState("");
  const [dialog, setDialog] = useState<"mcp" | "agent" | "skill" | null>(null);
  const [editing, setEditing] = useState<Row | undefined>();
  const [selectedAgent, setSelectedAgent] = useState<Row | undefined>();
  const [pluginUrl, setPluginUrl] = useState("");
  const [pluginPreview, setPluginPreview] = useState<Row | undefined>();
  const [pluginImportDialog, setPluginImportDialog] = useState(false);
  /* The open detail. Only the attachment identity is local: the read, the cache
   * and the install belong to the plugin owner (`plugin-workflows.ts`). */
  const [detailTarget, setDetailTarget] = useState<
    { readonly pluginName: string; readonly source?: number; readonly marketplace?: string } | null
  >(null);
  const [detail, setDetail] = useState<WebuiPluginDetailView | undefined>();
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [skillTarget, setSkillTarget] = useState<
    { readonly skillName: string; readonly locationUri?: string; readonly installUrl?: string; readonly added: boolean } | null
  >(null);
  const [skillHeader, setSkillHeader] = useState<WebuiSkillDetailHeader | undefined>();
  const [skillContent, setSkillContent] = useState("");
  const [skillError, setSkillError] = useState("");
  const [skillLoading, setSkillLoading] = useState(false);

  const attachItemDialog = (): number => {
    dialogAttachmentRef.current += 1;
    return dialogAttachmentRef.current;
  };
  const detachItemDialog = (): void => {
    dialogAttachmentRef.current += 1;
    setDialog(null);
  };
  const attachPluginImportDialog = (): number => {
    dialogAttachmentRef.current += 1;
    pluginPreviewRequestRef.current += 1;
    return dialogAttachmentRef.current;
  };
  const detachPluginImportDialog = (): void => {
    dialogAttachmentRef.current += 1;
    pluginPreviewRequestRef.current += 1;
    setPluginImportDialog(false);
  };

  // The plugin manager's listings and mutations belong to the application
  // plugin owner. This component submits named intents and reads
  // the snapshot; only detail/preview attachment identities stay local so a
  // late answer cannot populate a replacement dialog.
  const workflows = useWebuiPluginWorkflows();
  const snapshot = useWebuiPluginWorkflowsState();
  const miniAppCatalogue = useWebuiMiniAppCatalogueSummary();
  const listing = snapshot.listing;
  const data = listing.rows;
  const marketPluginTotal = listing.pluginTotal ?? 0;
  /* The skill hub reports `hasMore`/`nextCursor` where the plugin marketplace
   * reports a `pluginTotal`, so a skill count is only known to be exact when the
   * listing came back complete. `null` means "the total is not knowable from
   * this response" and the label falls back to a bare 「查看全部技能」. */
  const marketSkillTotal = listing.skillTotal ?? null;
  const tagDefinitions = listing.tagDefinitions ?? [];
  // A mutation must not lock unrelated controls while the runtime command and
  // its follow-up listing are in flight. Keep only selection reads as a form
  // busy state; mutation progress is reported independently below.
  const busy = listing.loading;
  const error = localError || snapshot.mutationError || listing.error || "";
  /* The catalogue's failure is an event, not a state: it is said once and the
   * catalogue keeps its rows. */
  useWebuiToastError(error, { testId: "plugin-catalogue-error" });
  const reload = async (): Promise<void> => {
    if (area === "apps") {
      await Promise.all([
        workflows?.loadListing({ area: "plugins", view: "personal", query, category: "" }),
        miniAppCatalogue.refresh(),
      ]);
    } else await workflows?.loadListing({ area, view, query, category: "" });
  };
  useEffect(() => {
    if (area === "apps") {
      void workflows?.loadListing({ area: "plugins", view: "personal", query, category: "" });
      return;
    }
    void workflows?.loadListing({ area, view, query, category: "" });
  }, [area, view, query, workflows]);
  const catalogueView = useMemo(
    () =>
      projectWebuiPluginCatalogue({
        data,
        query,
        area,
        view,
        pluginTotal: marketPluginTotal,
        skillTotal: marketSkillTotal,
      }),
    [area, data, marketPluginTotal, marketSkillTotal, query, view],
  );
  const filtered = useMemo(
    () => catalogueView.rows.map((row) => row.source),
    [catalogueView.rows],
  );
  const installedMiniApps = useMemo(
    () => catalogueView.rows.filter((row) =>
      Array.isArray(row.source.tags) && row.source.tags.some((tag: unknown) =>
        !!tag && typeof tag === "object" && (tag as { key?: unknown }).key === "miniapp")),
    [catalogueView.rows],
  );
  /* Plugins and skills are two catalogues rendered by one page, so they share
   * every layout decision. `isMarketCatalogue` is the single condition that
   * says "this is the marketplace page rather than a management list" — the
   * two-column card grid, the shared 768px measure and the 「查看全部」 preview
   * are all keyed off it, which is what keeps 技能 laid out exactly like 插件. */
  const { isMarketCatalogue, marketTotal } = catalogueView;
  const marketplaceSections = useMemo(
    () => area === "plugins" && view === "market"
      ? buildPluginMarketplaceSections(catalogueView.rows, tagDefinitions, query)
      : [],
    [area, catalogueView.rows, query, tagDefinitions, view],
  );
  useEffect(() => {
    if (!isMarketCatalogue || area !== "plugins" || marketplaceSections.length === 0) return;
    const page = pluginPageRef.current;
    const container = page?.querySelector<HTMLElement>(".webui-plugin-page-scroll");
    if (!container) return;
    const sections = marketplaceSections.flatMap((section) => {
      const element = [...container.querySelectorAll<HTMLElement>("[data-plugin-category-section]")]
        .find((candidate) => candidate.dataset.pluginCategorySection === section.value);
      return element ? [{ value: section.value, element }] : [];
    });
    if (!sections.length) return;
    setCategory((current) => sections.some((section) => section.value === current) ? current : sections[0]!.value);
    let frame = 0;
    const update = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const threshold = container.getBoundingClientRect().top + 8;
        let active = sections[0]!.value;
        for (const section of sections) {
          if (section.element.getBoundingClientRect().top > threshold) break;
          active = section.value;
        }
        if (container.scrollTop + container.clientHeight >= container.scrollHeight - 1) {
          active = sections.at(-1)!.value;
        }
        setCategory(active);
      });
    };
    container.addEventListener("scroll", update, { passive: true });
    update();
    return () => {
      container.removeEventListener("scroll", update);
      cancelAnimationFrame(frame);
    };
  }, [area, isMarketCatalogue, marketplaceSections]);
  const scrollToMarketplaceCategory = (value: string): void => {
    const page = pluginPageRef.current;
    const container = page?.querySelector<HTMLElement>(".webui-plugin-page-scroll");
    const element = [...(page?.querySelectorAll<HTMLElement>("[data-plugin-category-section]") ?? [])]
      .find((candidate) => candidate.dataset.pluginCategorySection === value);
    if (!container || !element) return;
    setCategory(value);
    scrollWebuiContainerTo(
      container,
      container.scrollTop + element.getBoundingClientRect().top - container.getBoundingClientRect().top - 8,
    );
  };
  // When the total is unknown the affordance is still offered once the fetched
  // page itself overflows the preview, so the control is never gated on a
  // number this response could not supply.
  const visibleMarketTotal = catalogueView.visibleMarketTotal;
  const searchLabel = managementOpen
    ? area === "mcp"
      ? "搜索MCP"
      : area === "skills"
        ? "搜索技能"
        : area === "agents"
          ? "搜索Agent"
          : area === "apps"
            ? "搜索应用"
            : "搜索插件"
    : isMarketCatalogue
      ? area === "skills"
        ? "搜索技能"
        : "搜索插件"
      : undefined;
  const mutate = async (intent: WebuiPluginIntent): Promise<boolean> => {
    try {
      if (!workflows)
        throw new Error("Plugin management is not connected to the runtime");
      await workflows.runIntent(intent);
      return true;
    } catch {
      // The owner records the failure and reloads; this only reports it.
      return false;
    }
  };
  /**
   * Open one catalogue entry's detail.
   *
   * The request id is the attachment identity: a slower answer for a previously
   * opened entry cannot fill the dialog that replaced it.
   */
  const openPluginDetail = (target: {
    readonly pluginName: string;
    readonly source?: number;
    readonly marketplace?: string;
  }): void => {
    const request = pluginPreviewRequestRef.current + 1;
    pluginPreviewRequestRef.current = request;
    setDetailTarget(target);
    setDetail(undefined);
    setDetailError("");
    setDetailLoading(true);
    if (!workflows) {
      setDetailLoading(false);
      setDetailError("插件管理未连接到运行时");
      return;
    }
    void workflows
      .getMarketplacePlugin({
        pluginName: target.pluginName,
        ...(target.source === undefined ? {} : { source: target.source }),
        ...(target.marketplace === undefined ? {} : { marketplace: target.marketplace }),
      })
      .then((result) => {
        if (pluginPreviewRequestRef.current !== request) return;
        setDetail(projectWebuiPluginDetail(result));
      })
      .catch((cause: unknown) => {
        if (pluginPreviewRequestRef.current !== request) return;
        setDetailError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => {
        if (pluginPreviewRequestRef.current !== request) return;
        setDetailLoading(false);
      });
  };
  const closePluginDetail = (): void => {
    pluginPreviewRequestRef.current += 1;
    setDetailTarget(null);
    setDetail(undefined);
    setDetailError("");
    setDetailLoading(false);
  };
  /**
   * Open one skill's detail.
   *
   * The body is read with `includeBody`, so the preview and the code tab show
   * the same text rather than one tab being filled from a second read. A skill
   * whose source holds no body answers with content absent, and the dialog says
   * so instead of rendering an empty preview.
   */
  const openSkillDetail = (target: {
    readonly skillName: string;
    readonly locationUri?: string;
    readonly installUrl?: string;
    readonly added: boolean;
    readonly displayName?: string;
    readonly description?: string;
    readonly author?: string;
    readonly sourceLabel?: string;
    readonly useCount?: number;
  }): void => {
    const request = pluginPreviewRequestRef.current + 1;
    pluginPreviewRequestRef.current = request;
    setSkillTarget({
      skillName: target.skillName,
      added: target.added,
      ...(target.locationUri === undefined ? {} : { locationUri: target.locationUri }),
      ...(target.installUrl === undefined ? {} : { installUrl: target.installUrl }),
    });
    setSkillHeader({
      skillName: target.skillName,
      displayName: target.displayName || target.skillName,
      installed: target.added,
      ...(target.description === undefined ? {} : { description: target.description }),
      ...(target.author === undefined ? {} : { author: target.author }),
      ...(target.sourceLabel === undefined ? {} : { sourceLabel: target.sourceLabel }),
      ...(target.useCount === undefined ? {} : { useCount: target.useCount }),
    });
    setSkillContent("");
    setSkillError("");
    setSkillLoading(true);
    if (!workflows) {
      setSkillLoading(false);
      setSkillError("插件管理未连接到运行时");
      return;
    }
    void workflows
      .getSkill({
        skillName: target.skillName,
        includeBody: true,
        ...(target.locationUri === undefined ? {} : { locationUri: target.locationUri }),
      })
      .then((result) => {
        if (pluginPreviewRequestRef.current !== request) return;
        const record = result && typeof result === "object" ? (result as Record<string, unknown>) : {};
        const content = typeof record.content === "string" ? record.content : "";
        setSkillContent(content);
      })
      .catch((cause: unknown) => {
        if (pluginPreviewRequestRef.current !== request) return;
        setSkillError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => {
        if (pluginPreviewRequestRef.current !== request) return;
        setSkillLoading(false);
      });
  };
  const closeSkillDetail = (): void => {
    pluginPreviewRequestRef.current += 1;
    setSkillTarget(null);
    setSkillHeader(undefined);
    setSkillContent("");
    setSkillError("");
    setSkillLoading(false);
  };
  /**
   * Route one catalogue row to the detail it has.
   *
   * A plugin row names a plugin and its source; a skill row names a skill and
   * the root it was found in, and carries whether it is already added. The row
   * decides which detail opens, so the two lists share one affordance.
   */
  const openRowDetail = (row: WebuiPluginCatalogueRow): void => {
    const item = row.source;
    if (area === "skills") {
      const creator = row.creatorInfo;
      const author = creator ? read(creator, "userName", "user_name") : "";
      const useCount = typeof item.useCount === "number" ? item.useCount : undefined;
      const installUrl = read(item, "url", "sourceUrl", "source_url");
      openSkillDetail({
        skillName: row.name,
        added: view === "personal" ? true : item.added === true,
        ...(row.locationUri ? { locationUri: row.locationUri } : {}),
        ...(installUrl ? { installUrl } : {}),
        ...(row.description ? { description: row.description } : {}),
        ...(author ? { author } : {}),
        ...(useCount === undefined ? {} : { useCount }),
      });
      return;
    }
    openPluginDetail({
      pluginName: row.name,
      ...(row.pluginSource === undefined ? {} : { source: row.pluginSource }),
    });
  };
  const confirmMutation = (label: string, intent: WebuiPluginIntent) => {
    if (window.confirm(`确定${label}？此操作会立即影响本地配置。`))
      return mutate(intent);
    return undefined;
  };
  const nameOf = (item: Row) =>
    read(
      item,
      "name",
      "pluginName",
      "plugin_name",
      "pluginId",
      "displayName",
      "display_name",
    );
  const activeAgent = selectedAgent
    ? filtered.find((item) => nameOf(item) === nameOf(selectedAgent)) ?? filtered[0]
    : filtered[0];
  const chatWithAgent = async (agent: Row) => {
    if (!onChatWithAgent) return;
    try {
      await onChatWithAgent(nameOf(agent));
    } catch (cause) {
      setLocalError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  /**
   * Open the MCP form for one server.
   *
   * The row's list entry carries a summary; the form needs the server's full
   * config, so a detail read runs first. A failed read is reported and the form
   * stays closed — showing a half-populated form would look like the server has
   * no command or url.
   */
  const prepareMcp = async (item: Row) => {
    const identity: PluginDetailIdentity = {
      kind: "mcp-server",
      name: nameOf(item),
      selection: selectionRef.current,
      attachment: attachItemDialog(),
    };
    const isAttached = (): boolean =>
      identity.kind === "mcp-server" &&
      identity.attachment === dialogAttachmentRef.current &&
      sameSelection(identity.selection, selectionRef.current);
    try {
      const detail = await workflows?.getMcpServer(identity.name);
      if (!isAttached()) return;
      setEditing((detail && typeof detail === "object" ? detail : item) as Row);
    } catch (cause) {
      if (isAttached())
        setLocalError(cause instanceof Error ? cause.message : String(cause));
      return;
    }
    if (isAttached()) setDialog("mcp");
  };
  const previewPlugin = async () => {
    const identity: PluginPreviewIdentity = {
      kind: "github-import-preview",
      url: pluginUrl.trim(),
      attachment: dialogAttachmentRef.current,
      request: ++pluginPreviewRequestRef.current,
    };
    const isAttached = (): boolean =>
      identity.kind === "github-import-preview" &&
      identity.attachment === dialogAttachmentRef.current &&
      identity.request === pluginPreviewRequestRef.current &&
      pluginUrl.trim() === identity.url &&
      pluginImportDialog;
    try {
      setLocalError("");
      const result = await workflows?.previewGithubPlugin({
        url: identity.url,
      });
      if (!isAttached()) return;
      setPluginPreview(result as Row);
    } catch (cause) {
      if (isAttached())
        setLocalError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  const importPlugin = async () => {
    const source = pluginPreview?.source;
    if (!source || typeof source !== "object") return;
    const attachment = dialogAttachmentRef.current;
    if (
      await mutate({
        kind: "importGithubPlugin",
        source: source as WebuiPluginGithubSource,
      })
    ) {
      if (attachment !== dialogAttachmentRef.current) return;
      detachPluginImportDialog();
      setPluginPreview(undefined);
    }
  };

  // Switching the marketplace catalogue. The plugin category filter belongs to
  // the plugin list, so it is cleared with the switch rather than left applied
  // to a list it cannot narrow.
  const selectMarketCatalog = (catalog: "plugins" | "skills") => {
    setArea(catalog);
    setView("market");
    setCategory("");
    setShowAllCatalogue(true);
  };

  const openCreate = (target: Area) => {
    attachItemDialog();
    setArea(target);
    setView("personal");
    setManagementOpen(true);
    setCreateMenuOpen(false);
    // Opening a form is now just: no item, show this form. The drafts seed
    // themselves from `editing`, so there is nothing to clear here beyond the
    // item the previous form may have been editing.
    setEditing(undefined);
    setDialog(
      target === "mcp" ? "mcp" : target === "agents" ? "agent" : "skill",
    );
  };

  return (
    <WebuiPage
      ref={pluginPageRef}
      as="section"
      kind="content"
      aria-busy={listing.loading || undefined}
      className={`webui-plugin-management ${managementOpen ? "is-managing" : "is-marketplace"} ${area === "skills" ? "is-skills" : ""}`}
      data-testid="plugin-management"
    >
      {/* Two elements because the bar is pinned: the header is the sticky,
       * full-bleed, opaque surface, and the row inside it keeps the width the
       * content is laid out against. */}
      <header className="webui-plugin-header">
        {managementOpen ? (
          <WebuiButton
            variant="quiet-secondary"
            size="inline"
            className="webui-plugin-management-back"
            onClick={() => {
              setManagementOpen(false);
              setArea("plugins");
              setView("market");
            }}
            aria-label="返回"
          >
            ‹ 插件
          </WebuiButton>
        ) : null}
        <div className="webui-plugin-header-inner">
          {managementOpen ? (
            <>
              <h1>管理</h1>
              <WebuiDropdown
          managed
          managedLayerId="plugin-catalogue"
                open={createMenuOpen}
                onOpen={() => setCreateMenuOpen(true)}
                onClose={() => setCreateMenuOpen(false)}
                role="menu"
                ariaLabel="创建"
                wrapperClassName="webui-plugin-create-anchor webui-plugin-management-create-anchor"
                className="webui-plugin-create-menu"
                // The menu hung off the anchor's right edge (`right: 0`).
                align="end"
                trigger={(triggerProps) => { const { ref, ...rest } = triggerProps; return (
                  <WebuiButton
                    variant="primary"
                    size="compact"
                    {...rest}
                    ref={ref}
                    className="h-[34px]"
                    data-testid="plugin-create-trigger"
                  >
                    ＋ 创建
                  </WebuiButton>
                ); }}
              >
                <WebuiMenuItem
                  onClick={() => {
                    attachPluginImportDialog();
                    setPluginImportDialog(true);
                    setCreateMenuOpen(false);
                    setPluginUrl("");
                    setPluginPreview(undefined);
                  }}
                >
                  从 Git 仓库导入插件
                </WebuiMenuItem>
                <WebuiMenuItem onClick={() => openCreate("skills")}>
                  录入技能
                </WebuiMenuItem>
                <WebuiMenuItem onClick={() => openCreate("mcp")}>
                  添加 MCP server
                </WebuiMenuItem>
                <WebuiMenuItem onClick={() => openCreate("agents")}>
                  创建 Agent
                </WebuiMenuItem>
              </WebuiDropdown>
            </>
          ) : (
            <>
              {/* The marketplace is a catalogue of two kinds of thing, so the
               * header picks one: plugins, or skills. They used to share a single
               * page with the skills appended below the plugin grid, which meant
               * one list to scroll and one search box claiming to cover both.
               * What is installed is no longer the 个人 half of a 市场/个人 pair —
               * that pair is gone. The 管理 button in the same button group opens
               * the management view, which is where installed plugins live. */}
              <WebuiSegmentedControl
                ariaLabel="插件与技能"
                className="min-w-0"
                options={[
                  { value: "plugins", label: "插件" },
                  { value: "skills", label: "技能" },
                ]}
                value={area === "skills" ? "skills" : "plugins"}
                onChange={(nextArea) => selectMarketCatalog(nextArea)}
              />
              <div className="webui-plugin-create-anchor">
                <WebuiIconButton
                  label="刷新插件市场"
                  tone="surface"
                  onClick={reload}
                >
                  ⟳
                </WebuiIconButton>
                {/* The management entry is an action of its own, not a quiet
                 * label on the page: it fills like the row actions below it
                 * (安装 / 已安装), so the header and the list speak one
                 * language. */}
                <WebuiButton
                  variant="secondary"
                  size="compact"
                  contentGap="compact"
                  className="min-w-[92px]"
                  data-testid="plugin-manage-trigger"
                  onClick={() => {
                    setManagementOpen(true);
                    setView("personal");
                  }}
                >
                  <IconSettings aria-hidden="true" size={18} stroke={1.7} />
                  管理
                </WebuiButton>
              </div>
            </>
          )}
        </div>
      </header>
      <PluginPageLayout
        categories={isMarketCatalogue && area === "plugins" ? (
          <PluginMarketplaceFilters
            sections={marketplaceSections}
            category={category}
            onCategorySelect={scrollToMarketplaceCategory}
          />
        ) : managementOpen ? (
          <PluginManagementFilters
            area={area}
            rowCount={area === "apps" ? installedMiniApps.length : data.length}
            onAreaChange={(nextArea) => {
              setLocalError("");
              setArea(nextArea);
              setView("personal");
            }}
          />
        ) : null}
        searchLabel={searchLabel}
        query={query}
        onQueryChange={setQuery}
      >
      {area === "plugins" && view === "personal" && !managementOpen ? (
        <h2 className="webui-plugin-market-heading">插件</h2>
      ) : null}
      {area === "agents" && listing.loading ? (
        <FeedbackBusy label="加载中…" />
      ) : area === "agents" ? (
        <div className="webui-agent-editor">
          <div className="webui-agent-list">
            <div className="webui-agent-list-heading">全部 Agent</div>
            {filtered.map((item) => (
              <WebuiButton
                variant="selectable-row"
                size="row"
                className="webui-agent-list-item w-full gap-2.5 overflow-hidden"
                key={nameOf(item)}
                aria-pressed={activeAgent !== undefined && nameOf(activeAgent) === nameOf(item)}
                onClick={() => {
                  attachItemDialog();
                  setEditing(item);
                  setSelectedAgent(item);
                  setDialog("agent");
                }}
              >
                <WebuiAgentAvatar agent={item} size="small" />
                <span>
                  {read(item, "displayName", "display_name") || nameOf(item)}
                </span>
              </WebuiButton>
            ))}
            <WebuiButton
              variant="quiet-secondary"
              size="row"
              className="mt-1 w-full gap-2.5 text-left"
              onClick={() => {
                attachItemDialog();
                setEditing(undefined);
                setDialog("agent");
              }}
            >
              <IconPlus aria-hidden="true" size={16} stroke={1.7} /> 创建 Agent
            </WebuiButton>
          </div>
          {/*
            The agent detail is a view, not a second editor. It used to carry
            its own name/model/prompt fields — a second copy of the same draft
            the dialog owns — and the two could disagree, because saving one left
            the other showing stale values. What it shows now it reads from the
            row; the draft lives in `AgentForm`, once.
          */}
          <div className="webui-agent-detail">
            <div className="webui-agent-fields">
              <div className="webui-agent-avatar-field">
                头像
                <WebuiAgentAvatar agent={activeAgent} size="small" />
              </div>
              <div>
                名称
                <span data-testid="webui-agent-detail-name">
                  {read(
                    activeAgent ?? {},
                    "name",
                    "displayName",
                    "display_name",
                  )}
                </span>
              </div>
              <div className="webui-agent-model-field">
                模型
                <span data-testid="webui-agent-detail-model">
                  {readWebuiAgentModel(activeAgent ?? {}) || "—"}
                </span>
              </div>
              <div>
                描述
                <span data-testid="webui-agent-detail-description">
                  {read(activeAgent ?? {}, "description") || "—"}
                </span>
              </div>
              <div>
                系统提示词
                <span data-testid="webui-agent-detail-prompt">
                  {read(activeAgent ?? {}, "systemPrompt", "system_prompt")}
                </span>
              </div>
              <div className="webui-agent-actions">
                {activeAgent ? (
                  <WebuiButton
                    variant="danger"
                    size="compact"
                    onClick={() =>
                      confirmMutation("删除 Agent", {
                        kind: "deleteAgent",
                        name: nameOf(activeAgent),
                      })
                    }
                  >
                    删除
                  </WebuiButton>
                ) : (
                  <span />
                )}
                <WebuiButton
                  variant="outline"
                  size="compact"
                  disabled={busy || !activeAgent}
                  onClick={() => {
                    attachItemDialog();
                    setEditing(activeAgent);
                    setDialog("agent");
                  }}
                >
                  编辑
                </WebuiButton>
                {activeAgent && onChatWithAgent ? (
                  <WebuiButton
                    variant="surface-quiet"
                    size="compact"
                    disabled={busy}
                    onClick={() => chatWithAgent(activeAgent)}
                  >
                    和他对话
                  </WebuiButton>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      ) : isMarketCatalogue && (area === "plugins" || area === "skills") ? (
        <>
          <PluginMarketplace
            area={area}
            rows={catalogueView.rows}
            marketTotal={marketTotal}
            visibleMarketTotal={visibleMarketTotal}
            loading={listing.loading}
            sections={area === "plugins" ? marketplaceSections : undefined}
            showAll={showAllCatalogue}
            onToggleAll={() => setShowAllCatalogue((value) => !value)}
            onIntent={(intent) => mutate(intent)}
            onOpenDetail={openRowDetail}
          />
        </>
      ) : area === "apps" ? (
        /* The installed plugin catalogue supplies Mini App identity and icons;
           the Mini App business supplies runtime state and lifecycle actions. */
        <MiniAppAppsList
          selectedSessionId={selectedSessionId}
          installedPlugins={installedMiniApps}
          query={query}
        />
      ) : (
        <PluginManagementList
          area={area}
          rows={catalogueView.rows}
          loading={listing.loading}
          onMutate={(intent) => mutate(intent)}
          onConfirmMutation={confirmMutation}
          onPrepareMcp={prepareMcp}
          onOpenDetail={openRowDetail}
        />
      )}
      <PluginItemDialog
          open={dialog !== null}
          dialog={dialog ?? "mcp"}
          editing={editing}
          onSubmit={mutate}
          {...(onChatWithAgent ? { onChatWithAgent } : {})}
          onClose={detachItemDialog}
        />
      <PluginDetailDialog
        open={detailTarget !== null}
        loading={detailLoading}
        {...(detailError ? { error: detailError } : {})}
        {...(detail ? { detail } : {})}
        busy={busy}
        onClose={closePluginDetail}
        onInstall={() => {
          if (!detail) return;
          void mutate({
            kind: "installPlugin",
            pluginName: detail.name,
            ...(detailTarget?.source === undefined ? {} : { source: detailTarget.source }),
          });
        }}
        /*
          No showcase handler: this client has no route from the catalogue into
          a composer, so the pills render disabled with their reference styling
          rather than starting a turn through a handler that does not exist.
        */
        onOpenSkill={(skill: WebuiPluginSkillRow) =>
          openSkillDetail({
            skillName: skill.name,
            added: view === "personal",
            ...(skill.description ? { description: skill.description } : {}),
          })
        }
      />
      <SkillDetailDialog
        open={skillTarget !== null}
        loading={skillLoading}
        {...(skillError ? { error: skillError } : {})}
        {...(skillHeader ? { header: skillHeader } : {})}
        content={skillContent}
        contentNote="该技能的来源没有提供 SKILL.md 内容。"
        busy={busy}
        onClose={closeSkillDetail}
        onInstall={() => {
          if (!skillTarget?.installUrl) return;
          void mutate({
            kind: "installSkill",
            url: skillTarget.installUrl,
            ...(skillHeader ? { displayName: skillHeader.displayName } : {}),
          });
        }}
      />
      <PluginImportDialog
          open={pluginImportDialog}
          url={pluginUrl}
          onUrlChange={(value) => {
            attachPluginImportDialog();
            setPluginUrl(value);
            setPluginPreview(undefined);
          }}
          preview={pluginPreview}
          error={error}
          busy={busy}
          onPreview={previewPlugin}
          onImport={importPlugin}
          onClose={detachPluginImportDialog}
        />
      </PluginPageLayout>
    </WebuiPage>
  );
}
