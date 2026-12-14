// The Connector business's port and row shapes.
//
// The transport member is the read-only `connectorApps` operation. Every row
// below is a projection of a cloud answer, so a field the answer did not state
// stays optional here and is rendered as 未知 rather than as a default.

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

export interface ConnectorAppRow {
  provider: string;
  displayName?: string;
  logoUrl?: string;
  darkLogoUrl?: string;
  description?: string;
  status?: string;
  connection?: ConnectorConnection;
  actions?: ConnectorActions;
  authType?: string;
  credentialFieldCount?: number;
  permissions?: readonly string[];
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
