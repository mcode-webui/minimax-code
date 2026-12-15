// Browser storage IO.
//

import { isNoProjectFlag } from "./no-project.js";
import {
  parseTeamModeOff,
  parseTeamModeSessionChoices,
  type TeamModeSessionChoices,
} from "./team-mode.js";

export const NO_PROJECT_STORAGE_KEY = "mavis-no-project";
export const TEAM_MODE_STORAGE_KEY = "mavis-team-mode";
export const TEAM_MODE_SESSION_STORAGE_KEY = "mavis-team-mode:sessions:v1";
export const WEBUI_COMPOSER_STATE_KEY = "webui.composer.state.v1";

export function getWebuiBrowserStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export interface WebuiBrowserStorage {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
  readonly removeItem: (key: string) => void;
  readonly readNoProjectFlag: () => boolean;
  readonly writeNoProjectFlag: (value: boolean) => void;
  readonly readTeamModeOff: () => boolean;
  readonly writeTeamModeOff: (value: boolean) => void;
  readonly readTeamModeSessionChoices: () => TeamModeSessionChoices;
  readonly writeTeamModeSessionChoice: (sessionId: string, value: boolean) => void;
  readonly loadComposer: <T>(parse: (raw: string | null | undefined) => T) => T;
  readonly saveComposer: <T>(
    state: T,
    serialize: (state: T, keepKeys?: readonly string[]) => string,
    keepKeys?: readonly string[],
  ) => void;
  /**
   * The rail's browser-local overlays. Declared here as part of the adapter's
   * own surface; the sessions feature states the subset it needs in
   * `features/sessions/bindings/use-session-rail-pins.ts` and this adapter
   * satisfies it structurally, so a feature binding holds a contract rather
   * than this module.
   */
  readonly readSessionPins: (kind: WebuiSessionOverlay) => Record<string, boolean>;
  readonly toggleSessionPins: (
    kind: WebuiSessionOverlay,
    sessionId: string,
  ) => Record<string, boolean>;
  readonly readProjectPins: () => Record<string, boolean>;
  readonly toggleProjectPin: (projectKey: string) => Record<string, boolean>;
  readonly readProjectNames: () => Record<string, string>;
  readonly writeProjectName: (projectKey: string, name: string) => Record<string, string>;
  readonly readPinnedOrder: () => WebuiBrowserPinnedOrder;
  readonly writePinnedOrder: (items: WebuiBrowserPinnedOrder) => WebuiBrowserPinnedOrder;
  readonly readPinnedOrderFallback: () => boolean;
  readonly writePinnedOrderFallback: (value: boolean) => void;
}

export type WebuiBrowserPinnedOrder = readonly {
  readonly item_type: "session" | "project" | "agent";
  readonly id: string;
  readonly project_key?: string;
}[];

