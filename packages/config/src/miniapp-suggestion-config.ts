/**
 * The account's own Mini App recommendation switch. Absent means the user
 * never chose, so the config file's value (or the default, on) stays in charge.
 */
export interface MiniAppSuggestionConfig {
  enabled?: boolean;
  /** Unix ms when the switch last turned on; drives the display window. */
  enabledSince?: number;
}

/** Parses `miniAppSuggestion`; missing or malformed fields keep the defaults. */
export function parseMiniAppSuggestionConfig(raw: {
  readonly miniAppSuggestion?: unknown;
}): MiniAppSuggestionConfig {
  const value = raw.miniAppSuggestion;
  const obj =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  return {
    enabled: typeof obj.enabled === "boolean" ? obj.enabled : true,
    ...(typeof obj.enabledSince === "number" &&
    Number.isFinite(obj.enabledSince) &&
    obj.enabledSince >= 0
      ? { enabledSince: obj.enabledSince }
      : {}),
  };
}

/**
 * Fills the account's own switch into a config snapshot, so the runtime and
 * the config the UI reads see one value. Without an account record the file
 * value stays in charge: the account has not decided yet.
 */
export function withEffectiveMiniAppSuggestion<
  T extends { readonly miniAppSuggestion?: MiniAppSuggestionConfig },
>(config: T, account: MiniAppSuggestionConfig | undefined): T {
  if (!account) return config;
  return {
    ...config,
    miniAppSuggestion: {
      enabled: account.enabled,
      ...(typeof account.enabledSince === "number"
        ? { enabledSince: account.enabledSince }
        : {}),
    },
  };
}
