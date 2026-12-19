import { useId, type ReactElement } from "react";
import { IconFileCode } from "@tabler/icons-react";
import { useWebuiPluginWorkflows } from "../../../bindings/use-query-state.js";
import { MarketplaceCategory } from "@mavis/protocol/local";
import type { WebuiPluginCatalogueRow } from "../projection/catalogue-view.js";
import type { WebuiPluginIntent } from "../contracts/plugin-actions.js";
import { readWebuiPluginRow as read } from "../contracts/plugin-rows.js";
import { FeedbackEmpty, FeedbackSkeleton } from "../../../ui/feedback.js";
import { WebuiButton } from "../../../ui/button.js";
import { WebuiDisclosure, WebuiMotion, WebuiSkeletonProjection } from "../../../ui/page.js";
import {
  PluginRow,
  PluginRowActions,
  PluginRowCopy,
  PluginRowIcon,
  PluginRowList,
} from "../../plugins/ui/PluginRow.public.js";
import { webuiPluginIconSource } from "./PluginIconSource.public.js";

const MARKET_PREVIEW_COUNT = 8;
const categoryDefinitions: readonly { value: number; label: string }[] = [
  { value: MarketplaceCategory.OFFICE, label: "办公" },
  { value: MarketplaceCategory.STUDIO, label: "创作" },
  { value: MarketplaceCategory.DESIGN_AND_SITES, label: "设计与网站" },
  { value: MarketplaceCategory.CODE, label: "代码" },
  { value: MarketplaceCategory.BUSINESS, label: "商业" },
  { value: MarketplaceCategory.SALES, label: "销售" },
  { value: MarketplaceCategory.PRODUCTIVITY, label: "效率" },
  { value: MarketplaceCategory.SCIENCE_AND_HEALTHCARE, label: "科学与医疗" },
  { value: MarketplaceCategory.EDUCATION, label: "教育" },
  { value: MarketplaceCategory.OTHER, label: "其他" },
];

export interface PluginMarketplaceSection {
  readonly value: string;
  readonly label: string;
  readonly rows: readonly WebuiPluginCatalogueRow[];
}

export function buildPluginMarketplaceSections(
  rows: readonly WebuiPluginCatalogueRow[],
  tags: readonly { readonly key: string; readonly displayName: string }[],
  query: string,
): PluginMarketplaceSection[] {
  const sections: PluginMarketplaceSection[] = [];
  if (!query) sections.push({ value: "featured", label: "精选", rows: rows.slice(0, 40) });
  for (const tag of tags) {
    const tagged = rows.filter((row) => Array.isArray(row.source.tags) && row.source.tags.some(
      (entry: unknown) => !!entry && typeof entry === "object" && (entry as { key?: unknown }).key === tag.key,
    ));
    if (tagged.length) sections.push({ value: `tag:${tag.key}`, label: tag.displayName, rows: tagged });
  }
  for (const definition of categoryDefinitions) {
    const matching = rows.filter((row) => {
      const category = row.source.category;
      if (definition.value === MarketplaceCategory.OTHER) {
        return typeof category !== "number" || !categoryDefinitions.some((item) => item.value === category)
          ? true
          : category === definition.value;
      }
      return category === definition.value;
    });
    if (matching.length) sections.push({ value: `category:${definition.value}`, label: definition.label, rows: matching });
  }
  return sections;
}

