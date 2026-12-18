// Connector answers -> what the page shows.
//
// Two rules hold here. A field the answer omitted is "unknown", never a default
// that claims a connection; and a status this client has never seen is shown
// with its own raw name rather than mapped onto a known state, so a provider
// that invents one does not read as connected.

import {
  PLUGIN_APP_PERMISSIONS_COPY,
  PLUGIN_APP_STATUS_LABELS,
  pluginAppConnectionStatus,
  pluginAppWaitingCopy,
  pluginAppWaitingStatus,
} from "@mavis/shared/questionnaire";
import {
  PLUGIN_CLIENT_VERSION_REJECTED_CODE,
  PLUGIN_CLIENT_VERSION_REJECTED_STATUS,
} from "../../../projection/common/plugin-failure-text.js";
import {
  CONNECTOR_STATUS_UNKNOWN,
  type ConnectorActions,
  type ConnectorAppRow,
  type ConnectorConnectOutcomeView,
  type ConnectorConnection,
  type ConnectorCredentialFieldRow,
  type ConnectorDisconnectView,
  type ConnectorToolRow,
  type ConnectorWaitingStatus,
  type ConnectorWriteState,
} from "../contracts/connector-port.js";

export type ConnectorTone = "positive" | "warning" | "danger" | "muted";

export interface ConnectorStatusView {
  /** The state key used for the row's test attribute. */
  readonly key: string;
  /** The short label the page prints. */
  readonly label: string;
  /** What the state means, for the detail's line. */
  readonly detail: string;
  readonly tone: ConnectorTone;
}

const KNOWN_STATUSES: Readonly<
  Record<string, Omit<ConnectorStatusView, "key">>
> = {
  connected: {
    label: PLUGIN_APP_STATUS_LABELS.connected,
    detail: "连接有效，可直接使用该应用的授权。",
    tone: "positive",
  },
  needs_reconnect: {
    label: PLUGIN_APP_STATUS_LABELS.needs_reconnect,
    detail: "授权已失效或被撤销，需要重新连接后才能使用。",
    tone: "warning",
  },
  error: {
    label: PLUGIN_APP_STATUS_LABELS.error,
    detail: "云端报告连接出错；连接记录仍在，但当前不可用。",
    tone: "danger",
  },
  disconnected: {
    label: PLUGIN_APP_STATUS_LABELS.disconnected,
    detail: "云端报告该应用尚未连接。",
    tone: "muted",
  },
  disabled: {
    label: PLUGIN_APP_STATUS_LABELS.disabled,
    detail: "云端报告该应用已停用。",
    tone: "muted",
  },
  connecting: {
    label: PLUGIN_APP_STATUS_LABELS.connecting,
    detail: "授权流程尚未完成。",
    tone: "warning",
  },
  github_app_installation_required: {
    label: PLUGIN_APP_STATUS_LABELS.github_app_installation_required,
    detail: pluginAppWaitingCopy("github_app_installation_required"),
    tone: "warning",
  },
  github_app_installation_pending: {
    label: PLUGIN_APP_STATUS_LABELS.github_app_installation_pending,
    detail: pluginAppWaitingCopy("github_app_installation_pending"),
    tone: "warning",
  },
};

/**
 * Recognize a provider waiting for a person's external step.
 *
 * The cloud may state it as the status itself or as the status reason beside
 * `error`/`disconnected`; both read as waiting, never as a terminal failure.
 */
export function readConnectorWaitingStatus(
  status: string | undefined,
  statusReason?: string,
): ConnectorWaitingStatus | undefined {
  return pluginAppWaitingStatus(status, statusReason);
}

/** The status view for a status and its reason, letting a waiting step win over a generic error. */
export function readConnectorStatusView(
  status: string | undefined,
  statusReason?: string,
): ConnectorStatusView {
  return readConnectorStatus(readConnectorWaitingStatus(status, statusReason) ?? status);
}

/** The visible label for a waiting state, shared with the plugin App row. */
export function connectorWaitingLabel(waiting: ConnectorWaitingStatus): string {
  return PLUGIN_APP_STATUS_LABELS[waiting];
}

/** The visible copy for a waiting state. */
export function connectorWaitingCopy(waiting: ConnectorWaitingStatus): string {
  return pluginAppWaitingCopy(waiting);
}

