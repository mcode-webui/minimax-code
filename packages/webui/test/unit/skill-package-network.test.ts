// The production transport against a real public host, when one is named.
//
// Every other case in `skill-package-content.test.ts` injects a transport, so none
// of them touches a socket: the pinned `https.request`, its TLS handshake, SNI and
// Host header are only exercised by a real connection. This file is that
// connection, off by default because the unit suite must not need the network.
//
// It uses a public, credential-free URL and a read-only GET. Two answers are
// meaningful, and the test records which one it got:
//
//   * `PACKAGE_UNREADABLE` — the socket reached the host and the bytes are not a
//     zip with one SKILL.md: the transport worked;
//   * `PRIVATE_ADDRESS` — the host resolved into a non-public range. That is what
//     this machine does today: every public name resolves into 198.18.0.0/15, a
//     benchmarking range a proxy is intercepting, so the guard refuses it before a
//     socket opens. The case then proves the guard, not the handshake.
//
// A timeout or any other failure is a real failure of the path under test.
//
//   WEBUI_SKILL_PACKAGE_NETWORK_URL=https://raw.githubusercontent.com/<path> \
//     pnpm exec vitest run --config vitest.oss.config.mjs \
//     packages/webui/test/unit/skill-package-network.test.ts
//
// The URL must be https, public, and require no account.

import { describe, expect, it } from "vitest";

import { clearSkillPackageContentCache, readSkillPackageContent } from "../../src/server/skill-package.js";

const sourceUrl = process.env.WEBUI_SKILL_PACKAGE_NETWORK_URL;

describe.skipIf(!sourceUrl)("the production transport over a real connection", () => {
  it("answers a real public URL with the package refusal or the address guard", async () => {
    clearSkillPackageContentCache();
    const code = await readSkillPackageContent(
      { sourceUrl: sourceUrl! },
      { timeoutMs: 20_000 },
    ).then(
      () => "content",
      (error: { code?: string }) => error.code ?? "no-code",
    );
    // Recorded so a run says which half of the path it actually exercised.
    // eslint-disable-next-line no-console
    console.log(`real transport outcome: ${code} (${sourceUrl})`);
    expect(["PACKAGE_UNREADABLE", "PRIVATE_ADDRESS"]).toContain(code);
  });
});
