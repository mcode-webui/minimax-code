// The rail's account menu and the shell around its two panels.
//
// This file is what is left after the check-in panel and the quota popover moved out: the menu button,
// the popover's four items, the account/usage/check-in snapshot reads, and the effect that loads
// the account when the menu opens.
//
// **The open/closed flags and the mutual exclusion stay here**: `loadUsage` opens
// usage and closes check-in (and `loadSignin` the reverse), every close — the outside pointer,
// Escape, or the trigger — takes both panels down together,
// and each fly-out closes after its complete hover region is left. The panels load on hover,
// focus or click — never on mount — and this file keeps those handlers. Each panel owns only its own
// presentation.
//
// The menu's own surface is the shared dropdown skeleton: it owns the popup's placement, its
// motion and its dismissal, so the outside-pointer and Escape listeners this file used to carry
// are gone. What is left here is the open state and the two panels.

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { createPortal } from "react-dom";
import {
  IconCalendarEvent,
  IconChevronRight,
  IconPower,
  IconSettings,
  IconUserCircle,
} from "@tabler/icons-react";
import { WebuiIconBell, WebuiIconCommandUsage } from "../../../shell/icons.js";
import { SigninClaimResult } from "@mavis/shared/daily-signin";
import { SettingsModal } from "../../settings/ui/SettingsModal.public.js";
import { AccountLoginPage } from "./AccountLoginPage.js";
import type { MemoryHandoff } from "../../settings/contracts/memory-handoff.js";
import type { WebuiVersionInfo } from "../../../../shared/contracts/version.js";
import { WebuiDropdown } from "../../../ui/Dropdown.js";
import { WebuiMenuItem, WebuiMenuSeparator } from "../../../ui/menu-item.js";
import { WebuiButton, WebuiIconButton } from "../../../ui/button.js";
import { useWebuiToastError } from "../../../ui/toast.js";
import { WebuiDialog } from "../../../ui/dialog.js";
import { useWebuiShutdown } from "../../../bindings/use-webui-shutdown.js";
import { FeedbackSkeleton } from "../../../ui/feedback.js";
import { WebuiMotionSlot, WebuiPage } from "../../../ui/page.js";
import { useWebuiBrowserCapabilities } from "../../../bindings/browser-capabilities.js";
import {
  useWebuiAccountWorkflows,
  useWebuiAccountWorkflowsState,
} from "../bindings/use-account-workflows.public.js";
import {
  SIGNIN,
  SigninCard,
  formatSigninError,
  type SigninState,
} from "./UserMenuSignin.js";
import { UsagePanel, type UsageState } from "./UserMenuUsage.js";
import { formatRailPlanLabel } from "../projection/usage.public.js";
import { activeAccountView } from "../contracts/account-directory.js";

type AccountStatus = Record<string, unknown>;

interface UserMenuProps {
  readonly collapsed: boolean;
  readonly dataDir?: string;
  readonly version?: WebuiVersionInfo;
  readonly sessionId?: string;
  /** Forwarded to the settings modal so the code-review page knows which
   *  workspace to read a change set from. */
  readonly workspaceDir?: string;
  /** Forwarded to the settings modal. The review page turns a diff line into
   *  a real editor jump through it. */
  readonly onOpenFileLine?: (path: string, line: number) => void;
  /** Forwarded to the settings modal, which owns 记忆摘要's 「在会话中创建」.
   *  The menu neither interprets nor stores it. */
  readonly onCreateMemorySession?: (input: MemoryHandoff) => void;
  /** Lets the shell mirror the modal's open state in Host navigation. */
  readonly onSettingsOpenChange?: (open: boolean) => void;
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function accountString(
  account: AccountStatus | undefined,
  key: string,
): string | undefined {
  const candidates = [
    account?.[key],
    objectValue(account?.account)?.[key],
    objectValue(account?.user)?.[key],
    objectValue(account?.profile)?.[key],
  ];
  return candidates.find(
    (value): value is string => typeof value === "string" && value.length > 0,
  );
}

function SigninGlyph(): ReactElement {
  return <IconCalendarEvent aria-hidden="true" size={18} stroke={1.7} />;
}

function AccountGlyph(): ReactElement {
  return <IconUserCircle aria-hidden="true" size={18} stroke={1.7} />;
}

function UserMenuAvatar({
  avatarUrl,
  displayName,
  compact = false,
}: {
  readonly avatarUrl?: string;
  readonly displayName: string;
  readonly compact?: boolean;
}): ReactElement {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [avatarUrl]);
  const initial = Array.from(displayName.trim())[0]?.toUpperCase() || "M";
  return (
    <span
      className={`webui-user-menu-avatar ${compact ? "webui-user-menu-avatar-compact" : ""}`}
      aria-hidden="true"
    >
      {avatarUrl && !failed ? (
        <img
          src={avatarUrl}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        <span>{initial}</span>
      )}
    </span>
  );
}