/**
 * Whether a failed tools read is the cloud refusing this client's declared
 * version (base_resp 1406010011).
 *
 * Desktop's App permissions area checks the numeric code directly (module
 * 64476) and asks the person to connect; the local runtime translates the same
 * answer into `CLIENT_VERSION_REJECTED`. Both spellings mean that one refusal
 * and only it takes the connect-to-view branch.
 */
export function connectorToolsRequireConnect(errorCode: string | undefined): boolean {
  return (
    errorCode === String(PLUGIN_CLIENT_VERSION_REJECTED_STATUS) ||
    errorCode === PLUGIN_CLIENT_VERSION_REJECTED_CODE
  );
}

/** Which branch the App detail's tools area shows, in Desktop module 64476's order. */
export type ConnectorToolsSection =
  | { readonly kind: "loading" }
  | { readonly kind: "requires-connect"; readonly message: string }
  | { readonly kind: "error" }
  | { readonly kind: "ready" };

export function readConnectorToolsSection(
  state: string,
  errorCode: string | undefined,
): ConnectorToolsSection {
  if (state === "loading") return { kind: "loading" };
  if (state === "error" && connectorToolsRequireConnect(errorCode)) {
    return {
      kind: "requires-connect",
      message: PLUGIN_APP_PERMISSIONS_COPY.connect_to_view_permissions,
    };
  }
  if (state === "error") return { kind: "error" };
  return { kind: "ready" };
}

/** A Connector owner's current statement about one provider's connection state. */
export interface ConnectorAppStatusOverlay {
  readonly status?: string;
  readonly statusReason?: string;
}

/** The Connector owner's state the overlay is read from; structural so view layers need no application import. */
export interface ConnectorAppStatusSource {
  readonly listing?: { readonly apps?: readonly ConnectorAppRow[] };
  readonly detail?: {
    readonly provider: string;
    readonly app?: ConnectorAppRow;
    readonly status?: ConnectorStatusView;
  };
  readonly write?: ConnectorWriteState;
}

/**
 * The owner's settled write statement about one provider.
 *
 * A successful connect/disconnect (or a waiting step while polling) is fresher
 * than a detail snapshot captured before the write settled, so the dialog and
 * the 应用 page rows must read it before the old snapshot.
 */
export function connectorWriteStatusOverlay(
  provider: string,
  write: ConnectorWriteState | undefined,
): ConnectorAppStatusOverlay | undefined {
  if (write?.provider !== provider) return undefined;
  if (write.state === "succeeded") {
    if (write.operation === "connect") return { status: "connected" };
    if (write.operation === "disconnect") return { status: "disconnected" };
  }
  if (write.waiting) return { status: write.waiting };
  return undefined;
}

/** One provider's status from the Connector owner, or undefined when it has no fresher statement. */
export function connectorAppStatusOverlay(
  provider: string,
  source: ConnectorAppStatusSource,
): ConnectorAppStatusOverlay | undefined {
  const writeOverlay = connectorWriteStatusOverlay(provider, source.write);
  if (writeOverlay) return writeOverlay;
  const detail = source.detail?.provider === provider ? source.detail : undefined;
  const listed = source.listing?.apps?.find((app) => app.provider === provider);
  const app = detail?.app ?? listed;
  const detailStatus =
    detail?.status && detail.status.key !== CONNECTOR_STATUS_UNKNOWN ? detail.status.key : undefined;
  const status = detailStatus ?? pluginAppConnectionStatus(app);
  const statusReason = app?.statusReason ?? app?.connection?.statusReason;
  if (!status && !statusReason) return undefined;
  return {
    ...(status ? { status } : {}),
    ...(statusReason ? { statusReason } : {}),
  };
}

/** The owner's freshest status view for one provider, or undefined when it has none. */
export function readConnectorSourceStatusView(
  provider: string,
  source: ConnectorAppStatusSource,
): ConnectorStatusView | undefined {
  const overlay = connectorAppStatusOverlay(provider, source);
  if (!overlay || (!overlay.status && !overlay.statusReason)) return undefined;
  return readConnectorStatusView(overlay.status, overlay.statusReason);
}

