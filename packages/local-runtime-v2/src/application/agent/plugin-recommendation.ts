// Desktop's plugin discovery/recommendation extension for the WebUI runtime.
//
// Two model-facing tools: `search_plugins` looks up official marketplace
// Plugins, `request_plugin` adds an inline Plugin preparation card. The card is
// a plugin-preparation questionnaire; the WebUI renders it from
// `modePayload.pluginPreparation`, and its answer/dismiss travels the ordinary
// questionnaire lifecycle.

import { defineRuntimeTool } from '@mavis/agent-core/tools';
import type { AgentExtension } from '@mavis/agent-runtime';
import {
  getPluginPreparationReadiness,
  type AskQuestionnaireRequest,
  type PluginPreparationRequest,
} from '@mavis/shared/questionnaire';
import type { LocalQuestionnaireService } from '@mavis/local-runtime';
import { Type } from '@sinclair/typebox';

import {
  InstalledPluginSource,
  type ListMarketplacePluginsResult,
  type PluginMarketplaceDetail,
} from '@mavis/protocol/local';

import type { PluginServiceFacade } from '../../service/plugin-system/contracts.js';
import type { PluginServiceLogger } from '../../service/plugin-system/index.js';

const SEARCH_TOOL = 'search_plugins';
const REQUEST_TOOL = 'request_plugin';
const MAX_CARDS_PER_TURN = 2;
const MAX_REASON_LENGTH = 240;
const MAX_QUERY_LENGTH = 100;
const MAX_REQUIRED_APPS = 20;

export interface PluginRecommendationConfig {
  readonly pluginRecommendation?: {
    readonly enabled?: boolean;
    readonly dismissedPlugins?: readonly string[];
  };
}

export interface PluginRecommendationExtensionOptions {
  /** The plugin facade once the owner services are initialized. */
  readonly plugins: () => PluginServiceFacade | undefined;
  /** A questionnaire service over the runtime's own store. */
  readonly questionnaires: () => LocalQuestionnaireService | undefined;
  readonly config: () => PluginRecommendationConfig | undefined;
  readonly logger?: PluginServiceLogger;
}

const ROUTING_PROMPT = [
  'Plugin discovery: when the user asks whether a service, app, or Mini App is available, wants to use a named capability, asks for plugin recommendations, or a task needs an integration the current tools cannot provide, check existing capabilities first and then call search_plugins with the service, brand, or capability name before saying it is unavailable, asking the user for credentials or tokens, or asking the user to run commands themselves.',
  'Merely mentioning a service, or discussing or explaining it, is not a reason to search or recommend.',
  'When a returned plugin is recommendable and not ready, call request_plugin directly: it adds an optional, non-blocking setup card to this reply, and the user decides on the card.',
  'Never ask about installing or connecting through ask_user. Offer at most two cards per reply, one per distinct need, and never re-offer a pending or declined plugin.',
].join(' ');

const SearchSchema = Type.Object(
  {
    query: Type.String({ minLength: 1, maxLength: MAX_QUERY_LENGTH }),
    cursor: Type.Optional(Type.String({ maxLength: 16 })),
  },
  { additionalProperties: false },
);

const RequestSchema = Type.Object(
  {
    plugin_name: Type.String({ minLength: 1, maxLength: 160 }),
    reason: Type.String({ minLength: 1, maxLength: MAX_REASON_LENGTH }),
    required_apps: Type.Optional(
      Type.Array(Type.String({ minLength: 1, maxLength: 160 }), {
        maxItems: MAX_REQUIRED_APPS,
        uniqueItems: true,
      }),
    ),
  },
  { additionalProperties: false },
);

