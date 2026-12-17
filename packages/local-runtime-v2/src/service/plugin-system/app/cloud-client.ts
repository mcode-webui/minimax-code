import { AgentToolMode } from '@mavis/protocol';
import type {
  ConnectorActionState,
  ConnectorAppInfo,
  ConnectorAppStatus,
  ConnectorConnectOutcome,
  ConnectorConnectionView,
  ConnectorCredentialEntry,
  ConnectorDisconnectOutcome,
  ConnectorToolInfo,
} from '@mavis/protocol/local';

import type {
  ConnectorCredentialSnapshot,
  HostProcessConnectorCloudClient,
} from '../../host-connector-system/index.js';
import { PluginSystemCloudTransport, PluginSystemCloudTransportError } from '../cloud-transport.js';
import {
  readConnectedAppsResponse,
  readConnectorAppDetailResponse,
  readConnectorConnectResponse,
  readConnectorDisconnectResponse,
  readConnectorStatusResponse,
  readConnectorToolsResponse,
} from './connector-apps-response.js';
import {
  ConnectorCredentialError,
  normalizeConnectorCredentials,
} from './connector-credentials.js';
import {
  ConnectorOAuthUrlError,
  buildConnectorOAuthReturnUrl,
  type ConnectorOAuthOrigin,
} from './connector-oauth-url.js';

const CONNECTOR_BASE = '/minimax-cloud/api/v1/connectors';
// Tool discovery runs before every Desktop turn. It is fail-open in the
// runtime, so keep this budget short enough that a slow Cloud dependency does
// not make message sending appear stuck.
const CONNECTOR_TOOL_LIST_TIMEOUT_MS = 5_000;
/**
 * The App decoration's budget.
 *
 * A plugin detail is useful without catalogue branding, so this read is short:
 * a slow or missing catalogue drops the decoration instead of holding the dialog
 * open. Five seconds matches the reference client's own bound.
 */
const CONNECTOR_CATALOG_TIMEOUT_MS = 5_000;
/**
 * The management page's read budget.
 *
 * The page is a surface of its own, not a decoration: a slow answer is shown as
 * a failed read with a retry, and the retry is what the person sees rather than
 * a dialog held open indefinitely. Ten seconds matches one page load on a slow
 * link.
 */
const CONNECTOR_APP_READ_TIMEOUT_MS = 10_000;
/** A connect/disconnect write waits for the cloud's own confirmation; it is not a page read. */
const CONNECTOR_WRITE_TIMEOUT_MS = 15_000;
const CONNECTOR_TOOL_CALL_TIMEOUT_MS = 10 * 60 * 1000;

export interface ConnectedConnectorTool {
  readonly provider: string;
  readonly providerDisplayName?: string;
  readonly providerLogoUrl?: string;
  readonly providerToolName: string;
  readonly runtimeToolName: string;
  readonly description?: string;
  readonly inputSchemaJson: string;
  readonly outputSchemaJson?: string;
  readonly agentToolMode?: AgentToolMode;
}

interface ConnectorProviderFailure {
  readonly provider: string;
  readonly code: string;
  readonly message: string;
  readonly retryable?: boolean;
}

export interface ConnectedConnectorToolsResult {
  readonly tools: readonly ConnectedConnectorTool[];
  readonly providerFailures: readonly ConnectorProviderFailure[];
  readonly partial: boolean;
}

export interface CallConnectorToolInput {
  readonly provider: string;
  readonly providerToolName: string;
  readonly runtimeToolName: string;
  readonly arguments: Readonly<Record<string, unknown>>;
  readonly sessionId?: string;
  readonly turnId?: string;
  readonly toolCallId?: string;
  readonly requestId?: string;
  readonly traceId?: string;
  readonly signal?: AbortSignal;
}

export interface CallConnectorToolResult {
  readonly resultJson?: string;
  readonly isError?: boolean;
  readonly errorCode?: string;
  readonly errorMessage?: string;
  readonly latencyMs?: number;
  readonly providerUsageJson?: string;
}