/**
 * One status name -> its label.
 *
 * `undefined` (the answer stated no status) and any unrecognized value both
 * read as 未知; the raw name is kept so a provider-owned state is not erased.
 */
export function readConnectorStatus(status: string | undefined): ConnectorStatusView {
  const key = status?.trim() || CONNECTOR_STATUS_UNKNOWN;
  const known = KNOWN_STATUSES[key];
  if (known) return { key, ...known };
  return {
    key,
    label: PLUGIN_APP_STATUS_LABELS.unknown,
    detail:
      key === CONNECTOR_STATUS_UNKNOWN
        ? "云端没有报告这个应用的连接状态。"
        : `云端报告的状态「${key}」尚未识别。`,
    tone: "muted",
  };
}

/** Declared timestamps only; an omitted or invalid timestamp is not inferred. */
export function connectorConnectionTimes(connection: ConnectorConnection | undefined, now = Date.now()): readonly { label: string; value: string; expired?: boolean }[] {
  if (!connection) return [];
  const fields = [
    ["连接时间", connection.connectedAtMs],
    ["最后使用", connection.lastUsedAtMs],
    ["过期时间", connection.expiresAtMs],
  ] as const;
  return fields.flatMap(([label, value]) => {
    // An omitted field or epoch zero is not a recorded time; Desktop renders no
    // connection-time row at all, so never turn a placeholder into 1970.
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return [];
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return [];
    const expired = label === "过期时间" && value <= now;
    return [{ label, value: date.toLocaleString(), ...(expired ? { expired: true } : {}) }];
  });
}

/** The status a list row shows, using the one shared precedence and waiting rule. */
export function readConnectorAppStatus(app: ConnectorAppRow): ConnectorStatusView {
  return readConnectorStatus(pluginAppConnectionStatus(app));
}

export function projectConnectorAppList(payload: unknown): readonly ConnectorAppRow[] {
  const apps = record(payload)?.apps;
  if (!Array.isArray(apps)) return [];
  return apps.map(readApp).filter((app): app is ConnectorAppRow => app !== undefined);
}

export function projectConnectorAppDetail(payload: unknown): ConnectorAppRow | undefined {
  const value = record(payload);
  if (!value) return undefined;
  // The cloud envelope is `{connector}`; the server wraps the read as `{app}`.
  const nested = record(value.connector) ?? record(value.app);
  return readApp(nested ?? value);
}

/** One connect answer: credential-required, OAuth-pending, or a direct status. */
export function projectConnectorConnectOutcome(
  payload: unknown,
): ConnectorConnectOutcomeView | undefined {
  const value = record(payload);
  if (!value) return undefined;
  const kind = value.kind;
  if (
    kind !== "credential_required" &&
    kind !== "oauth" &&
    kind !== "platform_managed" &&
    kind !== "credential"
  ) {
    return undefined;
  }
  const connection = readConnection(value.connection);
  const actions = readActions(value.actions);
  const connector = record(value.connector) ? readApp(value.connector) : undefined;
  return {
    kind,
    ...optional("authorizationUrl", str(value.authorizationUrl)),
    ...optional("status", str(value.status)),
    ...optional(
      "statusReason",
      str(value.statusReason) ??
        str(value.status_reason) ??
        connection?.statusReason,
    ),
    ...optional(
      "errorReason",
      str(value.errorReason) ?? str(value.error_reason),
    ),
    ...(connection ? { connection } : {}),
    ...(actions ? { actions } : {}),
    ...(connector ? { connector } : {}),
  };
}

/** One disconnect answer; a missing status reads as `unknown`, never `disconnected`. */
export function projectConnectorDisconnect(payload: unknown): ConnectorDisconnectView {
  const value = record(payload);
  return {
    status: str(value?.status) ?? CONNECTOR_STATUS_UNKNOWN,
    ...optional("revoked", bool(value?.revoked)),
  };
}

export function projectConnectorTools(payload: unknown): readonly ConnectorToolRow[] {
  const tools = record(payload)?.tools;
  if (!Array.isArray(tools)) return [];
  return tools
    .map((value): ConnectorToolRow | undefined => {
      const item = record(value);
      const name = str(item?.name);
      if (!name) return undefined;
      return {
        name,
        ...optional("displayName", str(item?.displayName)),
        ...optional("description", str(item?.description)),
        ...optional("inputSchemaJson", str(item?.inputSchemaJson)),
      };
    })
    .filter((item): item is ConnectorToolRow => item !== undefined);
}

