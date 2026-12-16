// Plugin capability port.
//
// Plugin management and the skill catalogue. Split from the monolithic
// `WebuiTransport`; `transport.ts` composes it. Every method stays optional —
// `undefined` means "the operation is not wired".
//
// `listSkills` was declared on `SettingsPort` until the port re-file. The skill
// catalogue is `plugins`' surface, and counting a port's actions rather than its
// members is why a one-member port is not a reason to leave it where the
// server's own grouping happens to put it.
//
// The port declares four members, and none of their figures is the business's size:
// `pluginManagement` carries 50 actions behind one member
// (`packages/webui/docs/reference/plugin-action-inventory.md`), `connectorApps` carries the
// Connector application surface, `listSkills` is the skill catalogue, and
// `readSkillPackageContent` is the one server-local read this business needs — a published
// skill's `SKILL.md`, which only the server can fetch.

import type { WebuiPluginManagementRequest } from "../../../../shared/plugin-management.js";
import type { WebuiConnectorAppsRequest } from "../../../../shared/connector-apps.js";

export interface PluginPort {
  readonly pluginManagement?: (request: WebuiPluginManagementRequest) => Promise<unknown>;
  /**
   * Connector application reads and runtime-gated account writes.
   *
   * Separate from `pluginManagement` because it is a different business with a
   * different truth (the cloud's connection state, not the local plugin
   * catalogue). Absent means this host has no Connector client; the page says
   * so instead of rendering an empty list.
   */
  readonly connectorApps?: (request: WebuiConnectorAppsRequest) => Promise<unknown>;
  /**
   * One published skill package's `SKILL.md` body.
   *
   * A server-local read (the browser cannot fetch the package), so unlike every
   * other member here it never reaches the runtime host. Absent means this host
   * has no server-side package reader, and the detail then shows no body instead
   * of an empty preview.
   */
  readonly readSkillPackageContent?: (request: {
    readonly sourceUrl: string;
  }) => Promise<{ readonly content: string }>;
  readonly listSkills?: (request?: {
    readonly agentName?: string;
  }) => Promise<{
    readonly skills: readonly {
      readonly name: string;
      readonly displayName?: string;
      readonly description?: string;
    }[];
  }>;
}
