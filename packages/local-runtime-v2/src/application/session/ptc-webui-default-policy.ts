/**
 * The Session policy for the WebUI-owned PTC default.
 *
 * `SessionToolCallModePolicy.current()` is synchronous (a Session is created in a
 * transaction), so this policy answers from the resolver's cached state and the
 * resolver's `prime()` warms the snapshot at startup. The decision itself is the
 * resolver's — this file only maps it onto the policy shape the Session system
 * already consumes.
 *
 * `SessionToolCallModeDecision.source` is the shared `PtcSource` vocabulary
 * (`user` | `build`), which predates the WebUI-only remote default. A remote
 * answer therefore reports `build` there — the build default is exactly what it
 * replaced — and the remote fact is logged on its own line, without identity.
 */

import type { SessionToolCallModePolicy } from '../../service/session-system/index.js';
import type {
  PtcWebuiDecision,
  PtcWebuiRemoteAnswer,
  PtcWebuiResolver,
} from './ptc-webui-default-resolver.js';

/**
 * The signed-in account, as the owning surface reports it: `epoch` is bumped on
 * sign-in, sign-out and account switch, so an in-flight answer for the previous
 * account is dropped rather than applied to the next one.
 */
export interface PtcWebuiAccount {
  readonly uid: string;
  readonly epoch: number;
}

/**
 * What the owning surface (the WebUI runtime) injects: who is signed in, whether
 * that identity is verified, and the authenticated reader. Absent means the
 * WebUI remote default is off, which is the only safe default until V1 (an
 * identity-bearing read the server accepts) has actually been observed.
 */
export interface PtcWebuiDefaultPort {
  currentAccount(): PtcWebuiAccount | undefined;
  subjectsVerified(): boolean;
  /**
   * V1-b: ask the service which account this token is and answer whether it is
   * the account being decided for. Optional so an embedding can provide only the
   * sync flag; the WebUI host always provides it when the port is enabled.
   */
  verifySubject?(account: PtcWebuiAccount): Promise<boolean>;
  readRemoteDefault(account: PtcWebuiAccount): Promise<PtcWebuiRemoteAnswer | undefined>;
  readonly appVersion: string;
}

export interface PtcWebuiSessionPolicyOptions {
  readonly resolver: PtcWebuiResolver;
  readonly logger?: {
    info(fields: Record<string, unknown>, message: string): void;
    warn(fields: Record<string, unknown>, message: string): void;
  };
  readonly metrics?: SessionToolCallModePolicy['metrics'];
}

export interface PtcWebuiSessionPolicy extends SessionToolCallModePolicy {
  /** Warm the remote snapshot so the first Session already sees the decision. */
  prime(): Promise<PtcWebuiDecision>;
}

export function createPtcWebuiSessionPolicy(
  options: PtcWebuiSessionPolicyOptions,
): PtcWebuiSessionPolicy {
  const { resolver, logger, metrics } = options;
  return {
    current: () => {
      const decision = resolver.resolveCached();
      // One line per decision; the resolver's own fields carry no identity.
      try {
        logger?.info(
          {
            mode: decision.mode,
            source: decision.source,
            remote: decision.remote,
          },
          'ptc webui session mode decided',
        );
      } catch {
        // Diagnostics must not fail Session creation.
      }
      // `PtcSource` is the shared `user` | `build` vocabulary the Session
      // telemetry already parses; a remote answer reports `build` because the
      // build default is exactly what it replaced. The true source is on the
      // dedicated log line above, where it does not have to fit that enum.
      return {
        mode: decision.mode,
        source: decision.source === 'user' ? 'user' : 'build',
      };
    },
    ...(logger ? { logger } : {}),
    ...(metrics ? { metrics } : {}),
    prime: () => resolver.prime(),
  };
}
