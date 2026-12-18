// The account menu's shell and its two panels.
//
// The three conditions all constrain where state lives, and none of them is visible from the rendered
// markup alone, which is why this file reads the three modules. The card and the popover need a DOM to
// exercise, so the interactions are asserted as named expressions instead: moving a flag into a panel,
// loading a panel on mount, or letting a panel dismiss itself turns a case red.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const DIR = new URL("../../src/client/features/account/ui/", import.meta.url);
const read = (name: string): string => readFileSync(fileURLToPath(new URL(name, DIR)), "utf8");

const shell = read("UserMenu.tsx");
const signin = read("UserMenuSignin.tsx");
const usage = read("UserMenuUsage.tsx");

describe("the menu keeps the two open flags and the mutual exclusion (LC-7)", () => {
  it("declares both flags itself", () => {
    for (const flag of ["const [usageOpen, setUsageOpen] = useState(false);", "const [signinOpen, setSigninOpen] = useState(false);"]) {
      expect(shell).toContain(flag);
    }
  });

  it("opens one panel only by closing the other", () => {
    expect(shell).toContain("const loadUsage = (forceRefresh = false) => {\n    setUsageOpen(true);\n    setSigninOpen(false);");
    // The sign-in panel opens by closing the usage panel. The guard in front
    // of it only skips a second read, so the assertion reads past it.
    expect(shell).toMatch(/const loadSignin = \(\) => \{[\s\S]*?setSigninOpen\(true\);\n\s*setUsageOpen\(false\);/u);
  });

  it("keeps both flags out of the panels", () => {
    for (const source of [signin, usage]) {
      expect(source).not.toContain("setUsageOpen");
      expect(source).not.toContain("setSigninOpen");
      expect(source).not.toContain("closePanels");
    }
  });
});

describe("dismissal stays with the menu (LC-8)", () => {
  it("closes both panels from the one dismissal helper", () => {
    expect(shell).toContain("const closePanels = () => {\n    if (panelCloseTimer.current !== undefined) {\n      clearTimeout(panelCloseTimer.current);");
    expect(shell).toContain("    setUsageOpen(false);\n    setSigninOpen(false);\n  };");
    // The rail's own trigger closes them too, and the two cross-panel jumps do: check-in -> usage is
    // the one that used to be easy to lose, since it starts inside the panel that is going away.
    expect(shell).toMatch(/setSigninOpen\(false\);\n\s*loadUsage\(\);/u);
  });

  it("routes the outside pointer and Escape through the shared rule", () => {
    // The menu is a `WebuiDropdown` now: the shared skeleton owns the outside
    // press and the Escape, so the menu itself no longer attaches a listener
    // or asks the policy table. The rule it used to follow is the one the
    // skeleton implements — a press outside closes, Escape closes.
    expect(shell).toContain("WebuiDropdown");
    expect(shell).not.toMatch(/evaluateOutsideClose\(\{/u);
    expect(shell).not.toMatch(/listenForPointerDown|listenForKeyDown/u);
    expect(shell).not.toContain('surface: "userMenuSignin"');
  });
});

describe("the panels load on demand, never on mount (LC-9)", () => {
  it("opens each panel from a hover, focus or click on the menu", () => {
    // Each panel opens on a hover or a focus, and the menu owns the
    // dismissal timer for both.
    expect(shell).toMatch(/onMouseEnter=\{\(\) => \{\s*cancelPanelClose\(\);\s*loadSignin\(\);\s*\}/u);
    expect(shell).toMatch(/onFocus=\{\(\) => \{\s*cancelPanelClose\(\);\s*loadSignin\(\);\s*\}/u);
    expect(shell).toMatch(/onMouseEnter=\{\(\) => \{\s*cancelPanelClose\(\);\s*loadUsage\(\);\s*\}/u);
    expect(shell).toMatch(/onFocus=\{\(\) => \{\s*cancelPanelClose\(\);\s*loadUsage\(\);\s*\}/u);
    expect(shell).toContain("onMouseLeave={schedulePanelClose}");
  });

  it("gives neither panel a mount-time load", () => {
    // The panels hold no effect and no hooks beyond local presentation state: the menu's handlers are
    // the only thing that asks the owner for an answer.
    for (const source of [signin, usage]) {
      expect(source).not.toContain("useEffect(");
      expect(source).not.toContain("loadUsage(");
      expect(source).not.toContain("loadSigninPanel(");
      expect(source).not.toContain("useWebuiAccountWorkflows");
    }
  });
});

describe("the account answers come from the one owner", () => {
  it("has the menu read the snapshot and call published commands, and hold no transport", () => {
    expect(shell).toContain("useWebuiAccountWorkflowsState()");
    for (const source of [shell, signin, usage]) {
      // No member is read off a composed transport — the word appears in the shell's own comment
      // explaining that, which is why the assertion is about the read and not the token.
      // `webui-shell-seam.test.ts` holds the whole shell to that, comment lines included.
      expect(source).not.toMatch(/transport\./u);
      expect(source).not.toContain("invoke(");
    }
  });
});

describe("the two cross-surface jumps stay in the menu", () => {
  it("sends the check-in panel's 查看用量 on to the quota popover", () => {
    // The one that starts inside the panel that is going away, so it has to close check-in first.
    expect(shell).toMatch(/setSigninOpen\(false\);\n\s*loadUsage\(\);/u);
  });

  it("sends the quota popover's login action on to the login dialog", () => {
    // As a sign-in, and never through the switch: this entry offers the
    // account its login, and a switch would sign the current account out.
    expect(shell).toMatch(/onLogin=\{\(\) => \{\s*setOpen\(false\);\s*setLoginOpen\(true\);\s*\}\}/u);
  });
});

describe("the menu carries the directory's quick account switcher", () => {
  it("switches through the directory owner, not by signing the current account out", () => {
    // The menu lists the accounts the snapshot holds and asks the account
    // owner to switch with the revision it already read; it never signs the
    // current account out to switch.
    expect(shell).toContain('data-testid="user-menu-account-switch"');
    expect(shell).toContain("switchToAccount(entry.accountRef)");
    expect(shell).not.toContain("signOutAccount");
    expect(shell).not.toContain("切换账号会先退出");
  });

  it("keeps the account-and-login row on the page's sign-in mode", () => {
    expect(shell).toMatch(/<AccountLoginPage\s+open=\{loginOpen\}\s+mode="sign-in"/u);
  });
});

describe("a quota failure is said once, through the toast", () => {
  it("raises the failure through the toast, with a retry that waits for the answer", () => {
    // The failure is an event, not a state: it is said once, through the shared
    // toast (ADR 0030), and the fly-out's own layout keeps no trace of it.
    expect(usage).toContain("useWebuiToastError(");
    expect(usage).toContain('label: "重试"');
    expect(usage).toContain("onClick: onRetry");
    // The fly-out no longer draws the failure itself, and it has no error
    // branch of its own left to draw.
    expect(usage).not.toContain('data-testid="usage-popover-error"');
    expect(usage).not.toContain('state.status === "error" ? (');
    // What it can still show, it still shows.
    expect(usage).toContain('data-testid="usage-popover-content"');
  });
});
