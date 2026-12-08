import { readEnvSwitch } from './browser-beta-flags.js';

/** Browser configuration shared by local providers (`browser:` in config.yaml). */
export interface BrowserConfig {
  /** Optional Chrome executable path. Omit it to use Chrome for Testing. */
  chromePath?: string;
  /** `false` shows the Chrome window; omitted or `true` keeps Chrome headless. */
  headless?: boolean;
  /** Automatic post-action screenshots. */
  screenshot?: {
    /**
     * Browser calls inside a run_code program get the automatic post-action
     * screenshot. Omitted: yes.
     */
    ptcAuto?: boolean;
  };
  /**
   * The model reads `inspect` and semantic `query` pages as one line per
   * element (`ref role name [state]`), and gets the short Browser description
   * and the short builtin Skill. Omitted: on. Resolved by
   * `resolveBrowserCompactInspect`, where `ARCHON_BROWSER_COMPACT_INSPECT`
   * overrides this value.
   */
  compactInspect?: boolean;
  /**
   * Whether the isolated Chromium this process launches and owns may be used.
   *
   * Off unless the configuration says otherwise: a browser that starts on its
   * own is a browser the person did not ask for.
   */
  isolatedChromium?: boolean;
  /** Whether the person's Microsoft Edge may be driven through the extension bridge. */
  edge?: boolean;
  /** Whether the person's Google Chrome may be driven through the extension bridge. */
  chrome?: boolean;
  /**
   * Whether a caller may send every DevTools command the active provider
   * exposes, instead of only the restricted command set.
   */
  fullCdp?: boolean;
}

/**
 * The browser configuration a fresh install has: no browser, no Full CDP.
 *
 * Every authorization is absent rather than merely false, so a caller reading
 * the configuration cannot mistake "not configured" for "configured off" and
 * quietly widen a gate.
 */
export const BROWSER_CONFIG_DEFAULTS: BrowserConfig = {
  isolatedChromium: false,
  edge: false,
  chrome: false,
  fullCdp: false,
};

export function parseBrowserConfig(raw: unknown): BrowserConfig {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...BROWSER_CONFIG_DEFAULTS };
  }
  const chromePath = Reflect.get(raw, 'chromePath');
  const parsedChromePath =
    typeof chromePath === 'string' && chromePath.trim() ? chromePath.trim() : undefined;
  const headless = Reflect.get(raw, 'headless');
  const screenshot: unknown = Reflect.get(raw, 'screenshot');
  const ptcAuto =
    screenshot !== null && typeof screenshot === 'object'
      ? Reflect.get(screenshot, 'ptcAuto')
      : undefined;
  const compactInspect = Reflect.get(raw, 'compactInspect');
  return {
    ...BROWSER_CONFIG_DEFAULTS,
    ...(parsedChromePath ? { chromePath: parsedChromePath } : {}),
    ...(typeof headless === 'boolean' ? { headless } : {}),
    ...(typeof ptcAuto === 'boolean' ? { screenshot: { ptcAuto } } : {}),
    ...(typeof compactInspect === 'boolean' ? { compactInspect } : {}),
    isolatedChromium: parseBooleanFlag(raw, 'isolatedChromium'),
    edge: parseBooleanFlag(raw, 'edge'),
    chrome: parseBooleanFlag(raw, 'chrome'),
    fullCdp: parseBooleanFlag(raw, 'fullCdp'),
  };
}

/**
 * A switch is on only when the configuration says `true` in so many words.
 *
 * Anything else — a string, a number, a missing key — leaves it off. A switch
 * that turned itself on because a config file held `"true"` would be a switch
 * that could be turned on by accident.
 */
function parseBooleanFlag(raw: object, key: string): boolean {
  return Reflect.get(raw, key) === true;
}

/**
 * `browser.compactInspect`: compact `inspect`/semantic `query` text for the
 * model plus the short Browser description and builtin Skill. On unless
 * config.yaml says `browser.compactInspect: false`; a set
 * `ARCHON_BROWSER_COMPACT_INSPECT` wins over config.yaml (`1`/`true`/`on`
 * enables, `0`/`false`/`off` disables; any other value keeps config.yaml).
 */
export function resolveBrowserCompactInspect(
  configured: boolean | undefined,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return readEnvSwitch(env, 'ARCHON_BROWSER_COMPACT_INSPECT') ?? configured !== false;
}
