// The Mini App proxy the WebUI service owns.
//
// One listener for every Mini App, and this is where it lives.
//
//   * **A listener outlives a request.** `openMiniApp` registers a Mini App on
//     it, `stopMiniApp` drops that registration, and a service that shuts down
//     while a Mini App is still running has to close the listener too —
//     otherwise the process exits holding the published port, and the next
//     start fails to bind it.
//   * **The port is fixed.** Every Mini App is published on one port, so a Mini
//     App that arrives in the store does not ask the deployment for another
//     firewall rule and another port forward. The Mini Apps are told apart by
//     the path they are served under, not by the port they answer on.
//   * **The listener is bound early.** It is bound when the service starts
//     rather than when the first Mini App opens: the runtime draws its own Mini
//     App ports from the same range, and a listener that waited would lose the
//     port to a Mini App that has no business holding it.

import {
  DEFAULT_MINIAPP_PROXY_PORT,
  normalizeMiniAppOriginDomain,
  startMiniAppProxyHost,
  type MiniAppProxy,
  type MiniAppProxyHost,
  type MiniAppProxyRegistration,
  type MiniAppProxyStarter,
} from "./proxy.js";
import type { WebuiCredential } from "../credentials.js";
import { isLoopbackHost } from "../access-policy.js";

export type MiniAppOriginIsolation = "auto" | "per-app" | "shared";
export type MiniAppOriginScheme = "http" | "https";

export interface MiniAppOriginOptions {
  /** How Mini Apps are separated on the listener. Defaults to `auto`. */
  readonly isolation?: MiniAppOriginIsolation;
  /** Base DNS domain for per-app hostnames, e.g. `miniapps.example.com`. */
  readonly domain?: string;
  /** Browser-facing scheme for per-app origins. */
  readonly scheme?: MiniAppOriginScheme;
  /** Browser-facing port for per-app origins when it is not the scheme default. */
  readonly port?: number;
}

export interface ResolvedMiniAppOrigin {
  readonly mode: "per-app" | "shared";
  /** Absent for `.localhost` loopback origins and for shared mode. */
  readonly domain?: string;
  readonly scheme: MiniAppOriginScheme;
  readonly port?: number;
  /** Deployment warnings to print at startup; never silent about shared risk. */
  readonly warnings: readonly string[];
}

/**
 * Read the Mini App origin settings from the process environment.
 *
 * Validation happens here, before the host or database starts, so a typo in an
 * origin variable fails with the variable name instead of producing unreachable
 * page URLs much later.
 */
export function parseMiniAppOriginOptions(
  env: Readonly<Record<string, string | undefined>>,
): MiniAppOriginOptions {
  const rawIsolation = env.WEBUI_MINIAPP_ORIGIN_ISOLATION?.trim();
  if (
    rawIsolation !== undefined &&
    rawIsolation !== "" &&
    rawIsolation !== "auto" &&
    rawIsolation !== "per-app" &&
    rawIsolation !== "shared"
  ) {
    throw new Error("WEBUI_MINIAPP_ORIGIN_ISOLATION must be auto, per-app or shared");
  }
  const rawDomain = env.WEBUI_MINIAPP_ORIGIN_DOMAIN?.trim();
  let domain: string | undefined;
  if (rawDomain !== undefined && rawDomain !== "") {
    try {
      domain = normalizeMiniAppOriginDomain(rawDomain);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`WEBUI_MINIAPP_ORIGIN_DOMAIN: ${message}`);
    }
  }
  const rawScheme = env.WEBUI_MINIAPP_ORIGIN_SCHEME?.trim().toLowerCase();
  if (
    rawScheme !== undefined &&
    rawScheme !== "" &&
    rawScheme !== "http" &&
    rawScheme !== "https"
  ) {
    throw new Error("WEBUI_MINIAPP_ORIGIN_SCHEME must be http or https");
  }
  const rawPort = env.WEBUI_MINIAPP_ORIGIN_PORT?.trim();
  let port: number | undefined;
  if (rawPort !== undefined && rawPort !== "") {
    const value = Number(rawPort);
    if (!Number.isInteger(value) || value < 1 || value > 65_535) {
      throw new Error("WEBUI_MINIAPP_ORIGIN_PORT must be an integer between 1 and 65535");
    }
    port = value;
  }
  return {
    ...(rawIsolation === "auto" || rawIsolation === "per-app" || rawIsolation === "shared"
      ? { isolation: rawIsolation }
      : {}),
    ...(domain !== undefined ? { domain } : {}),
    ...(rawScheme === "http" || rawScheme === "https" ? { scheme: rawScheme } : {}),
    ...(port !== undefined ? { port } : {}),
  };
}