/**
 * One Connector row as the App decoration reads it.
 *
 * Deliberately the projection an App row joins by `provider`, not the Connector
 * surface: branding, the connection view and the action state are all a plugin's
 * declared App can show.
 */
export interface ConnectorCatalogEntry {
  readonly provider: string;
  readonly displayName?: string;
  readonly logoUrl?: string;
  readonly status?: string;
  readonly connection?: ConnectorConnectionView;
  readonly actions?: ConnectorActionState;
}

/** Existing CloudConnectorService client used directly by Desktop turns. */
export interface ConnectorCloudClientOptions {
  /**
   * The cloud console origin the OAuth completion page lives on (Desktop's
   * `R4`). The return URL is built from it server-side; absent means an OAuth
   * start is refused rather than composing an unconfigured origin.
   */
  readonly consoleBaseUrl?: string;
  /** Trusted deployment policy; distinct from the selected console base. */
  readonly allowedReturnOrigins?: readonly string[];
  /** Operator opt-in after deployment-specific cloud evidence has been reviewed. */
  readonly allowAccountWrites?: boolean;
  /**
   * The desktop version the Connector cloud surface is queried as.
   *
   * The host's own client version may be a non-release label (WebUI dev runs)
   * that the Cloud answers with CLIENT_VERSION_REJECTED; the WebUI declares the
   * desktop release it mirrors instead, as Desktop itself does.
   */
  readonly desktopVersion?: string;
}

export interface ConnectorConnectInput {
  readonly provider: string;
  readonly origin: ConnectorOAuthOrigin;
  readonly appDisplayName: string;
  readonly pluginName?: string;
  readonly pluginDisplayName?: string;
  readonly clientRequestId: string;
}

export interface ConnectorConnectWithCredentialsInput {
  readonly provider: string;
  readonly clientRequestId: string;
  readonly credentials: readonly ConnectorCredentialEntry[];
  readonly connector?: ConnectorAppInfo;
}

export class ConnectorCloudClient {
  constructor(
    private readonly transport: PluginSystemCloudTransport,
    private readonly options: ConnectorCloudClientOptions = {},
  ) {}

  private request(request: Parameters<PluginSystemCloudTransport['request']>[0]) {
    const appVersion = this.options.desktopVersion;
    return this.transport.request(appVersion ? { ...request, appVersion } : request);
  }

  private assertAccountWriteAllowed(action: 'connect' | 'credentials' | 'disconnect'): void {
    if (this.options.allowAccountWrites === true) return;
    const descriptions = {
      connect: '连接账号',
      credentials: '提交连接器凭据',
      disconnect: '断开连接器账号',
    };
    throw new PluginSystemCloudTransportError(
      `CONNECTOR_${action.toUpperCase()}_DISABLED`,
      `${descriptions[action]}不可用：此部署尚未启用连接器云端账号写入。`,
      403,
    );
  }

  listConnectedTools(signal?: AbortSignal): Promise<ConnectedConnectorToolsResult> {
    return this.requestConnectedTools(signal);
  }

  /**
   * The connector catalogue, for decorating a plugin's declared Apps.
   *
   * A `required` read: it is a signed-in surface's enrichment, and the caller
   * treats a failure as "no decoration" rather than as an error the person sees.
   */
  async listConnectors(): Promise<readonly ConnectorCatalogEntry[]> {
    const payload = await this.request({
      method: 'GET',
      path: CONNECTOR_BASE,
      query: { include_status: true },
      auth: 'required',
      timeoutMs: CONNECTOR_CATALOG_TIMEOUT_MS,
    });
    return readConnectorListResponse(payload);
  }

  /**
   * The Connector applications this account has connected, with their state.
   *
   * Desktop's App tab reads `GET /connectors/connected/list`; the page shows the
   * rows and their connection state, so this is a page read rather than a
   * decoration. `keyword` is the same server-side filter the tab's search box
   * uses, so the filtering stays in one place.
   */
  async listConnected(
    input: { readonly keyword?: string } = {},
  ): Promise<readonly ConnectorAppInfo[]> {
    const payload = await this.request({
      method: 'GET',
      path: `${CONNECTOR_BASE}/connected/list`,
      ...(input.keyword ? { query: { keyword: input.keyword } } : {}),
      auth: 'required',
      timeoutMs: CONNECTOR_APP_READ_TIMEOUT_MS,
    });
    return readConnectedAppsResponse(payload);
  }

