import {
  readWebuiPluginRow,
  type WebuiPluginRow,
} from "../contracts/plugin-rows.js";
import { describeWebuiMcpServerStatus } from "./mcp-status.js";

export type WebuiPluginArea = "plugins" | "skills" | "connectors" | "mcp" | "agents";

export interface WebuiPluginCatalogueRow {
  readonly source: WebuiPluginRow;
  readonly name: string;
  readonly enabled: boolean;
  readonly description: string;
  readonly iconUrl: string;
  readonly pluginSource: number | undefined;
  readonly marketplace: string | undefined;
  readonly updateAvailable: boolean;
  readonly hasLocalChanges?: boolean;
  readonly locationUri: string | undefined;
  readonly creatorInfo: Record<string, unknown> | undefined;
  readonly mcpStatus: ReturnType<typeof describeWebuiMcpServerStatus>;
}

export interface WebuiPluginCatalogueView {
  readonly rows: readonly WebuiPluginCatalogueRow[];
  readonly isMarketCatalogue: boolean;
  readonly marketNoun: string;
  readonly marketTotal: number | null;
  readonly visibleMarketTotal: number;
}

/** Projects the selected catalogue and its rows without owning requests or state. */
export function projectWebuiPluginCatalogue({
  data,
  query,
  area,
  view,
  pluginTotal,
  skillTotal,
}: {
  readonly data: readonly WebuiPluginRow[];
  readonly query: string;
  readonly area: WebuiPluginArea;
  readonly view: "market" | "personal";
  readonly pluginTotal: number;
  readonly skillTotal: number | null;
}): WebuiPluginCatalogueView {
  const foldedQuery = query.toLocaleLowerCase();
  const rows = data
    .filter((item) => {
      if (!query) return true;
      return `${readWebuiPluginRow(item, "name", "displayName", "display_name")} ${readWebuiPluginRow(item, "description")}`
        .toLocaleLowerCase()
        .includes(foldedQuery);
    })
    .map((source): WebuiPluginCatalogueRow => {
      const rawCreatorInfo = source.creatorInfo ?? source.creator_info;
      const creatorInfo =
        rawCreatorInfo &&
        typeof rawCreatorInfo === "object" &&
        !Array.isArray(rawCreatorInfo)
          ? (rawCreatorInfo as Record<string, unknown>)
          : undefined;
      return {
        source,
        name: readWebuiPluginRow(
          source,
          "name",
          "pluginName",
          "plugin_name",
          "pluginId",
          "displayName",
          "display_name",
        ),
        enabled:
          source.enabled === true ||
          source.isEnabled === true ||
          source.is_enabled === true,
        description: readWebuiPluginRow(source, "description", "summary"),
        iconUrl: readWebuiPluginRow(source, "iconUrl", "icon_url"),
        pluginSource:
          typeof source.source === "number" ? source.source : undefined,
        marketplace:
          typeof source.marketplace === "string" ? source.marketplace : undefined,
        updateAvailable: source.updateAvailable === true,
        ...(typeof (source.hasLocalChanges ?? source.has_local_changes) === 'boolean' ? { hasLocalChanges: (source.hasLocalChanges ?? source.has_local_changes) as boolean } : {}),
        locationUri:
          typeof source.locationUri === "string"
            ? source.locationUri
            : undefined,
        creatorInfo,
        mcpStatus: describeWebuiMcpServerStatus(source),
      };
    });
  const isMarketCatalogue =
    (area === "plugins" || area === "skills") && view === "market";
  const marketNoun = area === "skills" ? "技能" : "插件";
  const marketTotal = area === "skills" ? skillTotal : pluginTotal;
  return {
    rows,
    isMarketCatalogue,
    marketNoun,
    marketTotal,
    visibleMarketTotal: marketTotal ?? rows.length,
  };
}