/**
 * Decide how Mini Apps are separated for a bind address and options.
 *
 * A loopback bind defaults to per-app `.localhost` hostnames (RFC 6761), so
 * no deployment configuration is needed on a developer's machine. A published
 * bind defaults to per-app hostnames only when a wildcard base domain is
 * configured; without one it fails here with the two explicit choices:
 * configure `WEBUI_MINIAPP_ORIGIN_DOMAIN` (with its deployment prerequisites)
 * or opt into `shared`, which keeps the legacy shared-origin risks.
 */
export function resolveMiniAppOrigin(
  host: string,
  options: MiniAppOriginOptions = {},
): ResolvedMiniAppOrigin {
  const loopback = isLoopbackHost(host);
  const isolation = options.isolation ?? "auto";
  const domain = options.domain === undefined
    ? undefined
    : normalizeMiniAppOriginDomain(options.domain);
  const scheme: MiniAppOriginScheme = options.scheme ?? (domain ? "https" : "http");
  const port = options.port;
  const warnings: string[] = [];
  if (isolation === "shared") {
    if (domain !== undefined) {
      warnings.push(
        "WEBUI_MINIAPP_ORIGIN_DOMAIN is ignored because WEBUI_MINIAPP_ORIGIN_ISOLATION=shared",
      );
    }
    warnings.push(
      "Mini App origin isolation is shared (path layout), which is not a browser security boundary: Mini Apps on the single listener share the same origin, storage, cookies and frames. Configure WEBUI_MINIAPP_ORIGIN_DOMAIN for per-app origins.",
    );
    return {
      mode: "shared",
      scheme,
      ...(port !== undefined ? { port } : {}),
      warnings,
    };
  }
  if (isolation === "auto" && domain === undefined && !loopback) {
    throw new Error(
      `Published Mini App origins require per-app origins: set WEBUI_MINIAPP_ORIGIN_DOMAIN to a wildcard base domain (for example miniapps.example.com) with wildcard DNS, a wildcard TLS certificate and a reverse proxy that preserves Host, or explicitly set WEBUI_MINIAPP_ORIGIN_ISOLATION=shared to accept the shared-origin risk (WEBUI_HOST=${host}).`,
    );
  }
  if (isolation === "per-app" && domain === undefined && !loopback) {
    throw new Error(
      `WEBUI_MINIAPP_ORIGIN_ISOLATION=per-app needs WEBUI_MINIAPP_ORIGIN_DOMAIN for a published bind (WEBUI_HOST=${host}): .localhost only works in a browser on this machine. Set a wildcard base domain such as miniapps.example.com, or choose WEBUI_MINIAPP_ORIGIN_ISOLATION=shared explicitly.`,
    );
  }
  if (domain !== undefined && scheme === "http") {
    warnings.push(
      "Mini App per-app origins use http://; a remote deployment must terminate TLS in front of the listener and use WEBUI_MINIAPP_ORIGIN_SCHEME=https so the credential cookie is Secure and an https page can frame the Mini App.",
    );
  }
  return {
    mode: "per-app",
    ...(domain !== undefined ? { domain } : {}),
    scheme,
    ...(port !== undefined ? { port } : {}),
    warnings,
  };
}

export interface MiniAppProxyRegistry {
  /** The Mini Apps that are registered, in registration order. */
  readonly running: () => readonly MiniAppProxy[];
  /** Registers a Mini App on the shared listener, replacing the one it had. */
  readonly start: (registration: MiniAppProxyRegistration) => Promise<MiniAppProxy>;
  /** Drops one Mini App's registration, if it has one. */
  readonly close: (pluginId: string) => Promise<void>;
  /** Closes the listener and every registration. The service calls this on the way down. */
  readonly closeAll: () => Promise<void>;
  /**
   * Binds the shared listener before the first Mini App asks for it.
   *
   * A failure is not fatal: the port may be free by the time a Mini App opens,
   * so the next registration tries again.
   */
  readonly prepare: () => Promise<void>;
  /** The port the listener answers on, once it is bound. */
  readonly boundPort: () => number | undefined;
  /** The separation mode the listener uses. */
  readonly originIsolation: () => "per-app" | "shared";
}