/** Browser persistence boundary. Pure parsing and pruning remain in projection/value modules. */
export function createWebuiBrowserStorage(
  storage: Storage | undefined,
): WebuiBrowserStorage {
  const readTeamChoices = (): TeamModeSessionChoices => {
    if (!storage) return {};
    return parseTeamModeSessionChoices(storage.getItem(TEAM_MODE_SESSION_STORAGE_KEY));
  };
  const browserStorage: WebuiBrowserStorage = {
    getItem: (key) => {
      try { return storage?.getItem(key) ?? null; } catch { return null; }
    },
    setItem: (key, value) => {
      try { storage?.setItem(key, value); } catch { /* Preferences are best-effort. */ }
    },
    removeItem: (key) => {
      try { storage?.removeItem(key); } catch { /* Preferences are best-effort. */ }
    },
    readNoProjectFlag: () => {
      if (!storage) return false;
      try {
        return isNoProjectFlag(storage.getItem(NO_PROJECT_STORAGE_KEY));
      } catch {
        return false;
      }
    },
    writeNoProjectFlag: (value) => {
      if (!storage) return;
      try {
        if (value) storage.setItem(NO_PROJECT_STORAGE_KEY, "true");
        else storage.removeItem(NO_PROJECT_STORAGE_KEY);
      } catch {
        // Storage can be unavailable or full; retain the in-memory choice.
      }
    },
    readTeamModeOff: () => storage ? parseTeamModeOff(storage.getItem(TEAM_MODE_STORAGE_KEY)) : true,
    writeTeamModeOff: (value) => storage?.setItem(TEAM_MODE_STORAGE_KEY, JSON.stringify(value)),
    readTeamModeSessionChoices: readTeamChoices,
    writeTeamModeSessionChoice: (sessionId, value) => {
      if (!storage) return;
      storage.setItem(TEAM_MODE_SESSION_STORAGE_KEY, JSON.stringify({ ...readTeamChoices(), [sessionId]: value }));
    },
    loadComposer: (parse) => {
      if (!storage) return parse(undefined);
      try {
        return parse(storage.getItem(WEBUI_COMPOSER_STATE_KEY));
      } catch {
        return parse(undefined);
      }
    },
    saveComposer: (state, serialize, keepKeys) => {
      if (!storage) return;
      try {
        storage.setItem(WEBUI_COMPOSER_STATE_KEY, serialize(state, keepKeys));
      } catch {
        // Draft/history persistence is best-effort; the live composer keeps working.
      }
    },
    // The rail's overlays. The keys and the stored format stay in this module,
    // while the rail's binding reads them through the interface in
    // `features/sessions/bindings/use-session-rail-pins.ts`, which this
    // adapter satisfies. Self-reference is safe: these run after construction.
    readSessionPins: (kind) => readSessionPins(kind, browserStorage),
    toggleSessionPins: (kind, sessionId) =>
      toggleSessionPins(kind, sessionId, browserStorage),
    readProjectPins: () => readProjectPins(browserStorage),
    toggleProjectPin: (projectKey) => toggleProjectPin(projectKey, browserStorage),
    readProjectNames: () => readProjectNames(browserStorage),
    writeProjectName: (projectKey, name) =>
      writeProjectName(projectKey, name, browserStorage),
    readPinnedOrder: () => readPinnedOrder(browserStorage),
    writePinnedOrder: (items) => writePinnedOrder(items, browserStorage),
    readPinnedOrderFallback: () => readPinnedOrderFallback(browserStorage),
    writePinnedOrderFallback: (value) =>
      writePinnedOrderFallback(value, browserStorage),
  };
  return browserStorage;
}

// ---------------------------------------------------------------------------
// The rail's overlay flags. They live here rather than in the sessions feature's
// rail component (`features/sessions/ui/LeftRail.tsx`): browser storage IO
// belongs with the storage keys and readers, not in a component file. The
// component keeps the frame.
// ---------------------------------------------------------------------------

export const WEBUI_SESSION_OVERLAY_KEYS = {
  pins: "mavis-webui-session-pins:v1",
  archives: "mavis-webui-session-archives:v1",
} as const;

export const WEBUI_PROJECT_OVERLAY_KEYS = {
  pins: "mavis-webui-project-pins:v1",
  names: "mavis-webui-project-names:v1",
} as const;

export type WebuiSessionOverlay = "pins" | "archives";

