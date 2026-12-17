// The Connector business's port and row shapes.
//
// The `connectorApps` operation carries reads and account writes. Every row
// below is a projection of a cloud answer, so a field the answer did not state
// stays optional here and is rendered as 未知 rather than as a default.

import type { PluginAppWaitingStatus } from "@mavis/shared/questionnaire";

import type { WebuiConnectorAppsRequest } from "../../../../shared/connector-apps.js";

export interface ConnectorPort {
  readonly connectorApps?: (request: WebuiConnectorAppsRequest) => Promise<unknown>;
}

export interface ConnectorConnection {
  status?: string;
  connectedAtMs?: number;
  expiresAtMs?: number;
  lastUsedAtMs?: number;
  statusReason?: string;
}

export interface ConnectorActions {
  canConnect?: boolean;
  canDisconnect?: boolean;
  connectButtonText?: string;
  disabledReason?: string;
}

export interface ConnectorCredentialFieldRow {
  name: string;
  label?: string;
  type?: string;
  required?: boolean;
  placeholder?: string;
}

export interface ConnectorAppRow {
  provider: string;
  displayName?: string;
  logoUrl?: string;
  darkLogoUrl?: string;
  description?: string;
  status?: string;
  statusReason?: string;
  connection?: ConnectorConnection;
  actions?: ConnectorActions;
  authType?: string;
  credentialFieldCount?: number;
  /** Field names/labels only: a stored value is never part of a read answer. */
  credentialFields?: readonly ConnectorCredentialFieldRow[];
  permissions?: readonly string[];
}

/** The browser-side projection of a connect/disconnect answer. */
export interface ConnectorConnectOutcomeView {
  kind: "credential_required" | "oauth" | "platform_managed" | "credential";
  authorizationUrl?: string;
  status?: string;
  /** The cloud's waiting reason beside a generic status, when stated. */
  statusReason?: string;
  /** Desktop's callback spelling of the same waiting reason. */
  errorReason?: string;
  connection?: ConnectorConnection;
  actions?: ConnectorActions;
  connector?: ConnectorAppRow;
}

export interface ConnectorDisconnectView {
  status: string;
  revoked?: boolean;
}

export interface ConnectorConnectContext {
  provider: string;
  origin: "management" | "plugin";
  appDisplayName: string;
  pluginName?: string;
  pluginDisplayName?: string;
}

export interface ConnectorCredentialSubmission {
  name: string;
  value: string;
}

/**
 * The write half's state.
 *
 * `credential` holds the field descriptions, never the values a person typed;
 * those travel as arguments to `submitCredentials` and are not stored. The
 * OAuth URL arrives from the server (built from its console base) and is opened
 * by the host; the owner only keeps it for the launcher to read once.
 */
export type ConnectorWriteOperation = "connect" | "disconnect";

/** Provider states that wait for a step the person takes outside MiniMax. */
export type ConnectorWaitingStatus = PluginAppWaitingStatus;

export interface ConnectorWriteState {
  readonly provider?: string;
  readonly state:
    | "idle"
    | "connecting"
    | "polling"
    | "credential"
    | "disconnecting"
    | "succeeded"
    | "failed";
  /** Which write produced this state; `succeeded` text follows it. */
  readonly operation?: ConnectorWriteOperation;
  readonly clientRequestId?: string;
  readonly authorizationUrl?: string;
  /** Set while OAuth polling waits for an external step (GitHub App install). */
  readonly waiting?: ConnectorWaitingStatus;
  readonly error?: string;
  readonly notice?: string;
  readonly credential?: {
    readonly provider: string;
    readonly appDisplayName: string;
    readonly fields: readonly ConnectorCredentialFieldRow[];
  };
}

export interface ConnectorToolRow {
  name: string;
  displayName?: string;
  description?: string;
  inputSchemaJson?: string;
}

/** Where one read stands. `unavailable` is "this host has no Connector client". */
export type ConnectorReadState =
  | "idle"
  | "loading"
  | "ready"
  | "error"
  | "unavailable";

/** The state name a row shows when the answer stated none. */
export const CONNECTOR_STATUS_UNKNOWN = "unknown";