  /**
   * One Connector's detail: branding, connection state, sign-in method and the
   * credential fields a provider's form is built from.
   */
  async getDetail(provider: string): Promise<ConnectorAppInfo> {
    const payload = await this.request({
      method: 'GET',
      path: `${CONNECTOR_BASE}/${encodeURIComponent(provider)}`,
      auth: 'required',
      timeoutMs: CONNECTOR_APP_READ_TIMEOUT_MS,
    });
    return readConnectorAppDetailResponse(payload);
  }

  /**
   * One Connector's current connection status.
   *
   * The status the answer does not state is kept as `unknown` by the reader:
   * this client never reports a connection the cloud did not name.
   */
  async getStatus(provider: string): Promise<ConnectorAppStatus> {
    const payload = await this.request({
      method: 'GET',
      path: `${CONNECTOR_BASE}/${encodeURIComponent(provider)}/status`,
      auth: 'required',
      timeoutMs: CONNECTOR_APP_READ_TIMEOUT_MS,
    });
    return readConnectorStatusResponse(payload);
  }

  /** The tools a Connector provider exposes, for the read-only detail. */
  async listTools(
    provider: string,
    input: { readonly includeDisabled?: boolean } = {},
  ): Promise<readonly ConnectorToolInfo[]> {
    const payload = await this.request({
      method: 'GET',
      path: `${CONNECTOR_BASE}/${encodeURIComponent(provider)}/tools`,
      ...(input.includeDisabled === undefined
        ? {}
        : { query: { include_disabled: String(input.includeDisabled) } }),
      auth: 'required',
      timeoutMs: CONNECTOR_APP_READ_TIMEOUT_MS,
    });
    return readConnectorToolsResponse(payload);
  }

  /**
   * The raw connect POST. Desktop's renderer calls it with
   * `{client_request_id, return_url?}` or `{client_request_id, credentials}`.
   */
  private async startConnection(
    provider: string,
    body: { readonly client_request_id: string; readonly return_url?: string; readonly credentials?: readonly ConnectorCredentialEntry[] },
  ): Promise<{
    readonly authorizationUrl?: string;
    readonly status?: string;
    readonly connection?: ConnectorConnectionView;
    readonly actions?: ConnectorActionState;
  }> {
    this.assertAccountWriteAllowed('connect');
    const payload = await this.request({
      method: 'POST',
      path: `${CONNECTOR_BASE}/${encodeURIComponent(provider)}/connect`,
      body,
      auth: 'required',
      timeoutMs: CONNECTOR_WRITE_TIMEOUT_MS,
    });
    return readConnectorConnectResponse(payload);
  }

  /**
   * Start a connection, dispatching on the provider's detail like Desktop 7650:
   * a credential provider answers `credential_required` (nothing written yet),
   * an OAuth provider gets a server-built completion URL in `return_url`, and
   * any other provider is started as platform-managed.
   */
  async connect(input: ConnectorConnectInput): Promise<ConnectorConnectOutcome> {
    this.assertAccountWriteAllowed('connect');
    const connector = await this.getDetail(input.provider);
    if (connector.authType === 'credential_mcp') {
      return { kind: 'credential_required', connector };
    }
    if (connector.authType === 'oauth_mcp') {
      const returnUrl = this.oauthReturnUrl(input);
      const answer = await this.startConnection(input.provider, {
        client_request_id: input.clientRequestId,
        return_url: returnUrl,
      });
      return { kind: 'oauth', connector, ...answer };
    }
    const answer = await this.startConnection(input.provider, {
      client_request_id: input.clientRequestId,
    });
    return { kind: 'platform_managed', connector, ...answer };
  }

