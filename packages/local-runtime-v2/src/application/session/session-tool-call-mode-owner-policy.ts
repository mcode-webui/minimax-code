import type { SessionToolCallModePolicy } from '../../service/session-system/index.js';

/**
 * Which runtime owners decide a Session's tool call mode from config.
 *
 * Desktop decides it for every Session it creates. This repository's other
 * owners (the TUI and `mcode exec`) had been creating native Sessions because
 * no policy was wired, and the TUI/exec launch paths already pass their own
 * `ptcSurfaceDefault`/`beta.ptc` facts into the config they hand this runtime.
 * Wiring the policy for them here would change their default mode as a side
 * effect of a WebUI port, so this composition keeps them exactly as they were
 * and enables the decision for the WebUI owner only. Expanding it is a separate
 * change with its own TUI/exec regression run.
 */
export function ownsConfigToolCallMode(
  runtimeOwnerKind: string | undefined,
): boolean {
  return runtimeOwnerKind === 'webui';
}

/** The policy for this owner, or `undefined` to keep the pre-existing default. */
export function toolCallModePolicyForOwner<T extends SessionToolCallModePolicy>(
  runtimeOwnerKind: string | undefined,
  build: () => T,
): T | undefined {
  return ownsConfigToolCallMode(runtimeOwnerKind) ? build() : undefined;
}