export function createMiniAppProxyRegistry(
  deps: {
    /**
     * A substitute for the registration step.
     *
     * A test observes the registrations through it. It owns whatever listener
     * it starts, so this registry neither binds nor closes one.
     */
    readonly start?: MiniAppProxyStarter;
    /**
     * The address the listener binds.
     *
     * It follows the WebUI service's own bind address, so a service published
     * beyond loopback publishes its Mini App listener with it.
     */
    readonly host?: string;
    /** The port every Mini App is published on. */
    readonly port?: number;
    /**
     * The WebUI's per-start credential, for a listener bound beyond loopback.
     */
    readonly credential?: WebuiCredential;
    /** Explicitly omit the published listener's WebUI token gate. */
    readonly fullAccess?: boolean;
    /**
     * How Mini Apps are separated on the listener.
     *
     * `auto` chooses per-app hostname origins on a loopback bind (each app gets
     * its own browser origin on the one port) and, for a published bind,
     * requires either `originDomain` (per-app origins on the configured domain)
     * or an explicit `shared` choice. It never silently falls back to shared.
     */
    readonly originIsolation?: MiniAppOriginIsolation;
    /** Base domain for per-app origins, e.g. `miniapps.example.com`. */
    readonly originDomain?: string;
    /** Browser-facing scheme for per-app origins. */
    readonly originScheme?: MiniAppOriginScheme;
    /** Browser-facing port for per-app origins when it is not the scheme default. */
    readonly originPort?: number;
  } = {},
): MiniAppProxyRegistry {
  const proxies = new Map<string, MiniAppProxy>();
  let listener: Promise<MiniAppProxyHost> | undefined;
  let port: number | undefined;
  const resolvedOrigin = resolveMiniAppOrigin(deps.host ?? "127.0.0.1", {
    ...(deps.originIsolation !== undefined ? { isolation: deps.originIsolation } : {}),
    ...(deps.originDomain !== undefined ? { domain: deps.originDomain } : {}),
    ...(deps.originScheme !== undefined ? { scheme: deps.originScheme } : {}),
    ...(deps.originPort !== undefined ? { port: deps.originPort } : {}),
  });
  const perAppOrigin = resolvedOrigin.mode === "per-app";

  const ensureListener = async (): Promise<MiniAppProxyHost> => {
    if (!listener) {
      listener = startMiniAppProxyHost({
        ...(deps.host !== undefined ? { host: deps.host } : {}),
        ...(deps.port !== undefined ? { port: deps.port } : {}),
        ...(deps.credential !== undefined ? { credential: deps.credential } : {}),
        ...(deps.fullAccess !== undefined ? { fullAccess: deps.fullAccess } : {}),
        originMode: perAppOrigin ? "host" : "path",
        ...(perAppOrigin
          ? {
              ...(resolvedOrigin.domain !== undefined
                ? { originDomain: resolvedOrigin.domain }
                : {}),
              originScheme: resolvedOrigin.scheme,
              ...(resolvedOrigin.port !== undefined
                ? { originPort: resolvedOrigin.port }
                : {}),
            }
          : {}),
      }).catch((error: unknown) => {
        // A listener that could not bind is tried again on the next Mini App:
        // the port may have been freed since.
        listener = undefined;
        throw error;
      });
    }
    const bound = await listener;
    port = bound.port;
    return bound;
  };

  return {
    running: () => [...proxies.values()],
    async start(registration) {
      const pluginId = registration.target.pluginId;
      const existing = proxies.get(pluginId);
      if (existing) {
        proxies.delete(pluginId);
        await existing.close();
      }
      const proxy = deps.start
        ? await deps.start(registration)
        : await (await ensureListener()).register(registration);
      proxies.set(pluginId, proxy);
      return proxy;
    },
    async close(pluginId) {
      const proxy = proxies.get(pluginId);
      if (!proxy) return;
      proxies.delete(pluginId);
      await proxy.close();
    },
    async closeAll() {
      const registrations = [...proxies.values()];
      proxies.clear();
      // Every registration is closed and every failure is kept. Stopping at
      // the first failure would leave the other Mini Apps bound; swallowing it
      // — which this used to do — reported a clean shutdown while a listener
      // still held the published port, so the next start could not bind it and
      // nothing said why.
      const failures: unknown[] = [];
      for (const proxy of registrations) {
        try {
          await proxy.close();
        } catch (error) {
          failures.push(error);
        }
      }
      const bound = listener;
      listener = undefined;
      port = undefined;
      if (bound) {
        // A listener that never bound has nothing to close and its bind failure
        // was already reported by whoever awaited it.
        const host = await bound.catch(() => undefined);
        if (host) {
          try {
            await host.close();
          } catch (error) {
            failures.push(error);
          }
        }
      }
      if (failures.length === 1) throw failures[0];
      if (failures.length > 1)
        throw new AggregateError(failures, "Mini App proxy shutdown failed");
    },
    async prepare() {
      if (deps.start) return;
      try {
        await ensureListener();
      } catch (error) {
        console.warn("[webui] the Mini App proxy could not bind its port", {
          port: deps.port ?? DEFAULT_MINIAPP_PROXY_PORT,
          message: String(error),
        });
      }
    },
    boundPort: () => port,
    originIsolation: () => (perAppOrigin ? "per-app" : "shared"),
  };
}
