// The PTC card: its four displayed states and its first frame.
//
// The interactive half (load → toggle → save) runs in an effect, and this
// package has no DOM framework (`environment: "node"`, no jsdom), so a static
// render cannot resolve the async read. Two things are still asserted here:
//
//   1. `ptcSwitchStateLabel` names what decided the mode. An explicit choice and
//      a default must not read the same: a value that merely follows the default
//      is not a decision the person made, and a remote default is a third fact
//      again.
//   2. The card declines the surface when the transport is absent, and otherwise
//      renders the switch — disabled and unchecked until the read answers, which
//      is the frame the user sees before any load resolves.

import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import {
  PtcSection,
  ptcSwitchStateLabel,
} from "../../src/client/features/settings/ui/PtcSection.js";
import type { WebuiPtcSwitchView } from "../../src/shared/contracts/ptc.js";

const view = (overrides: Partial<WebuiPtcSwitchView> = {}): WebuiPtcSwitchView => ({
  mode: "ptc",
  source: "build",
  ...overrides,
});

describe("ptcSwitchStateLabel", () => {
  it("names an explicit choice as the user's", () => {
    // `beta.ptc` written by the user is a decision, and the label says so rather
    // than describing what the next Session takes.
    expect(ptcSwitchStateLabel(view({ mode: "ptc", source: "user", explicit: true }))).toBe(
      "已显式开启",
    );
    expect(ptcSwitchStateLabel(view({ mode: "native", source: "user", explicit: false }))).toBe(
      "已显式关闭",
    );
  });

  it("names the build default as following it", () => {
    expect(ptcSwitchStateLabel(view({ mode: "ptc", source: "build" }))).toBe(
      "跟随默认（当前开启）",
    );
    expect(ptcSwitchStateLabel(view({ mode: "native", source: "build" }))).toBe(
      "跟随默认（当前关闭）",
    );
  });

  it("names a remote-webui decision as the remote default", () => {
    // The remote default is not the user's choice either, and dressing it up as
    // one is the failure this label exists to prevent.
    expect(ptcSwitchStateLabel(view({ mode: "ptc", source: "remote-webui", remote: "on" }))).toBe(
      "由远端默认决定（当前开启）",
    );
    expect(
      ptcSwitchStateLabel(view({ mode: "native", source: "remote-webui", remote: "off" })),
    ).toBe("由远端默认决定（当前关闭）");
  });

  it("says nothing before a read answers", () => {
    expect(ptcSwitchStateLabel(undefined)).toBeUndefined();
  });
});

describe("PtcSection markup", () => {
  it("declares the surface unavailable when the transport is absent", () => {
    const markup = renderToStaticMarkup(<PtcSection />);

    expect(markup).toContain('data-testid="ptc-settings-unavailable"');
    expect(markup).toContain("当前运行时不支持 PTC 开关。");
    // The card still renders so the panel does not silently lose a row, but the
    // switch is present only as a disabled control.
    expect(markup).toContain('data-testid="ptc-section"');
    expect(markup).toMatch(
      /<button(?=[^>]*data-testid="ptc-switch")(?=[^>]*disabled="")[^>]*>/u,
    );
  });

  it("renders the card and an unchecked switch before the async read resolves", () => {
    // `renderToStaticMarkup` runs no effects, so this is the pre-read frame: the
    // switch starts unchecked and disabled until the load lands. That is the
    // expected first paint, not a missing default.
    const markup = renderToStaticMarkup(
      <PtcSection
        getPtcSwitch={() => Promise.resolve(view({ mode: "ptc", source: "user", explicit: true }))}
        setPtcSwitch={() => Promise.resolve(view({ source: "user", explicit: true }))}
      />,
    );

    expect(markup).toContain('data-testid="ptc-section"');
    expect(markup).toContain('data-testid="ptc-switch"');
    expect(markup).toContain('data-testid="ptc-hint"');
    expect(markup).not.toContain('data-testid="ptc-settings-unavailable"');
    // Unknown is rendered as off, and unreachable, rather than as a guessed
    // default the user could flip blind.
    expect(markup).toMatch(
      /<button(?=[^>]*aria-checked="false")(?=[^>]*data-testid="ptc-switch")(?=[^>]*disabled="")[^>]*>/u,
    );
  });
});
