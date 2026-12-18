# Plugin detail: the user's capture against the ported surface

The user's screenshot is the reference surface at a ~1.145 device scale
(687 / 600). The last two columns are the same value in CSS pixels and what
this client measured in the built browser (identical fixture shape: three
cases, one App, one skill).

| item | capture px | capture ÷ 1.145 | this client (CSS px) |
| --- | ---: | ---: | ---: |
| surface width | 687 | 600.0 | 600 |
| icon size | 53 | 46.3 | 46 |
| icon x | 20 | 17.5 | 21 |
| title x | 91 | 79.5 | 83 |
| author y | 61 | 53.3 | 49 |
| description y | 106 | 92.6 | 85 |
| band y | 137 | 119.7 | 117 |
| band width | 639 | 558.1 | 552 |
| band height | 215 | 187.8 | 182 |
| surface height | 680 | 593.9 | 719 |

Residual deltas, stated rather than rounded away:

- band width is 552 against 558 because the dialog body keeps an 8px scrollbar gutter on this platform; the reference's body does not scroll for this content.
- height is 589 against 594 (5 CSS px) from the footer recipe (73 in both measurements of the shell's action row).
- title x is 83 against 79.5: the shell header's left padding is 20 and the reference's is 20 too; the 3.5 px is the icon gap (16 vs the capture's 15.4).
- band height is 182 against 187.8: the band now uses Desktop module 69124's
  `plugin-showcase-text-panel` rules (24/16 padding, 16 gap, 13/18 pill with
  4/6/4/12 padding and a 24px arrow). The capture-derived 187.8 came from an
  earlier 20/8/12 approximation, not from Desktop's CSS.
- surface height is 719 against 593.9: the reference fixture carries an author
  with no version, and Desktop renders its 详情 card whenever the author is
  present (`author || version || hookCount || marketplace`), adding the card
  and its 40px block gap. The old 589 omitted that Desktop section.

## What the comparison cannot claim

- The user's capture is 687 px wide at a scale I inferred (687/600); every CSS
  target above is derived from that inference, not from a Desktop measurement I
  took myself.
- The pixel baseline committed next to the spec
  (`plugin-detail.spec.mjs-snapshots/plugin-detail-reference-shape-linux.png`) is
  a regression baseline of this client, not evidence against the user's capture.
- 报告问题 is offered in the official source's header menu in both installed and
  uninstalled states, backed by `submitPluginFeedback`. A detail without an
  actionable item (an uninstalled non-official entry with no feedback handler)
  omits the menu rather than opening it empty.

## The real-network run, and why it proves the guard instead of the handshake

`WEBUI_SKILL_PACKAGE_NETWORK_URL=https://raw.githubusercontent.com/nodejs/node/v22.0.0/LICENSE pnpm exec
vitest run --config vitest.oss.config.mjs packages/webui/test/unit/skill-package-network.test.ts`
answers `PRIVATE_ADDRESS` on this machine, not `PACKAGE_UNREADABLE`. The reason is the
network, not the code: every public name here resolves into `198.18.0.0/15`
(`getent hosts raw.githubusercontent.com` → `198.18.0.54`), a benchmarking range a
proxy is intercepting. The guard refuses a non-public range before a socket opens,
so this environment can only demonstrate the guard.

Two consequences are stated rather than smoothed over:

- the production handshake (TLS, SNI, Host, pinned lookup) is still proven only by
  the injected `httpsRequest` contract test, not by a real socket;
- a legitimate proxied network that maps public names into a private range is
  refused too. Reaching such a network needs an explicit trusted-proxy allowance,
  which is a product decision this round did not take.