  /**
   * Submit credential fields. Values are validated and normalised here
   * (control characters refused, GitLab API URL normalised) before the POST;
   * the values never appear in an error message or the returned state.
   */
  async connectWithCredentials(
    input: ConnectorConnectWithCredentialsInput,
  ): Promise<ConnectorConnectOutcome> {
    this.assertAccountWriteAllowed('credentials');
    let credentials: readonly ConnectorCredentialEntry[];
    try {
      credentials = normalizeConnectorCredentials(input.provider, input.credentials);
    } catch (error) {
      if (error instanceof ConnectorCredentialError) {
        throw new PluginSystemCloudTransportError(error.code, error.message, 400);
      }
      throw error;
    }
    const answer = await this.startConnection(input.provider, {
      client_request_id: input.clientRequestId,
      credentials,
    });
    return {
      kind: 'credential',
      ...(input.connector ? { connector: input.connector } : {}),
      ...answer,
    };
  }

  /**
   * End a connection (`DELETE /connectors/{provider}`).
   *
   * Desktop 39444 treats github/gitlab specially: the answer must report
   * `disconnected`, otherwise the grant is still live and the call fails.
   */
  async disconnect(provider: string): Promise<ConnectorDisconnectOutcome> {
    this.assertAccountWriteAllowed('disconnect');
    const payload = await this.request({
      method: 'DELETE',
      path: `${CONNECTOR_BASE}/${encodeURIComponent(provider)}`,
      auth: 'required',
      timeoutMs: CONNECTOR_WRITE_TIMEOUT_MS,
    });
    const answer = readConnectorDisconnectResponse(payload);
    if ((provider === 'github' || provider === 'gitlab') && answer.status !== 'disconnected') {
      throw new PluginSystemCloudTransportError(
        'CONNECTOR_REMAINS_CONNECTED',
        'Connector remains connected',
      );
    }
    return answer;
  }

  private oauthReturnUrl(input: ConnectorConnectInput): string {
    try {
      return buildConnectorOAuthReturnUrl(
        {
          // The WebUI is a web surface; Desktop sends `desktop` from Electron.
          surface: 'web',
          origin: input.origin,
          provider: input.provider,
          appDisplayName: input.appDisplayName,
          ...(input.pluginName ? { pluginName: input.pluginName } : {}),
          ...(input.pluginDisplayName ? { pluginDisplayName: input.pluginDisplayName } : {}),
          clientRequestId: input.clientRequestId,
        },
        this.options.consoleBaseUrl,
        this.options.allowedReturnOrigins,
      );
    } catch (error) {
      if (error instanceof ConnectorOAuthUrlError) {
        throw new PluginSystemCloudTransportError(error.code, error.message);
      }
      throw error;
    }
  }

  callTool(input: CallConnectorToolInput): Promise<CallConnectorToolResult> {
    return this.requestToolCall(input);
  }

  /** Explicit credential adapter reserved for the Host-process Connector boundary. */
  asHostProcessClient(): HostProcessConnectorCloudClient {
    return {
      listConnectedTools: (input) => this.requestConnectedTools(input.signal, input.credential),
      callTool: (input) => this.requestToolCall(input, input.credential, input.onDispatch),
    };
  }

  private async requestConnectedTools(
    signal?: AbortSignal,
    credential?: ConnectorCredentialSnapshot,
  ): Promise<ConnectedConnectorToolsResult> {
    const payload = await this.request({
      method: 'POST',
      path: `${CONNECTOR_BASE}/connected-tools/list`,
      auth: 'required',
      ...(credential ? { authContext: credential } : {}),
      timeoutMs: CONNECTOR_TOOL_LIST_TIMEOUT_MS,
      ...(signal ? { signal } : {}),
    });
    const record = requireRecord(payload, 'Connector tools response');
    return freeze({
      tools: freeze(readArray(record, 'tools', 'tools').map(readTool)),
      providerFailures: freeze(
        readArray(record, 'provider_failures', 'providerFailures').map(readProviderFailure),
      ),
      partial: requireBoolean(record, 'partial', 'partial'),
    });
  }

