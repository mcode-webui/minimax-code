// The desktop version WebUI declares to the cloud marketplace.
//
// The cloud filters the marketplace catalogue by the `desktop_version` a client declares, so this
// value decides which entries exist for WebUI at all. It is a copy of the desktop client's release
// version, not this product's own version: `appVersion` still feeds the client-version surface, the
// check-in declaration and the Mini App engines gate, and conflating the two would either hide
// catalogue entries or let the settings page report a version this product is not.
//
// The literal is deliberate. `cloud-transport.test.ts` proves the value reaches the five
// marketplace requests and that the other cloud calls keep the host version; this case pins the
// value itself, so a drift back to an older desktop release fails here rather than silently
// hiding the entries that release added.

import { describe, expect, it } from "vitest";

import { MARKETPLACE_VISIBILITY_DESKTOP_VERSION } from "@mavis/shared/marketplace-visibility";

describe("the marketplace visibility declaration", () => {
  it("mirrors the desktop release the cloud filters by", () => {
    expect(MARKETPLACE_VISIBILITY_DESKTOP_VERSION).toBe("3.1.24");
  });

  it("is a bare release version the cloud can parse", () => {
    expect(MARKETPLACE_VISIBILITY_DESKTOP_VERSION).toMatch(/^\d+\.\d+\.\d+$/u);
  });
});
