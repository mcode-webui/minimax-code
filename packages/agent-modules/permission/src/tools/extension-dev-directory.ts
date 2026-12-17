/**
 * Where extension dev packages live under the runtime data directory:
 * `<dataDir>/<...EXTENSION_DEV_ROOT_SEGMENTS>/<sessionId>/<pluginId>/`.
 *
 * Kept as path segments so the extension host and the permission checker read
 * the same layout with their platform's path module. The permission rule treats
 * code inside this directory as authored by the Agent under the ordinary
 * file-write permission.
 */
export const EXTENSION_DEV_ROOT_SEGMENTS = ["v2", "plugin-dev", "extensions"] as const;

/** A session id that can name its dev directory. */
export const EXTENSION_DEV_SESSION_SEGMENT = /^[A-Za-z0-9_-]{1,128}$/u;