function Chevron(): ReactElement {
  return (
    <IconChevronRight
      className="webui-user-menu-chevron"
      size={16}
      stroke={1.7}
      aria-hidden="true"
    />
  );
}

/* ------------------------------------------------------------------ *
 * Daily check-in card — the card's DOM, classes and copy, with inline svgs.
 * ------------------------------------------------------------------ */

/** Info circle beside the card title, size 14. */

export function UserMenu({
  collapsed,
  dataDir,
  sessionId,
  version,
  workspaceDir,
  onOpenFileLine,
  onCreateMemorySession,
  onSettingsOpenChange,
}: UserMenuProps): ReactElement {
  const { dom } = useWebuiBrowserCapabilities();
  const shutdown = useWebuiShutdown();
  // The account, usage, check-in and login answers all come from the one
  // application owner. This component submits commands and reads the snapshot;
  // it holds no transport method for them.
  const accountWorkflows = useWebuiAccountWorkflows();
  const accountSnapshot = useWebuiAccountWorkflowsState();
  // The settings modal is the menu's own state, so the menu is also the only
  // thing that can dismiss it. Handing the memory to a conversation moves the
  // user off this surface entirely; leaving the modal parked over the home
  // composer would hide the very composer the hand-off just filled.
  const handleCreateMemorySession = useCallback(
    (input: MemoryHandoff) => {
      setSettingsOpen(false);
      onCreateMemorySession?.(input);
    },
    [onCreateMemorySession],
  );
  const [open, setOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => {
    onSettingsOpenChange?.(settingsOpen);
  }, [onSettingsOpenChange, settingsOpen]);
  useEffect(() => () => onSettingsOpenChange?.(false), [onSettingsOpenChange]);
  const [loginOpen, setLoginOpen] = useState(false);
  const [usageOpen, setUsageOpen] = useState(false);
  const [signinOpen, setSigninOpen] = useState(false);
  // The shutdown request belongs to the menu that offers it: the item opens
  // the confirmation, and the confirmation is what asks the server to stop.
  const [shutdownOpen, setShutdownOpen] = useState(false);
  const [shutdownBusy, setShutdownBusy] = useState(false);
  const [shutdownError, setShutdownError] = useState<string | undefined>(
    undefined,
  );
  const confirmShutdown = useCallback(async () => {
    setShutdownBusy(true);
    setShutdownError(undefined);
    try {
      const outcome = await shutdown();
      if (outcome.kind === "accepted") {
        // The host accepted the request, not necessarily stopped already.
        setShutdownOpen(false);
      } else {
        setShutdownError(outcome.message);
      }
    } finally {
      setShutdownBusy(false);
    }
  }, [shutdown]);
  const panelCloseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const [animatedDay, setAnimatedDay] = useState<number | null>(null);
  // Derived from the one owner's snapshot rather than held locally: the menu
  // and the login dialog read the same answer, and neither writes it.
  const directory = accountSnapshot.directory;
  const directoryAccounts = directory.snapshot?.accounts ?? [];
  const activeDirectoryAccount = activeAccountView(directory.snapshot);
  const directorySwitching =
    directory.switchingRef !== undefined || directory.signingOutRef !== undefined;
  useWebuiToastError(
    open && !loginOpen ? directory.actionError ?? directory.error : undefined,
    { testId: "account-directory-error" },
  );
  const account: AccountStatus | undefined = accountSnapshot.account.value;
  const usage: UsageState =
    accountSnapshot.usage.status === "ready"
      ? { status: "ready", result: accountSnapshot.usage.result }
      : accountSnapshot.usage.status === "error"
        ? { status: "error", errorMessage: accountSnapshot.usage.error }
        : { status: accountSnapshot.usage.status };
  const signin: SigninState = {
    loading: accountSnapshot.signin.loading,
    claiming: accountSnapshot.signin.claiming,
    ...(accountSnapshot.signin.panel
      ? { panel: accountSnapshot.signin.panel }
      : {}),
    // The owner stores the raw failure; the two copy strings are the menu's,
    // exactly as they were when the menu owned the request.
    ...(accountSnapshot.signin.error !== undefined
      ? { error: formatSigninError(accountSnapshot.signin.error) }
      : {}),
  };
  // The claim result drives the day animation once per claim. The owner keeps
  // the result; the menu only turns it into the animation's day number.
  const claimedDay =
    accountSnapshot.signin.claim?.claim_result === SigninClaimResult.Claimed
      ? accountSnapshot.signin.claim.day_no
      : undefined;
  useEffect(() => {
    if (claimedDay === undefined) return;
    setAnimatedDay(claimedDay);
  }, [claimedDay]);

  const closePanels = () => {
    if (panelCloseTimer.current !== undefined) {
      clearTimeout(panelCloseTimer.current);
      panelCloseTimer.current = undefined;
    }
    setUsageOpen(false);
    setSigninOpen(false);
  };

  const cancelPanelClose = () => {
    if (panelCloseTimer.current === undefined) return;
    clearTimeout(panelCloseTimer.current);
    panelCloseTimer.current = undefined;
  };

  const schedulePanelClose = () => {
    cancelPanelClose();
    // The fly-outs have a deliberate visual gap. Keep the panel alive while
    // the pointer crosses it, then close after the whole hover region is left.
    panelCloseTimer.current = setTimeout(() => {
      panelCloseTimer.current = undefined;
      setUsageOpen(false);
      setSigninOpen(false);
    }, 180);
  };

  useEffect(() => () => cancelPanelClose(), []);

  useEffect(() => {
    if (!open) return;
    void accountWorkflows?.loadAccount(sessionId);
    if (accountWorkflows?.canManageAccounts) void accountWorkflows.loadAccounts();
  }, [accountWorkflows, open, sessionId]);

  useEffect(() => {
    if (accountSnapshot.profile.status !== "idle") return;
    void accountWorkflows?.loadAccountProfile();
  }, [accountWorkflows, accountSnapshot.profile.status]);

  const loadUsage = (forceRefresh = false) => {
    setUsageOpen(true);
    setSigninOpen(false);
    if (!forceRefresh && (usageOpen || accountSnapshot.usage.status === "loading")) return;
    void accountWorkflows?.loadUsage(forceRefresh);
  };

  const loadSignin = () => {
    // The trigger's mouseenter/focus events can fire again while the pointer
    // moves between the menu row and its flyout. Keep the already-open panel
    // interactive instead of putting its entire subtree back into skeleton
    // projection during an unnecessary second read.
    if (signinOpen) return;
    setSigninOpen(true);
    setUsageOpen(false);
    void accountWorkflows?.loadSigninPanel();
  };

  const claim = () => {
    void accountWorkflows?.claimSignin();
  };

  const profile = accountSnapshot.profile.profile;
  const nickname =
    profile?.userName?.trim() ||
    activeDirectoryAccount?.displayName?.trim() ||
    accountString(account, "userName")?.trim() ||
    accountString(account, "nickname")?.trim() ||
    accountString(account, "name")?.trim() ||
    "MiniMax Code";
  const avatarUrl =
    profile?.avatarUrl?.trim() ||
    activeDirectoryAccount?.avatarUrl?.trim() ||
    profile?.defaultAvatarUrl?.trim();
  const planLabel = formatRailPlanLabel(
    accountSnapshot.usage.result,
  );
  const identity = objectValue(account?.identity);
  const auth = objectValue(account?.auth);
  const uid =
    accountString(account, "uid") ??
    accountString(account, "userId") ??
    accountString(account, "id") ??
    accountString(identity, "uid") ??
    accountString(identity, "realUserID") ??
    accountString(auth, "realUserID");

  // The account scope travels with the handshake. The login page names the
  // account's own legal documents with it, so the links agree with the account
  // the credential belongs to.
  const accountScope =
    version?.region && version.buildEnv
      ? { region: version.region, buildEnv: version.buildEnv }
      : undefined;

  const portalTarget = dom.portalTarget();
  return (
    <>
      <div
        className={`webui-user-menu-anchor ${collapsed ? "webui-user-menu-anchor-collapsed" : ""}`}
        data-webui-rail-identity="true"
      >
        <WebuiDropdown
          open={open}
          onOpen={() => {
            setOpen(true);
            closePanels();
          }}
          onClose={() => {
            setOpen(false);
            closePanels();
          }}
          // Managed (ADR 0028 § Overlay coordination): the account menu is a layer
          // in the client's order, so one Escape closes it and nothing beneath it,
          // and the popup keeps no listener of its own. `closePanels` still runs on
          // every close, which is the semantics this menu always had.
          managed
          managedLayerId="user-menu"
          role="menu"
          side="top"
          align="start"
          className="webui-user-menu-popover"
          trigger={(triggerProps) => {
            // Every trigger prop is spread onto the button: they are all DOM
            // attributes, or the ref the skeleton focuses when Escape closes
            // the menu.
            const buttonProps = triggerProps;
            return collapsed ? (
              <WebuiIconButton
                {...buttonProps}
                tone="surface"
                size="panel"
                className="webui-user-menu-trigger-rail"
                data-testid="sidebar-user-menu-trigger-rail"
                label="打开用户菜单"
              >
                <UserMenuAvatar
                  avatarUrl={avatarUrl}
                  displayName={nickname}
                  compact
                />
              </WebuiIconButton>
            ) : (
              <WebuiButton
                variant="selectable-row"
                size="menu-trigger"
                {...buttonProps}
                data-testid="sidebar-user-menu-trigger"
              >
                {/* The row's own text names the trigger. An `aria-label` that
                 * restates the nickname and the plan joins two adjacent spans
                 * with a space the markup does not have, and the rule compares
                 * the visible text as a substring of the name — so the content
                 * is the name, and the decorative parts are hidden. */}
                <span aria-hidden="true">
                  <UserMenuAvatar
                    avatarUrl={avatarUrl}
                    displayName={nickname}
                  />
                </span>
                <span className="webui-user-menu-identity">
                  <span>{nickname}</span>
                  {planLabel ? <small>{planLabel}</small> : null}
                </span>
                <span className="webui-user-menu-bell" aria-hidden="true">
                  <WebuiIconBell />
                </span>
              </WebuiButton>
            );
          }}
        >
          <div className="webui-user-menu-uid" aria-label="用户 ID">
            UID : {uid ?? "—"}
          </div>
          {directoryAccounts.length > 0 && accountWorkflows?.canSwitchAccount ? (
            <div
              className="webui-user-menu-accounts flex flex-col gap-1 p-1"
              data-testid="user-menu-accounts"
            >
              {directoryAccounts.map((entry) => {
                const active = entry.accountRef === activeDirectoryAccount?.accountRef;
                const switching = directory.switchingRef === entry.accountRef;
                const signingOut = directory.signingOutRef === entry.accountRef;
                const statusLabel =
                  entry.status === "ready"
                    ? "可用"
                    : entry.status === "reauth"
                      ? "需要重新授权"
                      : "待验证";
                return (
                  <WebuiButton
                    key={entry.accountRef}
                    variant="selectable-row"
                    size="regular"
                    className={`webui-user-menu-account-row flex items-center gap-2 ${active ? "is-active" : ""}`}
                    data-testid="user-menu-account-switch"
                    data-account-ref={entry.accountRef}
                    data-account-active={active ? "true" : "false"}
                    aria-pressed={active}
                    loading={switching}
                    loadingLabel="正在切换…"
                    disabled={directorySwitching || entry.status !== "ready"}
                    onClick={() => {
                      accountWorkflows?.clearDirectoryActionError();
                      void accountWorkflows?.switchToAccount(entry.accountRef);
                    }}
                  >
                    <UserMenuAvatar
                      avatarUrl={entry.avatarUrl}
                      displayName={entry.displayName}
                      compact
                    />
                    <span className="flex min-w-0 flex-1 flex-col text-left">
                      <span className="truncate">{entry.displayName}</span>
                      <span className="text-xs text-text_default_tertiary">
                        {active ? `当前 · ${statusLabel}` : statusLabel}
                      </span>
                    </span>
                  </WebuiButton>
                );
              })}
            </div>
          ) : null}
          <div className="webui-user-menu-list">
            <WebuiMenuItem
              className="webui-user-menu-item"
              icon={<IconSettings aria-hidden="true" size={18} stroke={1.7} />}
              trailing={
                <WebuiMotionSlot kind="feedback-opacity">
                  <span className="webui-user-menu-shortcut">Ctrl+,</span>
                </WebuiMotionSlot>
              }
              data-testid="user-menu-settings"
              onClick={() => {
                setOpen(false);
                setSettingsOpen(true);
              }}
            >
              设置
            </WebuiMenuItem>
            <WebuiMenuItem
              className="webui-user-menu-item"
              icon={<AccountGlyph />}
              data-testid="user-menu-account-login"
              onClick={() => {
                setOpen(false);
                setLoginOpen(true);
              }}
            >
              账号与登录
            </WebuiMenuItem>
            <WebuiMenuSeparator />
            <div
              className="webui-user-menu-signin-anchor"
              onMouseEnter={() => {
                cancelPanelClose();
                loadSignin();
              }}
              onMouseLeave={schedulePanelClose}
              onFocus={() => {
                cancelPanelClose();
                loadSignin();
              }}
              onClick={(event) => {
                event.stopPropagation();
                if (!signinOpen) loadSignin();
              }}
            >
              <WebuiMenuItem
                className="webui-user-menu-item"
                icon={<SigninGlyph />}
                trailing={<Chevron />}
                aria-haspopup="dialog"
                aria-expanded={signinOpen}
                data-testid="user-menu-signin"
              >
                每日签到
              </WebuiMenuItem>
              <WebuiPage
                as="div"
                kind="dialog"
                present={signinOpen}
                motion={{
                  kind: "surface",
                  state: "enter",
                  direction: "right",
                }}
                className="webui-user-menu-signin-panel"
                role="dialog"
                aria-label={SIGNIN.title}
              >
                  {signin.loading && !signin.panel ? (
                    <section
                      data-testid="signin-card-skeleton"
                      aria-label={SIGNIN.title}
                      className="signin-card-container"
                    >
                      <div className="signin-card-surface relative rounded-2xl border-[0.5px] border-border_default bg-bg_grouped_secondary p-3 text-text_default_primary">
                        <FeedbackSkeleton
                          rows={8}
                          columns={2}
                          testId="signin-card-loading"
                        />
                      </div>
                    </section>
                  ) : (
                    <SigninCard
                      panel={signin.panel}
                      claiming={signin.claiming}
                      error={signin.error}
                      animatedDay={animatedDay}
                      onClaim={claim}
                      onRetry={loadSignin}
                      onNavigateToUsage={() => {
                        setSigninOpen(false);
                        loadUsage();
                      }}
                    />
                  )}
              </WebuiPage>
            </div>
            <div
              className="webui-user-menu-usage-anchor"
              onMouseEnter={() => {
                cancelPanelClose();
                loadUsage();
              }}
              onMouseLeave={schedulePanelClose}
              onFocus={() => {
                cancelPanelClose();
                loadUsage();
              }}
            >
              <WebuiMenuItem
                className="webui-user-menu-item"
                icon={<WebuiIconCommandUsage />}
                trailing={<Chevron />}
                aria-haspopup="dialog"
                aria-expanded={usageOpen}
                data-testid="user-menu-usage"
                onClick={() => loadUsage()}
              >
                用量
              </WebuiMenuItem>
              <UsagePanel
                present={usageOpen}
                state={usage}
                onRetry={() => loadUsage(true)}
                onLogin={() => {
                  setOpen(false);
                  setLoginOpen(true);
                }}
              />
            </div>
            <WebuiMenuSeparator />
            <WebuiMenuItem
              className="webui-user-menu-item"
              icon={<IconPower aria-hidden="true" size={18} stroke={1.7} />}
              data-testid="user-menu-shutdown"
              onClick={() => {
                setOpen(false);
                setShutdownOpen(true);
              }}
            >
              关闭本地服务
            </WebuiMenuItem>
          </div>
        </WebuiDropdown>
      </div>
      <WebuiDialog
        id="webui-shutdown-dialog"
        open={shutdownOpen}
        role="alertdialog"
        title="关闭本地 WebUI 服务"
        description="关闭后这个页面会断开连接，需要重新启动服务才能继续使用。"
        dismissOnEscape
        width="compact"
        portalTarget={portalTarget}
        onClose={() => {
          if (!shutdownBusy) setShutdownOpen(false);
        }}
        footer={
          <>
            <WebuiButton
              variant="secondary"
              size="dialog"
              disabled={shutdownBusy}
              onClick={() => setShutdownOpen(false)}
            >
              取消
            </WebuiButton>
            <WebuiButton
              variant="primary"
              size="dialog"
              disabled={shutdownBusy}
              onClick={() => {
                void confirmShutdown();
              }}
            >
              关闭服务
            </WebuiButton>
          </>
        }
      >
        {shutdownError ? (
          <p className="text-sm text-text_default_tertiary">{shutdownError}</p>
        ) : null}
      </WebuiDialog>
      <AccountLoginPage
        open={loginOpen}
        mode="sign-in"
        scope={accountScope}
        onClose={() => setLoginOpen(false)}
        onAuthenticated={() => {
          loadUsage(true);
          void accountWorkflows?.loadAccountProfile();
        }}
      />
      {portalTarget ? (
        createPortal(
          <SettingsModal
            open={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            dataDir={dataDir}
            version={version}
            sessionId={sessionId}
            workspaceDir={workspaceDir}
            onOpenFileLine={onOpenFileLine}
            {...(onCreateMemorySession
              ? { onCreateMemorySession: handleCreateMemorySession }
              : {})}
          />,
          portalTarget,
        )
      ) : (
        <SettingsModal
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          dataDir={dataDir}
          version={version}
          sessionId={sessionId}
          workspaceDir={workspaceDir}
          onOpenFileLine={onOpenFileLine}
          {...(onCreateMemorySession
            ? { onCreateMemorySession: handleCreateMemorySession }
            : {})}
        />
      )}
    </>
  );
}
