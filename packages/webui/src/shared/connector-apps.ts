// The Connector applications wire shape.
//
// Read-only on purpose. The actions here are the reads the management page and
// the plugin detail perform signed in; starting or ending a connection needs the
// OAuth completion surface/origin parameters the cloud has not accepted yet, so
// `connect`/`disconnect`/credential submission are a later lane rather than
// fields of this request.

export type WebuiConnectorAppsAction =
  | "listConnected"
  | "getDetail"
  | "getStatus"
  | "listTools";

export interface WebuiConnectorAppsRequest {
  readonly action: WebuiConnectorAppsAction;
  readonly input?: Record<string, unknown>;
}