  private async requestToolCall(
    input: CallConnectorToolInput,
    credential?: ConnectorCredentialSnapshot,
    onDispatch?: () => void,
  ): Promise<CallConnectorToolResult> {
    const argumentsJson = JSON.stringify(input.arguments);
    const payload = await this.request({
      method: 'POST',
      path: `${CONNECTOR_BASE}/tools/call`,
      auth: 'required',
      ...(credential ? { authContext: credential } : {}),
      timeoutMs: CONNECTOR_TOOL_CALL_TIMEOUT_MS,
      body: {
        provider: input.provider,
        provider_tool_name: input.providerToolName,
        runtime_tool_name: input.runtimeToolName,
        arguments_json: argumentsJson,
        session_id: input.sessionId,
        turn_id: input.turnId,
        tool_call_id: input.toolCallId,
        request_id: input.requestId,
        trace_id: input.traceId,
      },
      ...(onDispatch ? { onDispatch } : {}),
      ...(input.signal ? { signal: input.signal } : {}),
    });
    const record = requireRecord(payload, 'Connector tool call response');
    return freeze({
      ...optionalString(record, 'result_json', 'resultJson', 'resultJson'),
      ...optionalBoolean(record, 'is_error', 'isError', 'isError'),
      ...optionalString(record, 'error_code', 'errorCode', 'errorCode'),
      ...optionalString(record, 'error_message', 'errorMessage', 'errorMessage'),
      ...optionalNumber(record, 'latency_ms', 'latencyMs', 'latencyMs'),
      ...optionalString(record, 'provider_usage_json', 'providerUsageJson', 'providerUsageJson'),
    });
  }
}

function readTool(value: unknown): ConnectedConnectorTool {
  const record = requireRecord(value, 'Connector tool');
  // agent_tool_mode is optional and may explicitly be null; subsequent logic treats both cases as inline.
  return freeze({
    provider: requireString(record, 'provider', 'provider'),
    ...optionalString(
      record,
      'provider_display_name',
      'providerDisplayName',
      'providerDisplayName',
    ),
    ...optionalString(record, 'provider_logo_url', 'providerLogoUrl', 'providerLogoUrl'),
    providerToolName: requireString(record, 'provider_tool_name', 'providerToolName'),
    runtimeToolName: requireString(record, 'runtime_tool_name', 'runtimeToolName'),
    ...optionalString(record, 'description', 'description', 'description'),
    inputSchemaJson: requireString(record, 'input_schema_json', 'inputSchemaJson'),
    ...optionalString(record, 'output_schema_json', 'outputSchemaJson', 'outputSchemaJson'),
    ...optionalAgentToolMode(record),
  });
}

function optionalAgentToolMode(
  record: Record<string, unknown>,
): Partial<Pick<ConnectedConnectorTool, 'agentToolMode'>> {
  const value = field(record, 'agent_tool_mode', 'agentToolMode');
  // For optional enums, null is equivalent to absence; runtime compatibility handles unknown numbers as INLINE.
  if (value === undefined || value === null) return {};
  if (typeof value !== 'number' || !Number.isInteger(value)) invalid('agent_tool_mode');
  return { agentToolMode: value as AgentToolMode };
}

function readProviderFailure(value: unknown): ConnectorProviderFailure {
  const record = requireRecord(value, 'Connector provider failure');
  return freeze({
    provider: requireString(record, 'provider', 'provider'),
    code: requireString(record, 'code', 'code'),
    message: requireString(record, 'message', 'message'),
    ...optionalBoolean(record, 'retryable', 'retryable', 'retryable'),
  });
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) invalid(label);
  return value as Record<string, unknown>;
}

function field(record: Record<string, unknown>, snake: string, camel: string): unknown {
  return record[snake] ?? record[camel];
}

function readArray(record: Record<string, unknown>, snake: string, camel: string): unknown[] {
  const value = field(record, snake, camel);
  if (!Array.isArray(value)) invalid(snake);
  return value;
}

function requireString(record: Record<string, unknown>, snake: string, camel: string): string {
  const value = field(record, snake, camel);
  if (typeof value !== 'string') invalid(snake);
  return value;
}

