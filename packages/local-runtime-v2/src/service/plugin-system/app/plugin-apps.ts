import type { PluginAppInfo } from "@mavis/protocol/local";

import type { ConnectorAppSummary } from "../contracts.js";

/**
 * Fills a package's declared App rows the way the catalogue fills an official
 * one: branding and the reader's connection state join by `provider`.
 *
 * A provider outside the enabled catalogue keeps only its declared identity, so
 * its row shows no connect action rather than a broken one. The join is a
 * projection — a declared App is a request to reuse a Host connector, not a
 * permission, and using the connector stays the Host's decision.
 */
export function withConnectorCatalog(
  apps: readonly PluginAppInfo[],
  connectors: readonly ConnectorAppSummary[],
): PluginAppInfo[] {
  const byProvider = new Map(connectors.map((connector) => [connector.provider, connector]));
  return apps.map((app) => {
    const connector = byProvider.get(app.provider);
    if (!connector) return app;
    // The reference join reads one logo and derives the dark one from it; a
    // separate dark column the catalogue does not answer is not read at all.
    const logoUrl = app.logoUrl || connector.logoUrl;
    return {
      ...app,
      ...(connector.displayName ? { displayName: connector.displayName } : {}),
      ...(logoUrl ? { logoUrl, darkLogoUrl: app.darkLogoUrl || logoUrl } : {}),
      ...(connector.status ? { status: connector.status } : {}),
      ...(connector.connection ? { connection: connector.connection } : {}),
      ...(connector.actions ? { actions: connector.actions } : {}),
    };
  });
}
