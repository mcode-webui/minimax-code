// Cloud response readers for the Connector application reads.
//
// Desktop calls these endpoints from the renderer and keeps only the two
// connection structs in its generated contract (`ConnectorConnectionView`,
// `ConnectorActionState`); the surrounding app record is cloud-shaped
// snake_case. These readers are therefore tolerant about the envelope and
// strict about the two things a surface keys on: a provider id, and a status
// that is either stated or absent.
//
// "Absent" is a value here. A list read that carries no `apps` list is an empty
// catalogue (a signed-in account with no connectors), and a status read that
// omits `status` is returned as `unknown` rather than invented as `connected`:
// the management page must show 未知 instead of claiming a connection the
// answer did not state.

import type {
  ConnectorActionState,
  ConnectorAppInfo,
  ConnectorAppStatus,
  ConnectorConnectionView,
  ConnectorCredentialField,
  ConnectorToolInfo,
} from '@mavis/protocol/local';

import { PluginSystemCloudTransportError } from '../cloud-transport.js';

/** The state name the app page shows when the cloud stated none. */
export const CONNECTOR_STATUS_UNKNOWN = 'unknown';

export function readConnectedAppsResponse(payload: unknown): readonly ConnectorAppInfo[] {
  const record = requireRecord(payload, 'Connector connected list response');
  const apps = field(record, 'apps', 'apps');
  if (apps === undefined || apps === null) return [];
  if (!Array.isArray(apps)) invalid('apps');
  return apps.map(readConnectorAppInfo).map(freeze);
}

/**
 * The detail answer is `{ connector: {...} }`.
 *
 * Desktop's renderer reads `t.connector` and throws when it is missing
 * (`87373` module 39444). That envelope comes first here; a nested `app` and a
 * bare record stay accepted because a test or an adapted host may pass them,
 * but the cloud shape is the one that must win, and a record that carries
 * neither an app nor a top-level `provider` still fails as `RESPONSE_INVALID`.
 */
export function readConnectorAppDetailResponse(payload: unknown): ConnectorAppInfo {
  const record = requireRecord(payload, 'Connector detail response');
  const nested = field(record, 'connector', 'connector') ?? field(record, 'app', 'app');
  const app = nested === undefined || nested === null ? record : requireRecord(nested, 'connector');
  return freeze(readConnectorAppInfo(app));
}

export function readConnectorStatusResponse(payload: unknown): ConnectorAppStatus {
  const record = requireRecord(payload, 'Connector status response');
  const connection = field(record, 'connection', 'connection');
  const actions = field(record, 'actions', 'actions');
  const stated =
    optionalString(record, 'status', 'status').status ??
    (connection && typeof connection === 'object' && !Array.isArray(connection)
      ? optionalString(connection as Record<string, unknown>, 'status', 'status').status
      : undefined);
  const statusReason =
    optionalString(record, 'status_reason', 'statusReason').statusReason ??
    optionalString(record, 'error_reason', 'errorReason').errorReason;
  return freeze({
    status: stated ?? CONNECTOR_STATUS_UNKNOWN,
    ...(connection === undefined || connection === null
      ? {}
      : { connection: readConnectionView(requireRecord(connection, 'connection')) }),
    ...(actions === undefined || actions === null
      ? {}
      : { actions: readActionState(requireRecord(actions, 'actions')) }),
    ...(statusReason ? { statusReason } : {}),
  });
}

/**
 * The connect answer: `{authorization_url?, status?, connection?, actions?}`.
 *
 * A missing field stays absent: whether the caller must open the OAuth URL or
 * accept a direct status is decided from what the answer actually carries, not
 * from a default that would look like a finished connection.
 */
export function readConnectorConnectResponse(payload: unknown): {
  readonly authorizationUrl?: string;
  readonly status?: string;
  readonly statusReason?: string;
  readonly errorReason?: string;
  readonly connection?: ConnectorConnectionView;
  readonly actions?: ConnectorActionState;
} {
  const record = requireRecord(payload, 'Connector connect response');
  const connection = field(record, 'connection', 'connection');
  const actions = field(record, 'actions', 'actions');
  return freeze({
    ...optionalString(record, 'authorization_url', 'authorizationUrl'),
    ...optionalString(record, 'status', 'status'),
    ...optionalString(record, 'status_reason', 'statusReason'),
    ...optionalString(record, 'error_reason', 'errorReason'),
    ...(connection === undefined || connection === null
      ? {}
      : { connection: readConnectionView(requireRecord(connection, 'connection')) }),
    ...(actions === undefined || actions === null
      ? {}
      : { actions: readActionState(requireRecord(actions, 'actions')) }),
  });
}

