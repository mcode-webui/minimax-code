import { describe, expect, it } from "vitest";

import type { PtcConfigView } from "@mavis/config";

import { createPtcWebuiSessionPolicy } from "./ptc-webui-default-policy.js";
import type { PtcWebuiDecision, PtcWebuiResolver } from "./ptc-webui-default-resolver.js";

/** A resolver stub: the policy's job is the mapping and the lookup, not a fetch. */
function resolver(decision: PtcWebuiDecision): PtcWebuiResolver & { primed: number } {
  const state = {
    primed: 0,
    resolveCached: () => decision,
    resolve: async () => decision,
    prime: async () => {
      state.primed += 1;
      return decision;
    },
    invalidate: () => undefined,
    describe: async () => decision,
  };
  return state;
}

const config: PtcConfigView = { ptcSurfaceDefault: false };

describe("PTC WebUI session policy", () => {
  it("maps an explicit user decision onto the shared source", () => {
    const policy = createPtcWebuiSessionPolicy({
      resolver: resolver({ mode: "ptc", source: "user", remote: "not-requested" }),
      readConfig: () => config,
    });
    expect(policy.current()).toEqual({ mode: "ptc", source: "user" });
  });

  it("maps a remote decision to build (the default it replaced) and keeps the mode", () => {
    const policy = createPtcWebuiSessionPolicy({
      resolver: resolver({ mode: "native", source: "remote-webui", remote: "applied" }),
      readConfig: () => config,
    });
    expect(policy.current()).toEqual({ mode: "native", source: "build" });
  });

  it("warms the resolver once for the first Session", async () => {
    const fake = resolver({ mode: "ptc", source: "remote-webui", remote: "stored" });
    const policy = createPtcWebuiSessionPolicy({ resolver: fake, readConfig: () => config });
    await policy.prime();
    expect(fake.primed).toBe(1);
  });
});