function PluginMarketCard({
  area,
  row,
  index,
  onIntent,
  onOpenDetail,
}: {
  readonly area: "plugins" | "skills";
  readonly row: WebuiPluginCatalogueRow;
  readonly index: number;
  readonly onIntent: (intent: WebuiPluginIntent) => void | Promise<unknown>;
  /**
   * Open this row's detail.
   *
   * An explicit affordance rather than a click target on the whole card: the
   * card already holds an install button, and a nested control inside a click
   * region makes "install" and "open" one ambiguous gesture. The reference
   * surface opens on card click; this one names the action so the two commands
   * stay separate, which is the one interaction difference this port declares.
   */
  readonly onOpenDetail?: ((row: WebuiPluginCatalogueRow) => void) | undefined;
}): ReactElement {
  const workflows = useWebuiPluginWorkflows();
  const warmDetail = () => {
    if (area !== "plugins" || !row.name) return;
    // The owner shares this promise with the click and evicts failed reads.
    void workflows?.getMarketplacePlugin({
      pluginName: row.name,
      ...(row.pluginSource === undefined ? {} : { source: row.pluginSource }),
      ...(row.marketplace === undefined ? {} : { marketplace: row.marketplace }),
    }).catch(() => undefined);
  };
  const item = row.source;
  const name = row.name || `item-${index}`;
  const iconSource = webuiPluginIconSource(row.iconUrl);
  const pluginIntent = (
    kind: "installPlugin" | "enablePlugin" | "disablePlugin",
  ): WebuiPluginIntent => ({
    kind,
    pluginName: name,
    ...(row.pluginSource === undefined ? {} : { source: row.pluginSource }),
  });
  return (
    <PluginRow
      hoverable
      key={`${area}-${name}`}
    >
    <PluginRowIcon
      className={area === "skills" ? "webui-plugin-icon--skill" : undefined}
    >
        {area === "skills" ? (
          <span className="webui-plugin-skill-icon-tile">
            <IconFileCode aria-hidden="true" size={22} stroke={1.5} />
          </span>
        ) : iconSource ? (
          <>
            <img
              src={iconSource}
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
        {/*
          The reference opens the entry when its card is clicked. A card-wide click
          region would nest under the install button, so the entry point is the
          name itself: one button, one action, and the install button stays a
          sibling rather than a child of a click target.
        */}
        <h2>
          {onOpenDetail ? (
            <button
              type="button"
              className="webui-plugin-row-open"
              data-testid="plugin-open-detail"
              onPointerEnter={warmDetail}
              onFocus={warmDetail}
              onClick={() => onOpenDetail(row)}
            >
              {read(item, "displayName", "display_name") || name}
            </button>
          ) : (
            read(item, "displayName", "display_name") || name
          )}
        </h2>
        <p>{row.description || read(item, "transport")}</p>
      </PluginRowCopy>
      {area === "plugins" ? (
        <WebuiButton
          className="webui-plugin-row-action"
          variant="secondary"
          size="compact"
          disabled={item.installed === true}
          onClick={() => onIntent(pluginIntent("installPlugin"))}
        >
          {item.installed === true ? "已安装" : "安装"}
        </WebuiButton>
      ) : (
        <WebuiButton
          className="webui-plugin-row-action"
          variant="secondary"
          size="compact"
          disabled={
            item.added === true ||
            !read(item, "url", "sourceUrl", "source_url", "gitUrl", "git_url")
          }
          onClick={() =>
            onIntent({
              kind: "installSkill",
              url: read(item, "url", "sourceUrl", "source_url") || read(item, "gitUrl", "git_url"),
              displayName: read(item, "displayName", "display_name") || undefined,
              publisherSourceType:
                typeof item.publisherSourceType === "number"
                  ? item.publisherSourceType
                  : typeof item.source_type === "number"
                    ? item.source_type
                    : undefined,
              isFromGit: item.isFromGit === true || item.is_from_git === true,
              ...(row.creatorInfo ? { creatorInfo: row.creatorInfo } : {}),
            })
          }
        >
          {item.added === true ? "已添加" : "添加"}
        </WebuiButton>
      )}
    </PluginRow>
  );
}

export function PluginMarketplaceFilters({
  sections,
  category,
  onCategorySelect,
}: {
  readonly sections: readonly PluginMarketplaceSection[];
  readonly category: string;
  readonly onCategorySelect: (category: string) => void;
}): ReactElement {
  return (
    <nav className="webui-plugin-category-filter" aria-label="市场分类">
      {sections.map((item) => (
        <WebuiButton
          variant="segmented"
          size="inline-dense"
          type="button"
          key={item.value}
          aria-pressed={category === item.value}
          onClick={() => onCategorySelect(item.value)}
        >
          {item.label}
        </WebuiButton>
      ))}
    </nav>
  );
}
export function PluginMarketplace({
  area,
  rows,
  marketTotal,
  visibleMarketTotal,
  showAll,
  onToggleAll,
  onIntent,
  hideToggle = false,
  loading = false,
  sections,
  onOpenDetail,
}: {
  readonly area: "plugins" | "skills";
  readonly rows: readonly WebuiPluginCatalogueRow[];
  readonly marketTotal: number | null;
  readonly visibleMarketTotal: number;
  readonly showAll: boolean;
  readonly onToggleAll: () => void;
  readonly onIntent: (intent: WebuiPluginIntent) => void | Promise<unknown>;
  readonly hideToggle?: boolean;
  readonly loading?: boolean;
  readonly sections?: readonly PluginMarketplaceSection[];
  readonly onOpenDetail?: ((row: WebuiPluginCatalogueRow) => void) | undefined;
}): ReactElement {
  const noun = area === "skills" ? "技能" : "插件";
  const expandedListId = useId();
  if (sections) {
    return loading ? <FeedbackSkeleton rows={12} testId="plugin-market-skeleton" /> : sections.length === 0 || sections.every((section) => section.rows.length === 0) ? <FeedbackEmpty title="暂无内容" /> : (
      <>
        {sections.map((section) => (
          <section
            key={section.value}
            aria-label={section.label}
            data-plugin-category-section={section.value}
            className="webui-plugin-market-section"
          >
            <h2 className="webui-plugin-market-heading">{section.label}</h2>
            <PluginRowList className="webui-plugin-grid">
              {section.rows.slice(0, section.value === "featured" ? MARKET_PREVIEW_COUNT : undefined).map((row, index) => (
                <PluginMarketCard area={area} row={row} index={index} onIntent={onIntent} onOpenDetail={onOpenDetail} key={`${area}-${section.value}-${row.name || index}`} />
              ))}
              {section.value === "featured" && section.rows.length > MARKET_PREVIEW_COUNT ? (
                <WebuiDisclosure
                  id={expandedListId}
                  open={showAll}
                  mountOnOpen
                  className="webui-plugin-grid webui-plugin-expanded-list"
                  data-testid="webui-plugin-expanded-list"
                >
                  {section.rows.slice(MARKET_PREVIEW_COUNT).map((row, index) => (
                    <PluginMarketCard area={area} row={row} index={index + MARKET_PREVIEW_COUNT} onIntent={onIntent} onOpenDetail={onOpenDetail} key={`${area}-featured-expanded-${row.name || index}`} />
                  ))}
                </WebuiDisclosure>
              ) : null}
            </PluginRowList>
            {section.value === "featured" && !hideToggle && section.rows.length > MARKET_PREVIEW_COUNT ? (
              <WebuiButton
                variant="quiet-secondary"
                size="content"
                className="webui-plugin-show-all"
                aria-expanded={showAll}
                aria-controls={expandedListId}
                onClick={onToggleAll}
              >
                {showAll ? `收起${noun}` : marketTotal === null ? `查看全部${noun}` : `查看全部 ${marketTotal} 个`}
              </WebuiButton>
            ) : null}
          </section>
        ))}
      </>
    );
  }
  return (
    <WebuiSkeletonProjection loading={false}>
      <>
        {loading ? (
          <FeedbackSkeleton rows={12} testId="plugin-market-skeleton" />
        ) : rows.length === 0 ? (
          <FeedbackEmpty title="暂无内容" />
        ) : (
          <PluginRowList className="webui-plugin-grid">
            {rows.slice(0, MARKET_PREVIEW_COUNT).map((row, index) => (
              <PluginMarketCard area={area} row={row} index={index} onIntent={onIntent} onOpenDetail={onOpenDetail} key={`${area}-preview-${row.name || index}`} />
            ))}
            {rows.length > MARKET_PREVIEW_COUNT ? (
              <WebuiDisclosure
                id={expandedListId}
                open={showAll}
                mountOnOpen
                className="webui-plugin-grid webui-plugin-expanded-list"
                data-testid="webui-plugin-expanded-list"
              >
                {rows.slice(MARKET_PREVIEW_COUNT).map((row, index) => (
                  <PluginMarketCard area={area} row={row} index={index + MARKET_PREVIEW_COUNT} onIntent={onIntent} onOpenDetail={onOpenDetail} key={`${area}-expanded-${row.name || index}`} />
                ))}
              </WebuiDisclosure>
            ) : null}
          </PluginRowList>
        )}
        {!hideToggle && visibleMarketTotal > MARKET_PREVIEW_COUNT ? (
          <WebuiButton
            variant="quiet-secondary"
            size="content"
            className="webui-plugin-show-all"
            aria-expanded={showAll}
            aria-controls={expandedListId}
            onClick={onToggleAll}
          >
            {showAll
              ? `收起${noun}`
              : marketTotal === null
                ? `查看全部${noun}`
                : `查看全部 ${marketTotal} 个`}
          </WebuiButton>
        ) : null}
      </>
    </WebuiSkeletonProjection>
  );
}
