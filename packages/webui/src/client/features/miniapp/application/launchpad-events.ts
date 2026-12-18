// The Launchpad's revision signal.
//
// The runtime publishes `miniapp.launchpad.updated`; the event coordinator routes
// it here. The apps page creation-record section subscribes to this signal and refreshes, while
// the apps page poll stays the fallback for a dropped channel or a host that predates the
// event. The signal is a counter rather than a record list so the page still
// reads the authoritative rows from the runtime.

let revision = 0;
const listeners = new Set<() => void>();

export function bumpLaunchpadRevision(): void {
  revision += 1;
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // One subscriber throwing is its own problem; the others still refresh.
    }
  }
}

export function subscribeLaunchpadRevision(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getLaunchpadRevision(): number {
  return revision;
}