function requireBoolean(record: Record<string, unknown>, snake: string, camel: string): boolean {
  const value = field(record, snake, camel);
  if (typeof value !== 'boolean') invalid(snake);
  return value;
}

function optionalString(
  record: Record<string, unknown>,
  snake: string,
  camel: string,
  output: string,
): Record<string, string> {
  const value = field(record, snake, camel);
  // For optional fields, null is equivalent to absence; do not mistake server nulls for invalid responses.
  if (value === undefined || value === null) return {};
  if (typeof value !== 'string') invalid(snake);
  return { [output]: value };
}

function optionalBoolean(
  record: Record<string, unknown>,
  snake: string,
  camel: string,
  output: string,
): Record<string, boolean> {
  const value = field(record, snake, camel);
  if (value === undefined || value === null) return {};
  if (typeof value !== 'boolean') invalid(snake);
  return { [output]: value };
}

function optionalNumber(
  record: Record<string, unknown>,
  snake: string,
  camel: string,
  output: string,
): Record<string, number> {
  const value = field(record, snake, camel);
  if (value === undefined || value === null) return {};
  if (typeof value !== 'number' || !Number.isFinite(value)) invalid(snake);
  return { [output]: value };
}

function invalid(label: string): never {
  throw new PluginSystemCloudTransportError('RESPONSE_INVALID', `${label} is invalid`);
}

function freeze<T extends object>(value: T): Readonly<T> {
  return Object.freeze(value);
}

/**
 * The catalogue response, read as far as the App decoration needs it.
 *
 * A missing `connectors` list is an empty catalogue, not a malformed answer: a
 * signed-in account with no connectors is a normal state, and the caller renders
 * the bare declaration for every App either way.
 */
function readConnectorListResponse(payload: unknown): readonly ConnectorCatalogEntry[] {
  const record = requireRecord(payload, 'Connector list response');
  const connectors = field(record, 'connectors', 'connectors');
  if (connectors === undefined || connectors === null) return [];
  if (!Array.isArray(connectors)) invalid('connectors');
  return connectors.map(readConnectorCatalogEntry);
}

function readConnectorCatalogEntry(value: unknown): ConnectorCatalogEntry {
  const record = requireRecord(value, 'Connector');
  const connection = field(record, 'connection', 'connection');
  const actions = field(record, 'actions', 'actions');
  return freeze({
    provider: requireString(record, 'provider', 'provider'),
    ...optionalString(record, 'display_name', 'displayName', 'displayName'),
    ...optionalString(record, 'logo_url', 'logoUrl', 'logoUrl'),
    ...optionalString(record, 'status', 'status', 'status'),
    ...(connection === undefined || connection === null
      ? {}
      : { connection: readConnectionView(requireRecord(connection, 'connection')) }),
    ...(actions === undefined || actions === null
      ? {}
      : { actions: readActionState(requireRecord(actions, 'actions')) }),
  });
}

function readConnectionView(record: Record<string, unknown>): ConnectorConnectionView {
  return freeze({
    ...optionalString(record, 'status', 'status', 'status'),
    ...optionalNumber(record, 'connected_at_ms', 'connectedAtMs', 'connectedAtMs'),
    ...optionalNumber(record, 'expires_at_ms', 'expiresAtMs', 'expiresAtMs'),
    ...optionalNumber(record, 'last_used_at_ms', 'lastUsedAtMs', 'lastUsedAtMs'),
    ...optionalString(record, 'status_reason', 'statusReason', 'statusReason'),
  });
}

function readActionState(record: Record<string, unknown>): ConnectorActionState {
  return freeze({
    ...optionalBoolean(record, 'can_connect', 'canConnect', 'canConnect'),
    ...optionalBoolean(record, 'can_disconnect', 'canDisconnect', 'canDisconnect'),
    ...optionalString(record, 'connect_button_text', 'connectButtonText', 'connectButtonText'),
    ...optionalString(record, 'disabled_reason', 'disabledReason', 'disabledReason'),
  });
}
