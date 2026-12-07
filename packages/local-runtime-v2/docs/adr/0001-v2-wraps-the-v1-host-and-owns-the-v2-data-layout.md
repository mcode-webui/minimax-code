# V2 wraps the V1 host and owns the V2 data layout

Recorded 2026-12-04. The decision predates this record; the date says which account is older,
not when the decision was made.

`packages/local-runtime-v2` does not reimplement the harness. `createLocalRuntimeHostV2` calls
`createLocalRuntimeHost` from `@mavis/local-runtime` (imported as `createLocalRuntimeHostV1`), builds
its own service set around it, and adapts what V1 still owns through `src/compat/v1/` — its agent host,
cron, runtime and session surfaces. Before anything reads the data directory, V2 runs
`ensureCurrentLocalRuntimeDataMigratedToV2OrThrow`, which is V1's migration code, called from V2's start
sequence. The package also exports `createLocalRuntimeHostV2` under the name `createLocalRuntimeHost`,
so a consumer that asks for the current host gets V2.

The alternative was to port the host wholesale and delete V1 in one step. That was rejected because
every client would have to move in the same release, and during the switch there would be no owner for
the data layout: the migration would have to run before the new host reads and after the old host
stops writing, which is exactly the window a single-step port removes. Leaving everything in V1 was
rejected for the reason V2 exists: the V2 layout and the V2 service set need a place to live that V1's
published surface does not have to grow into.

## Consequences

V2 must compose a V1 facility rather than copy it; a copy is how the two layers drift apart. The
dependency runs one way and there is no reverse import, which is what keeps the wrapper a wrapper. The
migration is V1's code executed by V2, so a layout change is still made in one place. And the aliased
export means an addition to V2's start sequence is a change every client sees, which is why the order
in `src/runtime.ts` is the file to read before touching it.

## See also

- [`../architecture/design.md`](../architecture/design.md) — § Process lifecycle.
- [`../architecture/boundaries.md`](../architecture/boundaries.md) — the V1 edge.