export function createPluginRecommendationExtension(
  options: PluginRecommendationExtensionOptions,
): AgentExtension {
  const enabled = (): boolean => options.config()?.pluginRecommendation?.enabled !== false;
  // Desktop's server-side cap: at most two distinct cards per Turn.
  const cardsByTurn = new Map<string, Set<string>>();
  const dismissed = (): Set<string> =>
    new Set(options.config()?.pluginRecommendation?.dismissedPlugins ?? []);

  const searchTool = defineRuntimeTool({
    name: SEARCH_TOOL,
    source: 'builtin',
    description:
      'Search official marketplace Plugins by service, brand, or capability. Returns plugin_name values for request_plugin and whether each is already installed, enabled, or recommendable.',
    schema: SearchSchema,
    async execute(context, args) {
      const plugins = options.plugins();
      if (!plugins) return toolText(SEARCH_TOOL, { error: 'plugin-service-unavailable' });
      const input = args as { query: string; cursor?: string };
      const result = await plugins.listMarketplacePlugins({
        source: InstalledPluginSource.OFFICIAL,
        keyword: input.query.trim(),
        limit: 10,
        ...(input.cursor ? { cursor: input.cursor } : {}),
      });
      return toolText(SEARCH_TOOL, {
        plugins: readSummaries(result).map((plugin) => ({
          plugin_name: plugin.name,
          display_name: plugin.displayName ?? plugin.name,
          description: plugin.description ?? '',
          installed: plugin.installExists === true,
          enabled: plugin.enabled === true,
          // Installed-but-disabled plugins are still recommendable: the card
          // is how the person enables them from the conversation.
          recommendable:
            enabled() &&
            !dismissed().has(plugin.name) &&
            !plugin.unavailableReason &&
            (plugin.installExists !== true || plugin.enabled !== true),
          ...(plugin.unavailableReason ? { unavailable_reason: plugin.unavailableReason } : {}),
        })),
        ...(result.nextCursor ? { next_cursor: result.nextCursor } : {}),
        ...(result.hasMore ? { has_more: true } : {}),
      });
    },
  });

  const requestTool = defineRuntimeTool({
    name: REQUEST_TOOL,
    source: 'builtin',
    description:
      'Add an optional inline setup card for one official Plugin returned by search_plugins. Call only when the Plugin is recommendable and not ready; the user decides on the card.',
    schema: RequestSchema,
    async execute(context, args) {
      const plugins = options.plugins();
      const questionnaires = options.questionnaires();
      if (!plugins || !questionnaires) {
        return toolText(REQUEST_TOOL, { error: 'plugin-service-unavailable' });
      }
      const input = args as {
        plugin_name: string;
        reason: string;
        required_apps?: string[];
      };
      const pluginName = input.plugin_name.trim();
      const reason = input.reason.trim();
      if (!enabled()) {
        return toolText(REQUEST_TOOL, {
          card: 'not_created',
          reason: 'recommendations_disabled',
          message: 'Plugin recommendation cards are turned off in the user settings.',
        });
      }
      if (dismissed().has(pluginName)) {
        return toolText(REQUEST_TOOL, {
          card: 'not_created',
          reason: 'dismissed',
          message: 'The user chose not to be recommended this plugin.',
        });
      }

      const turnContext = context as unknown as {
        sessionId: string;
        turnId: string;
        toolCallId?: string;
        agentName?: string;
      };
      const turnCards = cardsByTurn.get(turnContext.turnId) ?? new Set<string>();
      if (!turnCards.has(pluginName) && turnCards.size >= MAX_CARDS_PER_TURN) {
        return toolText(REQUEST_TOOL, {
          card: 'not_created',
          reason: 'turn_limit',
          message: 'At most two plugin cards can be offered in one reply.',
        });
      }
      const pending = await readPendingPreparation(questionnaires, {
        sessionId: turnContext.sessionId,
        agentName: turnContext.agentName ?? 'mavis',
      });
      if (pending?.pluginName === pluginName) {
        return toolText(REQUEST_TOOL, {
          card: 'pending',
          plugin_name: pluginName,
          request_id: pending.requestId,
        });
      }

      const detail = await readOfficialDetail(plugins, pluginName);
      if (!detail) {
        return toolText(REQUEST_TOOL, {
          card: 'not_created',
          reason: 'plugin_not_found',
          message: `Official plugin "${pluginName}" was not found. Use a plugin_name returned by search_plugins.`,
        });
      }
      const readiness = getPluginPreparationReadiness(detail, input.required_apps);
      if (readiness === 'ready') {
        return toolText(REQUEST_TOOL, {
          card: 'not_needed',
          plugin_name: pluginName,
          readiness,
          message: 'The plugin is already installed, enabled and connected.',
        });
      }

      const created = await questionnaires.beginPluginPreparation({
        sessionId: turnContext.sessionId,
        ...(turnContext.agentName ? { agentName: turnContext.agentName } : {}),
        runId: turnContext.turnId,
        ...(turnContext.toolCallId ? { callId: turnContext.toolCallId } : {}),
        pluginName,
        reason,
        readiness,
        ...(input.required_apps ? { requiredApps: input.required_apps } : {}),
        title: `安装 ${detail.summary.displayName ?? pluginName}`,
      });
      turnCards.add(pluginName);
      cardsByTurn.set(turnContext.turnId, turnCards);
      if (cardsByTurn.size > 256) {
        cardsByTurn.delete(cardsByTurn.keys().next().value as string);
      }
      return toolText(REQUEST_TOOL, {
        card: 'created',
        plugin_name: pluginName,
        request_id: created.requestId,
        readiness,
      });
    },
  });

  return {
    id: 'plugin-recommendation',
    description: 'Official Plugin discovery and inline preparation cards.',
    init(api) {
      api.registerTool(() => (enabled() ? searchTool : null));
      api.registerTool(() => (enabled() ? requestTool : null));
      api.contributeSystemPrompt(() => (enabled() ? ROUTING_PROMPT : null));
    },
  };
}

async function readPendingPreparation(
  questionnaires: LocalQuestionnaireService,
  context: { sessionId: string; agentName: string },
): Promise<(PluginPreparationRequest & { requestId: string }) | undefined> {
  const record = await questionnaires.getPending({
    agentName: context.agentName,
    sessionId: context.sessionId,
  });
  return readPluginPreparation(record?.request);
}

function readPluginPreparation(
  request: AskQuestionnaireRequest | undefined,
): (PluginPreparationRequest & { requestId: string }) | undefined {
  if (!request || request.mode !== 'plugin-preparation') return undefined;
  const preparation = request.modePayload?.pluginPreparation;
  return preparation ? { ...preparation, requestId: request.id } : undefined;
}

async function readOfficialDetail(
  plugins: PluginServiceFacade,
  pluginName: string,
): Promise<PluginMarketplaceDetail | undefined> {
  const response = await plugins.getMarketplacePlugin({
    pluginName,
    source: InstalledPluginSource.OFFICIAL,
  });
  const detail = response.plugin;
  return detail && detail.summary.name === pluginName ? detail : undefined;
}

function readSummaries(result: ListMarketplacePluginsResult): ListMarketplacePluginsResult['plugins'] {
  return Array.isArray(result.plugins) ? result.plugins : [];
}

function toolText(
  toolName: string,
  payload: Readonly<Record<string, unknown>>,
): { tool_name: string; text: string; content: { type: 'text'; text: string }[] } {
  const text = JSON.stringify(payload);
  return { tool_name: toolName, text, content: [{ type: 'text', text }] };
}

void MAX_CARDS_PER_TURN;