export function readSessionPins(kind: WebuiSessionOverlay, storage: WebuiBrowserStorage): Record<string, boolean> {
  try {
    const value = JSON.parse(storage.getItem(WEBUI_SESSION_OVERLAY_KEYS[kind]) ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

export function toggleSessionPins(kind: WebuiSessionOverlay, sessionId: string, storage: WebuiBrowserStorage): Record<string, boolean> {
  const next = readSessionPins(kind, storage);
  if (next[sessionId]) delete next[sessionId]; else next[sessionId] = true;
  storage.setItem(WEBUI_SESSION_OVERLAY_KEYS[kind], JSON.stringify(next));
  return next;
}

export function readProjectPins(storage: WebuiBrowserStorage): Record<string, boolean> {
  try {
    const value = JSON.parse(storage.getItem(WEBUI_PROJECT_OVERLAY_KEYS.pins) ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

export function toggleProjectPin(projectKey: string, storage: WebuiBrowserStorage): Record<string, boolean> {
  const next = readProjectPins(storage);
  if (next[projectKey]) delete next[projectKey]; else next[projectKey] = true;
  storage.setItem(WEBUI_PROJECT_OVERLAY_KEYS.pins, JSON.stringify(next));
  return next;
}

export function readProjectNames(storage: WebuiBrowserStorage): Record<string, string> {
  try {
    const value = JSON.parse(storage.getItem(WEBUI_PROJECT_OVERLAY_KEYS.names) ?? "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
    );
  } catch {
    return {};
  }
}

export function writeProjectName(projectKey: string, name: string, storage: WebuiBrowserStorage): Record<string, string> {
  const next = readProjectNames(storage);
  next[projectKey] = name;
  storage.setItem(WEBUI_PROJECT_OVERLAY_KEYS.names, JSON.stringify(next));
  return next;
}

export const WEBUI_RAIL_PINNED_ORDER_STORAGE_KEY = "mavis-webui-pinned-order:v1";
export const WEBUI_RAIL_PINNED_ORDER_FALLBACK_KEY =
  "mavis-webui-pinned-order-fallback:v1";

export function readPinnedOrderFallback(storage: WebuiBrowserStorage): boolean {
  try {
    return storage.getItem(WEBUI_RAIL_PINNED_ORDER_FALLBACK_KEY) === "true";
  } catch {
    return false;
  }
}

export function writePinnedOrderFallback(
  value: boolean,
  storage: WebuiBrowserStorage,
): void {
  if (value) storage.setItem(WEBUI_RAIL_PINNED_ORDER_FALLBACK_KEY, "true");
  else storage.removeItem(WEBUI_RAIL_PINNED_ORDER_FALLBACK_KEY);
}

export function readPinnedOrder(storage: WebuiBrowserStorage): WebuiBrowserPinnedOrder {
  try {
    const value = JSON.parse(
      storage.getItem(WEBUI_RAIL_PINNED_ORDER_STORAGE_KEY) ?? "[]",
    );
    if (!Array.isArray(value)) return [];
    const items: Array<{
      item_type: "session" | "project" | "agent";
      id: string;
      project_key?: string;
    }> = [];
    for (const raw of value) {
      if (raw === null || typeof raw !== "object" || Array.isArray(raw)) continue;
      const entry = raw as Record<string, unknown>;
      if (
        entry.item_type !== "session" &&
        entry.item_type !== "project" &&
        entry.item_type !== "agent"
      ) {
        continue;
      }
      const id = typeof entry.id === "string" ? entry.id.trim() : "";
      if (!id) continue;
      const projectKey =
        entry.project_key === undefined
          ? undefined
          : typeof entry.project_key === "string"
            ? entry.project_key.trim()
            : "";
      if (entry.project_key !== undefined && !projectKey) continue;
      items.push({
        item_type: entry.item_type,
        id,
        ...(projectKey ? { project_key: projectKey } : {}),
      });
    }
    return items;
  } catch {
    return [];
  }
}

export function writePinnedOrder(
  items: WebuiBrowserPinnedOrder,
  storage: WebuiBrowserStorage,
): WebuiBrowserPinnedOrder {
  const normalized = items.flatMap((item) => {
    const id = item.id.trim();
    if (!id) return [];
    const projectKey = item.project_key?.trim();
    return [
      {
        item_type: item.item_type,
        id,
        ...(projectKey ? { project_key: projectKey } : {}),
      },
    ];
  });
  storage.setItem(
    WEBUI_RAIL_PINNED_ORDER_STORAGE_KEY,
    JSON.stringify(normalized),
  );
  return normalized;
}