/**
 * The status read's own answer.
 *
 * Kept apart from the app row because the detail polls this one: it carries the
 * connection state without re-reading branding, and an answer that omits
 * `status` is still a successful read of "unknown".
 */
export function projectConnectorStatus(
  payload: unknown,
): {
  readonly status: string;
  readonly connection?: ConnectorConnection;
  readonly statusReason?: string;
} {
  const value = record(payload);
  const connection = readConnection(value?.connection);
  const status = str(value?.status) ?? connection?.status ?? CONNECTOR_STATUS_UNKNOWN;
  const statusReason =
    str(value?.statusReason) ??
    str(value?.status_reason) ??
    str(value?.errorReason) ??
    str(value?.error_reason) ??
    connection?.statusReason;
  return {
    status,
    ...(connection ? { connection } : {}),
    ...(statusReason ? { statusReason } : {}),
  };
}

function readApp(value: unknown): ConnectorAppRow | undefined {
  const item = record(value);
  if (!item) return undefined;
  const provider = str(item.provider);
  if (!provider) return undefined;
  const connection = readConnection(item.connection);
  const actions = readActions(item.actions);
  return {
    provider,
    ...optional("displayName", str(item.displayName)),
    ...optional("logoUrl", str(item.logoUrl)),
    ...optional("darkLogoUrl", str(item.darkLogoUrl)),
    ...optional("description", str(item.description)),
    ...optional("status", str(item.status)),
    ...optional(
      "statusReason",
      str(item.statusReason) ??
        str(item.status_reason) ??
        str(item.errorReason) ??
        str(item.error_reason),
    ),
    ...(connection ? { connection } : {}),
    ...(actions ? { actions } : {}),
    ...optional("authType", str(item.authType)),
    ...credentialFields(item),
    ...permissions(item),
  };
}

function readConnection(value: unknown): ConnectorConnection | undefined {
  const item = record(value);
  if (!item) return undefined;
  return {
    ...optional("status", str(item.status)),
    ...optional("connectedAtMs", num(item.connectedAtMs)),
    ...optional("expiresAtMs", num(item.expiresAtMs)),
    ...optional("lastUsedAtMs", num(item.lastUsedAtMs)),
    ...optional(
      "statusReason",
      str(item.statusReason) ??
        str(item.status_reason) ??
        str(item.errorReason) ??
        str(item.error_reason),
    ),
  };
}

function readActions(value: unknown): ConnectorActions | undefined {
  const item = record(value);
  if (!item) return undefined;
  return {
    ...optional("canConnect", bool(item.canConnect)),
    ...optional("canDisconnect", bool(item.canDisconnect)),
    ...optional("connectButtonText", str(item.connectButtonText)),
    ...optional("disabledReason", str(item.disabledReason)),
  };
}

function credentialFields(
  item: Record<string, unknown>,
): Pick<ConnectorAppRow, "credentialFieldCount" | "credentialFields"> {
  const fields = item.credentialFields;
  if (!Array.isArray(fields)) return {};
  const rows = fields
    .map((value): ConnectorCredentialFieldRow | undefined => {
      const field = record(value);
      const name = str(field?.name);
      if (!name) return undefined;
      return {
        name,
        ...optional("label", str(field?.label)),
        ...optional("type", str(field?.type)),
        ...optional("required", bool(field?.required)),
        ...optional("placeholder", str(field?.placeholder)),
      };
    })
    .filter((value): value is ConnectorCredentialFieldRow => value !== undefined);
  if (rows.length === 0) return {};
  return { credentialFieldCount: rows.length, credentialFields: rows };
}

function permissions(
  item: Record<string, unknown>,
): Pick<ConnectorAppRow, "permissions"> {
  const value = item.permissions;
  if (!Array.isArray(value)) return {};
  const items = value.filter((entry): entry is string => typeof entry === "string");
  return items.length > 0 ? { permissions: Object.freeze(items) } : {};
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function bool(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function optional<K extends string, V>(
  key: K,
  value: V | undefined,
): Partial<Record<K, V>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, V>);
}
