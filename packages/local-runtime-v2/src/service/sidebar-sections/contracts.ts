import type { AppDb } from '../../infra/db/client.js';

/**
 * Runtime KV key that holds the whole desktop sidebar sections state. The
 * sidebar UI and the Agent `sidebar.section` tools read and write this one copy
 * so they never disagree.
 */
export const SIDEBAR_SECTIONS_PREFERENCE_KEY = 'sidebar-sections';
/**
 * Completion marker for the one-time import of a renderer's localStorage copy.
 * It lives in the same per-data-directory KV table, so every data directory
 * imports once and then keeps its own sections.
 */
export const SIDEBAR_SECTIONS_IMPORTED_PREFERENCE_KEY = 'sidebar-sections-imported';
export const SIDEBAR_SECTION_NAME_MAX_LENGTH = 30;
/** Block id of 置顶 inside `blockOrder`; section ids are `sec_*`, so it never collides. */
export const SIDEBAR_PINNED_BLOCK_ID = 'pinned';

export interface SidebarSectionRecord {
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
}

export interface SidebarSectionPinnedFrom {
  readonly sessions: Readonly<Record<string, string>>;
  readonly projects: Readonly<Record<string, string>>;
}

export interface SidebarSectionsState {
  readonly sections: readonly SidebarSectionRecord[];
  readonly assignments: Readonly<Record<string, string>>;
  readonly projectAssignments: Readonly<Record<string, string>>;
  readonly collapsed: Readonly<Record<string, boolean>>;
  readonly sessionOrder: Readonly<Record<string, readonly string[]>>;
  readonly pinnedFrom: SidebarSectionPinnedFrom;
  readonly blockOrder: readonly string[];
}

export type SidebarSectionTarget =
  | { readonly sessionId: string }
  | { readonly projectKey: string };

export type SidebarSectionsImportStatus = 'imported' | 'merged' | 'already_done' | 'failed';

export interface SidebarSectionsPinPort {
  isPinned(target: SidebarSectionTarget): Promise<boolean>;
  releasePin(target: SidebarSectionTarget): Promise<boolean>;
}

export interface SidebarSectionsServiceOptions {
  readonly db: AppDb;
  readonly pins: SidebarSectionsPinPort;
  readonly metrics?: { counter(name: string, value: number, labels?: Record<string, string>): void };
  readonly nowMs?: () => number;
}