/** The disconnect answer: a status, the GitHub revocation verdict, and state. */
export function readConnectorDisconnectResponse(payload: unknown): {
  readonly status: string;
  readonly revoked?: boolean;
  readonly connection?: ConnectorConnectionView;
  readonly actions?: ConnectorActionState;
} {
  const record = requireRecord(payload, 'Connector disconnect response');
  const connection = field(record, 'connection', 'connection');
  const actions = field(record, 'actions', 'actions');
  return freeze({
    status: optionalString(record, 'status', 'status').status ?? CONNECTOR_STATUS_UNKNOWN,
    ...optionalBoolean(record, 'revoked', 'revoked'),
    ...(connection === undefined || connection === null
      ? {}
      : { connection: readConnectionView(requireRecord(connection, 'connection')) }),
    ...(actions === undefined || actions === null
      ? {}
      : { actions: readActionState(requireRecord(actions, 'actions')) }),
  });
}

export function readConnectorToolsResponse(payload: unknown): readonly ConnectorToolInfo[] {
  const record = requireRecord(payload, 'Connector tools response');
  const tools = field(record, 'tools', 'tools');
  if (tools === undefined || tools === null) return [];
  if (!Array.isArray(tools)) invalid('tools');
  return tools.map(readConnectorTool).map(freeze);
}

function readConnectorAppInfo(value: unknown): ConnectorAppInfo {
  const record = requireRecord(value, 'Connector app');
  const connection = field(record, 'connection', 'connection');
  const actions = field(record, 'actions', 'actions');
  const statusReason =
    optionalString(record, 'status_reason', 'statusReason').statusReason ??
    optionalString(record, 'error_reason', 'errorReason').errorReason;
  return {
    provider: requireString(record, 'provider', 'provider'),
    ...optionalString(record, 'display_name', 'displayName'),
    ...optionalString(record, 'logo_url', 'logoUrl'),
    ...optionalString(record, 'dark_logo_url', 'darkLogoUrl'),
    ...optionalString(record, 'description', 'description'),
    ...optionalString(record, 'status', 'status'),
    ...(statusReason ? { statusReason } : {}),
    ...(connection === undefined || connection === null
      ? {}
      : { connection: readConnectionView(requireRecord(connection, 'connection')) }),
    ...(actions === undefined || actions === null
      ? {}
      : { actions: readActionState(requireRecord(actions, 'actions')) }),
    ...optionalString(record, 'auth_type', 'authType'),
    ...credentialFields(record),
    ...permissions(record),
  };
}

/**
 * The fields a credential provider's form is built from.
 *
 * Desktop reads `credential_fields` first and falls back to `credential.inputs`
 * (`82739` module 19218), so a provider that moved the list keeps its form.
 */
function credentialFields(
  record: Record<string, unknown>,
): Pick<ConnectorAppInfo, 'credentialFields'> {
  const stated = field(record, 'credential_fields', 'credentialFields');
  const nested = field(record, 'credential', 'credential');
  const fallback =
    nested !== null && typeof nested === 'object' && !Array.isArray(nested)
      ? field(nested as Record<string, unknown>, 'inputs', 'inputs')
      : undefined;
  const value = Array.isArray(stated) && stated.length > 0 ? stated : fallback;
  if (!Array.isArray(value) || value.length === 0) return {};
  const fields = value
    .filter((item): item is Record<string, unknown> => item !== null && typeof item === 'object' && !Array.isArray(item))
    .map(readCredentialField)
    .filter((item): item is ConnectorCredentialField => item !== undefined);
  return fields.length > 0 ? { credentialFields: Object.freeze(fields) } : {};
}

function readCredentialField(record: Record<string, unknown>): ConnectorCredentialField | undefined {
  const name = optionalString(record, 'name', 'name').name;
  if (!name) return undefined;
  return Object.freeze({
    name,
    ...optionalString(record, 'label', 'label'),
    ...optionalString(record, 'type', 'type'),
    ...optionalBoolean(record, 'required', 'required'),
    ...optionalString(record, 'placeholder', 'placeholder'),
  });
}

