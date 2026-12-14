// The Connector applications wire shape.
//
// Reads (listConnected, getDetail, getStatus, listTools) and the first-party
// writes Desktop performs itself: start a connection (the runtime builds the
// OAuth completion URL from its own console base, never the browser), submit
// credential fields, and end a connection.

export type WebuiConnectorAppsAction =
  | "listConnected"
  | "getDetail"
  | "getStatus"
  | "listTools"
  | "connect"
  | "connectWithCredentials"
  | "disconnect";

export interface WebuiConnectorAppsRequest {
  readonly action: WebuiConnectorAppsAction;
  readonly input?: Record<string, unknown>;
}
