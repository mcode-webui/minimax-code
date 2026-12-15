/** A turn that depends on running Mini App backends, held until it settles. */
export interface MiniAppMemoryHoldInput {
  readonly turnId: string;
  readonly pluginIds: readonly string[];
}

/**
 * The turn-facing half of Mini App memory protection.
 *
 * Turn delivery and turn lifecycle are composed before the Mini App application
 * that owns the coordinator, so they call this late-bound bridge instead of
 * reaching into the application. Before the application binds it (or on a host
 * without Mini Apps), calls are no-ops.
 */
export interface MiniAppMemoryHooks {
  holdForTurn(input: MiniAppMemoryHoldInput): void;
  releaseTurn(turnId: string): void;
}

export interface MiniAppMemoryHooksBinding extends MiniAppMemoryHooks {
  bind(hooks: MiniAppMemoryHooks): void;
}

export function createMiniAppMemoryHooks(): MiniAppMemoryHooksBinding {
  let bound: MiniAppMemoryHooks | undefined;
  return {
    bind(hooks) {
      bound = hooks;
    },
    holdForTurn(input) {
      bound?.holdForTurn({
        turnId: input.turnId,
        pluginIds: expandPluginIds(input.pluginIds),
      });
    },
    releaseTurn(turnId) {
      bound?.releaseTurn(turnId);
    },
  };
}

/**
 * A composer mention names `<name>@<source>`, while the runtime keys a running
 * Mini App by `<name>`. Holding both keeps a mention protected without asking
 * the turn layer to know the runtime's identity shape.
 */
function expandPluginIds(pluginIds: readonly string[]): readonly string[] {
  const expanded = new Set<string>();
  for (const pluginId of pluginIds) {
    expanded.add(pluginId);
    const separator = pluginId.lastIndexOf('@');
    if (separator <= 0) continue;
    const source = pluginId.slice(separator + 1);
    if (source === 'official' || source === 'local' || source === 'builtin') {
      expanded.add(pluginId.slice(0, separator));
    }
  }
  return [...expanded];
}