function permissions(record: Record<string, unknown>): Pick<ConnectorAppInfo, 'permissions'> {
  const value = field(record, 'permissions', 'permissions');
  if (!Array.isArray(value) || value.length === 0) return {};
  const items = value.filter((item): item is string => typeof item === 'string');
  return items.length > 0 ? { permissions: Object.freeze(items) } : {};
}

function readConnectorTool(value: unknown): ConnectorToolInfo {
  const record = requireRecord(value, 'Connector tool');
  const name =
    optionalString(record, 'name', 'name').name ??
    optionalString(record, 'tool_name', 'toolName').toolName ??
    optionalString(record, 'provider_tool_name', 'providerToolName').providerToolName;
  if (!name) invalid('name');
  return {
    name,
    ...optionalString(record, 'display_name', 'displayName'),
    ...optionalString(record, 'description', 'description'),
    ...inputSchema(record),
  };
}

/**
 * A tool's input schema as JSON, whichever shape the cloud chose.
 *
 * Desktop's call surface passes `input_schema_json` through; a detail read that
 * answers the schema as an object is stringified here so the client has one
 * shape to render and no schema is silently dropped.
 */
function inputSchema(record: Record<string, unknown>): Pick<ConnectorToolInfo, 'inputSchemaJson'> {
  const stated = field(record, 'input_schema_json', 'inputSchemaJson');
  if (typeof stated === 'string') return { inputSchemaJson: stated };
  const structured = field(record, 'input_schema', 'inputSchema');
  if (structured === undefined || structured === null) return {};
  if (typeof structured === 'object') return { inputSchemaJson: JSON.stringify(structured) };
  return {};
}

function readConnectionView(record: Record<string, unknown>): ConnectorConnectionView {
  const statusReason =
    optionalString(record, 'status_reason', 'statusReason').statusReason ??
    optionalString(record, 'error_reason', 'errorReason').errorReason;
  return freeze({
    ...optionalString(record, 'status', 'status'),
    ...optionalNumber(record, 'connected_at_ms', 'connectedAtMs'),
    ...optionalNumber(record, 'expires_at_ms', 'expiresAtMs'),
    ...optionalNumber(record, 'last_used_at_ms', 'lastUsedAtMs'),
    ...(statusReason ? { statusReason } : {}),
  });
}

function readActionState(record: Record<string, unknown>): ConnectorActionState {
  return freeze({
    ...optionalBoolean(record, 'can_connect', 'canConnect'),
    ...optionalBoolean(record, 'can_disconnect', 'canDisconnect'),
    ...optionalString(record, 'connect_button_text', 'connectButtonText'),
    ...optionalString(record, 'disabled_reason', 'disabledReason'),
  });
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) invalid(label);
  return value as Record<string, unknown>;
}

function field(record: Record<string, unknown>, snake: string, camel: string): unknown {
  return record[snake] ?? record[camel];
}

function requireString(record: Record<string, unknown>, snake: string, camel: string): string {
  const value = field(record, snake, camel);
  if (typeof value !== 'string' || value.length === 0) invalid(snake);
  return value;
}

function optionalString(
  record: Record<string, unknown>,
  snake: string,
  camel: string,
): Record<string, string> {
  const value = field(record, snake, camel);
  // For optional fields, null is equivalent to absence; do not mistake server
  // nulls for invalid responses.
  if (value === undefined || value === null) return {};
  if (typeof value !== 'string') invalid(snake);
  return { [camel]: value };
}

function optionalBoolean(
  record: Record<string, unknown>,
  snake: string,
  camel: string,
): Record<string, boolean> {
  const value = field(record, snake, camel);
  if (value === undefined || value === null) return {};
  if (typeof value !== 'boolean') invalid(snake);
  return { [camel]: value };
}

function optionalNumber(
  record: Record<string, unknown>,
  snake: string,
  camel: string,
): Record<string, number> {
  const value = field(record, snake, camel);
  if (value === undefined || value === null) return {};
  if (typeof value !== 'number' || !Number.isFinite(value)) invalid(snake);
  return { [camel]: value };
}

function invalid(label: string): never {
  throw new PluginSystemCloudTransportError('RESPONSE_INVALID', `${label} is invalid`);
}

function freeze<T extends object>(value: T): Readonly<T> {
  return Object.freeze(value);
}
