// The Host navigation state the WebUI shell publishes to Mini App pages.
//
// Kept pure so the mapping from the shell's own surfaces onto the Host
// allowlist (view, overlay, context) is testable without a DOM. The shell
// still owns what each destination does; this file only states what is
// currently on screen.

import type {
  MiniAppHostNavigationState,
  MiniAppHostPublishedState,
} from "@mavis/shared/miniapp-surface";

import type { WebuiShellSurface } from "../features/shell/projection/shell-surface.js";

export interface WebuiMiniAppHostNavigationInput {
  readonly surface: WebuiShellSurface;
  readonly selectedSessionId?: string;
  readonly settingsOpen: boolean;
}

export function webuiMiniAppHostNavigation(
  input: WebuiMiniAppHostNavigationInput,
): NonNullable<MiniAppHostPublishedState["navigation"]> {
  const { surface, selectedSessionId, settingsOpen } = input;
  let view: MiniAppHostNavigationState["view"];
  let scope: string;
  switch (surface.kind) {
    case "conversation":
      view = selectedSessionId ? "conversation" : "home";
      scope = selectedSessionId ? `session:${selectedSessionId}` : "home";
      break;
    case "plugin-management":
      view = "plugins";
      scope = `plugins:${surface.area}`;
      break;
    case "scheduling":
      view = "schedule";
      scope = "schedule";
      break;
    case "remote":
      view = "other";
      scope = "remote";
      break;
    case "launchpad":
      view = "other";
      scope = "launchpad";
      break;
    case "space":
      view = "other";
      scope = "space";
      break;
  }
  return {
    context: scope,
    view,
    overlay: settingsOpen ? { type: "settings" } : null,
  };
}
