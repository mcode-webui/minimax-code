// The account workflow owner.
//
// One owner for everything the account surfaces read and write: the account
// record, the usage quota, the daily check-in panel and claim, the device
// login flow — including its **poll** — and sign-out. The two problems this
// closes:
//
//  1. **Polling with no owner.** The login dialog opened its own interval and
//     cleared it from its own effect cleanup, so "who stops the poll" was an
//     accident of unmount ordering. Here one owner starts the poll when a
//     flow begins and stops it on cancel, on authentication and on dialog
//     close; an abandoned flow cannot leave a timer running.
//
//  2. **An answer produced per component.** The settings dialog and the user
//     menu each fetched the account record and the quota independently, and
//     each decided its own error string. One cache answers both, with a
//     request version per query so a superseded answer is dropped rather than
//     applied over a newer one, and one error field per query.
//
// This module is framework-free — no React, no DOM — so it can be unit-tested
// against a scripted port. The components read its snapshot and submit
// commands; they hold no store writer and call no transport method directly.

import type { WebuiIdentityEpochs } from "../../../application/identity-epochs.js";
import type { AccountPort } from "../contracts/account-port.js";
import type {
  WebuiClaimSigninView,
  WebuiSigninPanelView,
} from "../../../../shared/contracts/account.js";
import {
  formatAccountError,
  isAccountRevisionConflict,
  readAccountErrorCode,
  readAccountsChangedRevision,
  type WebuiAccountLoginIntent,
  type WebuiAccountLoginView,
  type WebuiAccountSnapshot,
  type WebuiAccountTargetRequest,
  type WebuiSignOutScope,
} from "../contracts/account-directory.js";
import type {
  WebuiResetCardFlowView,
  WebuiResetCardOutcome,
  WebuiResetCardView,
} from "../../../../shared/contracts/account-billing.js";
import type {
  WebuiAccountProfileView,
  WebuiUsageSummaryView,
} from "../../../../shared/contracts/account-usage.js";
import type { WebuiUsageQuotaResult } from "../../../../shared/contracts/usage-quota.js";
import { validateSigninPanel } from "@mavis/shared/daily-signin";

/** The transport methods this owner drives. Absent means "not wired". */
export type WebuiAccountPortSlice = Pick<
  AccountPort,
  | "listAccounts"
  | "switchAccount"
  | "getAccountStatus"
  | "getUsageQuota"
  | "getCreditFallback"
  | "setCreditFallback"
  | "listResetCards"
  | "useResetCard"
  | "queryResetCardFlows"
  | "getAccountUsageSummary"
  | "getAccountProfile"
  | "getSigninPanel"
  | "claimSignin"
  | "beginAccountLogin"
  | "getAccountLoginStatus"
  | "cancelAccountLogin"
  | "signOut"
  | "getMiniMaxApiKeyStatus"
  | "getCodexOAuthStatus"
>;

/** The poll interval the login dialog used, preserved. */
export const WEBUI_ACCOUNT_LOGIN_POLL_MS = 2_000;

export interface WebuiAccountRecordState {
  readonly status: "idle" | "loading" | "ready" | "error";
  readonly value?: Record<string, unknown>;
  readonly error?: string;
}

export interface WebuiUsageQuotaState {
  readonly status: "idle" | "loading" | "ready" | "error";
  readonly result?: WebuiUsageQuotaResult;
  readonly error?: string;
}

export interface WebuiSigninState {
  readonly loading: boolean;
  readonly claiming: boolean;
  readonly panel?: WebuiSigninPanelView;
  readonly error?: string;
  /** The last successful claim, carried so the menu can animate the day. */
  readonly claim?: WebuiClaimSigninView;
}

export interface WebuiAccountLoginState {
  /** The latest server answer; `undefined` until the first attempt answers. */
  readonly view?: WebuiAccountLoginView;
  /** True while the owner is polling the login status. */
  readonly polling: boolean;
  /** The attempt this owner started/polls; cancel and poll always name it. */
  readonly attemptId?: string;
  /** Whether the running attempt adds an account or re-authorizes one. */
  readonly intent?: WebuiAccountLoginIntent;
  /** The account being re-authorized, when the intent is `reauth`. */
  readonly targetAccountRef?: string;
  /**
   * Bumped once per transition into `authenticated`. A consumer that refreshes
   * on login keys on it, so it fires exactly once per transition rather than
   * on every poll.
   */
  readonly authenticatedAt?: number;
}

/**
 * The account directory snapshot this browser last accepted.
 *
 * The owner is the only snapshot holder: delayed list answers and stale
 * `accounts.changed` events are compared against `snapshot.revision` before
 * they may replace it. UI reads accounts from here and never keeps a second
 * authoritative copy.
 */
export interface WebuiAccountDirectoryState {
  readonly status: "idle" | "loading" | "ready" | "error";
  readonly snapshot?: WebuiAccountSnapshot;
  readonly error?: string;
  /** The target of an in-flight switch; the row shows it as busy. */
  readonly switchingRef?: string;
  /** The target of an in-flight sign-out. */
  readonly signingOutRef?: string;
  /** The last directory action failure, cleared on the next action or dismiss. */
  readonly actionError?: string;
  /**
   * A switch conflicted with a newer directory revision. The latest snapshot is
   * already applied; the user confirms again rather than the client retrying.
   */
  readonly conflict?: {
    readonly requestedRef: string;
    readonly latestRevision: number;
  };
}

export interface WebuiAccountSignOutState {
  readonly signingOut: boolean;
  readonly error?: string;
}

/**
 * The credit-fallback switch of the usage-and-model page: whether chat usage
 * may spend credits once the plan quota is exhausted.
 *
 * `enabled` is absent until the account API has produced a verdict, and
 * `resolved` says whether it did. A signed-out account leaves it unresolved
 * rather than reporting "off": the row hides itself in that case, and a switch
 * that says "off" would claim a setting the account does not have.
 */
export interface WebuiCreditFallbackState {
  readonly status: "idle" | "loading" | "ready" | "error";
  readonly enabled?: boolean;
  readonly resolved: boolean;
  /** True while a write is in flight; the switch is disabled meanwhile. */
  readonly saving: boolean;
  readonly error?: string;
}

/**
 * One credential-status read. `error` carries the unavailable message too: an
 * un-wired capability and a failed read are both "no answer", and the surface
 * that renders them already distinguishes the two by their text.
 */
export interface WebuiAccountCredentialStatusState {
  readonly status: "idle" | "loading" | "ready" | "error";
  readonly value?: Record<string, unknown>;
  readonly error?: string;
}

/**
 * The account page's calendar: the lifetime token usage the account page's
 * three headline numbers and its heat map are drawn from.
 */
export interface WebuiAccountUsageSummaryState {
  readonly status: "idle" | "loading" | "ready" | "error";
  readonly summary?: WebuiUsageSummaryView;
  readonly error?: string;
}

/**
 * The account page's profile: the display name, the avatar, the contact the
 * account page shows and the registration time the heat map's first column
 * depends on.
 */
export interface WebuiAccountProfileState {
  readonly status: "idle" | "loading" | "ready" | "error";
  readonly profile?: WebuiAccountProfileView;
  readonly error?: string;
}

export interface WebuiAccountWorkflowsState {
  readonly directory: WebuiAccountDirectoryState;
  readonly account: WebuiAccountRecordState;
  readonly apiKeyStatus: WebuiAccountCredentialStatusState;
  readonly codexOAuth: WebuiAccountCredentialStatusState;
  readonly usage: WebuiUsageQuotaState;
  /** Model-side quota reads keyed by the account that resolves the model. */
  readonly usageByAccount: Readonly<Record<string, WebuiUsageQuotaState>>;
  readonly usageSummary: WebuiAccountUsageSummaryState;
  readonly profile: WebuiAccountProfileState;
  readonly creditFallback: WebuiCreditFallbackState;
  readonly resetCards: WebuiResetCardState;
  readonly signin: WebuiSigninState;
  readonly login: WebuiAccountLoginState;
  readonly signOut: WebuiAccountSignOutState;
}

export const initialWebuiAccountRecordState: WebuiAccountRecordState = {
  status: "idle",
};

export const initialWebuiUsageQuotaState: WebuiUsageQuotaState = {
  status: "idle",
};

export const initialWebuiSigninState: WebuiSigninState = {
  loading: false,
  claiming: false,
};

export const initialWebuiAccountLoginState: WebuiAccountLoginState = {
  polling: false,
};

export const initialWebuiAccountDirectoryState: WebuiAccountDirectoryState = {
  status: "idle",
};

export const initialWebuiAccountSignOutState: WebuiAccountSignOutState = {
  signingOut: false,
};

export const initialWebuiAccountCredentialStatusState: WebuiAccountCredentialStatusState =
  { status: "idle" };

export const initialWebuiCreditFallbackState: WebuiCreditFallbackState = {
  status: "idle",
  resolved: false,
  saving: false,
};

export const initialWebuiAccountUsageSummaryState: WebuiAccountUsageSummaryState = {
  status: "idle",
};

export const initialWebuiAccountProfileState: WebuiAccountProfileState = {
  status: "idle",
};

/**
 * The redemption phase. The names and the order are the account business's own: the
 * phase decides which status line the card panel shows and which actions it offers,
 * so a phase that is not listed here has no meaning to copy.
 */
export type WebuiResetCardPhase =
  | "idle"
  | "using"
  | "refreshing"
  | "success"
  | "replayed"
  | "unavailable"
  | "offline"
  | "retryable"
  | "busy"
  | "unknown"
  | "refresh_failed"
  | "account_changed";

/** One paged list — the cards or the history. */
export interface WebuiResetCardPageState<T = WebuiResetCardView> {
  readonly items: readonly T[];
  readonly page: number;
  readonly loading: boolean;
  readonly error?: string;
  readonly hasMore: boolean;
  /** True when a "load more" failed, so the retry belongs to that button. */
  readonly retryMore: boolean;
}

/**
 * The reset-card state: the card list, the history and the phase of the last
 * redemption.
 *
 * The redemption answer is not a boolean. The account API distinguishes "the
 * quota was reset" from "this card was already used", "this card expired" and
 * "the request may or may not have gone through", and the last one must not be
 * reported as a failure — the card may well have been spent.
 */
export interface WebuiResetCardState {
  readonly cards: WebuiResetCardPageState;
  readonly total: number;
  readonly history: WebuiResetCardPageState<WebuiResetCardFlowView>;
  readonly phase: WebuiResetCardPhase;
  readonly error?: string;
  readonly selected?: WebuiResetCardView;
  /**
   * The account identity the confirmation was opened under. Redeeming checks
   * this against the owner's snapshot and passes it to the wire; a switch in
   * another tab turns the confirmation into a re-confirmation instead of an
   * action on the new account.
   */
  readonly confirmScope?: {
    readonly accountRef?: string;
    readonly revision?: number;
  };
  readonly dialogOpen: boolean;
  readonly historyOpen: boolean;
}

export const initialWebuiResetCardPageState: WebuiResetCardPageState = {
  items: [],
  page: 0,
  loading: false,
  hasMore: true,
  retryMore: false,
};

export const initialWebuiResetCardState: WebuiResetCardState = {
  cards: initialWebuiResetCardPageState,
  total: 0,
  history: { ...initialWebuiResetCardPageState, items: [] as readonly WebuiResetCardFlowView[] },
  phase: "idle",
  dialogOpen: false,
  historyOpen: false,
};

/**
 * The history window the account asks for: the last 30 days. The account API
 * takes the lower bound as a timestamp, so the window is computed per read.
 */
export const WEBUI_RESET_CARD_HISTORY_WINDOW_MS = 30 * 24 * 60 * 60 * 1_000;

/** The page size used for both the card list and the history. */
const RESET_CARD_PAGE_SIZE = 20;

export const initialWebuiAccountWorkflowsState: WebuiAccountWorkflowsState = {
  directory: initialWebuiAccountDirectoryState,
  account: initialWebuiAccountRecordState,
  usageByAccount: {},
  apiKeyStatus: initialWebuiAccountCredentialStatusState,
  codexOAuth: initialWebuiAccountCredentialStatusState,
  usage: initialWebuiUsageQuotaState,
  usageSummary: initialWebuiAccountUsageSummaryState,
  profile: initialWebuiAccountProfileState,
  creditFallback: initialWebuiCreditFallbackState,
  resetCards: initialWebuiResetCardState,
  signin: initialWebuiSigninState,
  login: initialWebuiAccountLoginState,
  signOut: initialWebuiAccountSignOutState,
};

function message(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

/**
 * Validate a panel before publication, using the producer's shared contract.
 *
 * The transport resolves the server body verbatim (`resolve(frame.body as T)`
 * in `client/platform/transport.ts`), and the sign-in view reads `panel.days`
 * with no guard — the shared streak helper does `[...days].sort(...)`. A body
 * that is not a panel — `{}`, a server error envelope, anything without
 * `days` — therefore threw `days is not iterable` and took the entire app
 * tree into the error boundary.
 *
 * The server does validate (`validateSigninPanel` throws `Invalid sign-in
 * panel`), so this is defence at the boundary rather than a known live shape.
 * It is here because the blast radius is the whole UI, not one row: a
 * malformed panel becomes a recoverable read error, never an empty success.
 */
function normalizeSigninPanel(value: unknown): WebuiSigninPanelView {
  return validateSigninPanel(value);
}

export interface WebuiAccountWorkflows {
  readonly getSnapshot: () => WebuiAccountWorkflowsState;
  readonly subscribe: (listener: () => void) => () => void;

  readonly canReadAccount: boolean;
  readonly canReadUsage: boolean;
  readonly canLogin: boolean;
  readonly canManageAccounts: boolean;
  readonly canSwitchAccount: boolean;
  readonly canSignOutTargeted: boolean;
  readonly canReadSignin: boolean;
  readonly canClaimSignin: boolean;
  readonly canSignOut: boolean;

  /** Read the authoritative account directory snapshot; stale answers are dropped. */
  readonly loadAccounts: () => Promise<void>;
  /**
   * Apply one `accounts.changed` process event: a newer revision invalidates
   * the held snapshot and re-reads it; an equal or older one is ignored.
   */
  readonly applyAccountsChangedEvent: (payload: unknown) => void;
  /**
   * Make `accountRef` the active account with the revision this browser holds.
   * A revision conflict applies the returned latest snapshot and asks the user
   * to confirm again; no automatic retry.
   */
  readonly switchToAccount: (accountRef: string) => Promise<void>;
  /** Dismiss the last directory action error. */
  readonly clearDirectoryActionError: () => void;
  /** Explicit target sign-out; removing the active account leaves no successor. */
  readonly signOutAccountFor: (
    accountRef: string,
    scope?: WebuiSignOutScope,
  ) => Promise<void>;

  /** Read the account record. A superseded answer is dropped. */
  readonly loadAccount: (sessionId?: string) => Promise<void>;
  /** Read the usage quota. `forceRefresh` asks the runtime to bypass its cache. */
  readonly loadUsage: (forceRefresh?: boolean) => Promise<boolean>;
  /**
   * Read one account's usage quota for a model source that resolves to it.
   * Kept apart from the active account's quota cache so a pinned model never
   * shows the active account's plan figures.
   */
  readonly loadUsageForAccount: (
    accountRef: string,
    forceRefresh?: boolean,
  ) => Promise<boolean>;
  /**
   * Read the account page's calendar. A superseded answer is dropped, like
   * every other read this owner drives.
   */
  readonly loadAccountUsageSummary: () => Promise<void>;
  /** Read the account page's profile. */
  readonly loadAccountProfile: () => Promise<void>;
  /**
   * Read the credit-fallback switch. A superseded answer is dropped, like
   * every other read this owner drives.
   */
  readonly loadCreditFallback: () => Promise<void>;
  /**
   * Turn the credit fallback on or off. The state the switch ends up in is
   * the account API's own verdict, not the requested value — the flag is
   * re-read from the response for the same reason.
   */
  readonly setCreditFallback: (enabled: boolean) => Promise<void>;

  /**
   * The reset cards are a plan feature: only a subscribed account gets them.
   */
  readonly canUseResetCards: boolean;
  /** Read the first page of the account's redeemable reset cards. */
  readonly loadResetCards: () => Promise<boolean>;
  /** Read the next page of the card list. */
  readonly loadMoreResetCards: () => Promise<boolean>;
  /** Open the history panel and read its first page. */
  readonly openResetCardHistory: () => Promise<boolean>;
  /** Read the next page of the history. */
  readonly loadMoreResetCardHistory: () => Promise<boolean>;
  /** Close the history panel. */
  readonly closeResetCardHistory: () => void;
  /** Choose the card the confirmation panel is about. */
  readonly selectResetCard: (card: WebuiResetCardView) => void;
  /** Drop the chosen card without redeeming it. */
  readonly clearResetCardSelection: () => void;
  /**
   * Redeem the chosen card. The phase it ends in is the account API's verdict,
   * not a success flag: an answer that cannot be trusted becomes `unknown`, and
   * the card stays selected so the user can retry the same card.
   */
  readonly redeemResetCard: () => Promise<void>;

  /** Read the daily check-in panel. */
  readonly loadSigninPanel: () => Promise<void>;
  /** Claim today's check-in; records the result for the menu's animation. */
  readonly claimSignin: () => Promise<void>;

  /**
   * Read the persisted login state without starting a device flow.
   *
   * The login page asks this first: an account that is already signed in is
   * offered the switch, not a second sign-in. It reads the store and changes
   * nothing.
   */
  readonly loadLoginStatus: () => Promise<void>;
  /**
   * Begin a device-authorization flow and start polling its status. Options
   * distinguish adding a new account from re-authorizing an existing one.
   */
  readonly beginLogin: (options?: {
    readonly intent?: WebuiAccountLoginIntent;
    readonly accountRef?: string;
  }) => Promise<void>;
  /** Cancel the in-flight attempt, stop polling and reset the view to idle. */
  readonly cancelLogin: () => Promise<void>;
  /** Stop polling without cancelling the attempt (the dialog closed). */
  readonly stopLoginPolling: () => void;
  /** Sign out for real, then start a fresh device flow in the same surface. */
  readonly switchAccount: () => Promise<void>;

  readonly canReadApiKeyStatus: boolean;
  readonly canReadCodexOAuth: boolean;
  /** Read the MiniMax API key status. A superseded answer is dropped. */
  readonly loadApiKeyStatus: () => Promise<void>;
  /** Read the Codex OAuth status once. */
  readonly loadCodexOAuthStatus: () => Promise<void>;
  /**
   * Poll the Codex OAuth status while a login surface needs it, and stop when the
   * last holder releases. The timer lives here so a hidden or remounted surface
   * cannot leave a second one behind.
   */
  readonly acquireCodexOAuthPolling: () => () => void;

  /**
   * Terminal teardown: every timer this owner runs stops and a late answer can no
   * longer commit. The application is replaced per mount, so an owner that kept
   * polling after its mount went away would be a leak.
   */
  readonly dispose: () => void;

  /** Sign out, then refresh the account and usage answers. */
  readonly signOutAccount: () => Promise<void>;
  /** Clear the recorded sign-out error once the surface is dismissed. */
  readonly clearSignOutError: () => void;
}

export function createWebuiAccountWorkflows(deps: {
  readonly port: WebuiAccountPortSlice;
  /**
   * The application's opaque generation context. Sign-in, sign-out, a claim and
   * an authoritative status answer that reports a different identity all retire
   * the answers computed under the previous credential generation.
   */
  readonly identityEpochs?: WebuiIdentityEpochs;
  /**
   * Browser recency hints. Both are accelerations only: the server's
   * `accounts.changed` event, reconnects and the revision guards decide truth.
   */
  readonly accountSync?: {
    readonly subscribeResume: (listener: () => void) => () => void;
    readonly broadcast?: {
      readonly subscribe: (listener: (revision: number) => void) => () => void;
      readonly publish: (revision: number) => void;
    };
  };
}): WebuiAccountWorkflows {
  const { port } = deps;
  /** Called after the credential facts changed; never before they did. */
  const afterCredentialChange = (): void => {
    deps.identityEpochs?.advance("credentials");
  };
  /**
   * The credential-relevant projection of one status answer: only the fields
   * that say *who* the browser is signed in as. An answer that repeats them is
   * not a reconciliation and must not retire anything — otherwise every poll
   * would invalidate the answers it just read.
   */
  const credentialFingerprint = (
    value: Record<string, unknown> | undefined,
  ): string =>
    JSON.stringify([
      value?.signedIn ?? null,
      value?.accountId ?? value?.account_id ?? null,
      value?.plan ?? null,
    ]);
  let lastCredentialFingerprint: string | undefined;
  let disposed = false;
  let state = initialWebuiAccountWorkflowsState;
  const listeners = new Set<() => void>();
  const versions = new Map<string, number>();
  const bump = (key: string): number => {
    const next = (versions.get(key) ?? 0) + 1;
    versions.set(key, next);
    return next;
  };
  const isCurrent = (key: string, version: number): boolean =>
    (versions.get(key) ?? 0) === version;

  /**
   * Bumped whenever the active account changes. A read captured under one epoch
   * is dropped when the epoch moves, so a delayed A response can never be
   * published as B's profile, quota or list.
   */
  let scopeEpoch = 0;
  let accountsInFlight = false;
  let accountsReloadQueued = false;
  let accountsRequest = 0;
  let switchRequest = 0;
  let signOutRequest = 0;
  let highestEventRevision = 0;

  /** The target every current-account read names once a directory snapshot exists. */
  const currentAccountTarget = (): WebuiAccountTargetRequest | undefined => {
    const snapshot = state.directory.snapshot;
    if (!snapshot) return undefined;
    return snapshot.activeRef ? { accountRef: snapshot.activeRef } : {};
  };

  /**
   * Capture the write target at the moment the user acts. A directory-backed
   * host requires a concrete account and revision; a legacy host keeps the
   * un-targeted call shape.
   */
  const captureWriteTarget = ():
    | { readonly ok: true; readonly request?: WebuiAccountTargetRequest }
    | { readonly ok: false; readonly message: string } => {
    const snapshot = state.directory.snapshot;
    if (!snapshot) return { ok: true };
    if (!snapshot.activeRef) {
      return { ok: false, message: "当前没有可用账号，请先登录。" };
    }
    return {
      ok: true,
      request: { accountRef: snapshot.activeRef, expectedRevision: snapshot.revision },
    };
  };

  const set = (
    update: (current: WebuiAccountWorkflowsState) => WebuiAccountWorkflowsState,
  ): void => {
    if (disposed) return;
    const next = update(state);
    if (next === state) return;
    state = next;
    for (const listener of listeners) listener();
  };

  /**
   * The credential-status loader. Both reads share it: one version key each, so a
   * superseded answer is dropped instead of overwriting a newer one.
   */
  const loadCredentialStatus = async (
    key: "apiKeyStatus" | "codexOAuth",
    read: (() => Promise<Record<string, unknown>>) | undefined,
    unavailableMessage: string,
  ): Promise<void> => {
    if (!read) {
      set((current) => ({
        ...current,
        [key]: { status: "error", error: unavailableMessage },
      }));
      return;
    }
    if (disposed) return;
    const version = bump(key);
    set((current) => ({
      ...current,
      [key]: { ...current[key], status: "loading" },
    }));
    try {
      const value = await read();
      if (disposed || !isCurrent(key, version)) return;
      set((current) => ({ ...current, [key]: { status: "ready", value } }));
    } catch (error) {
      if (disposed || !isCurrent(key, version)) return;
      set((current) => ({
        ...current,
        [key]: { status: "error", error: message(error) },
      }));
    }
  };

  /** The Codex OAuth status poll: one timer for the whole owner, however many
   *  surfaces hold an interest, and no timer at all while nobody does. */
  let codexPollTimer: ReturnType<typeof setInterval> | undefined;
  let codexPollHolders = 0;
  const stopCodexPolling = (): void => {
    if (codexPollTimer === undefined) return;
    clearInterval(codexPollTimer);
    codexPollTimer = undefined;
  };

  let loginTimer: ReturnType<typeof setInterval> | undefined;
  let stopAccountSync: (() => void) | undefined;
  let loginAttempt = 0;
  let loginRead = 0;

  const acquireCodexOAuthPolling = (): (() => void) => {
    if (disposed) return () => undefined;
    codexPollHolders += 1;
    if (codexPollTimer === undefined && port.getCodexOAuthStatus) {
      void loadCredentialStatus(
        "codexOAuth",
        port.getCodexOAuthStatus,
        "当前运行时不支持 Codex 登录状态。",
      );
      codexPollTimer = setInterval(() => {
        void loadCredentialStatus(
          "codexOAuth",
          port.getCodexOAuthStatus,
          "当前运行时不支持 Codex 登录状态。",
        );
      }, 1000);
    }
    return () => {
      codexPollHolders = Math.max(0, codexPollHolders - 1);
      if (codexPollHolders === 0) stopCodexPolling();
    };
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    stopAccountSync?.();
    stopAccountSync = undefined;
    stopLoginPolling();
    stopCodexPolling();
    codexPollHolders = 0;
    listeners.clear();
  };

  const stopLoginPolling = (): void => {
    loginAttempt += 1;
    if (loginTimer === undefined) return;
    clearInterval(loginTimer);
    loginTimer = undefined;
    set((current) =>
      current.login.polling ? { ...current, login: { ...current.login, polling: false } } : current,
    );
  };

  /**
   * Apply one authoritative snapshot. Snapshots never move backwards: a late
   * list answer carrying an older revision is ignored, while an equal revision
   * is accepted only to settle loading/error state.
   *
   * When the active account changes, every account-scoped read is cleared and
   * fenced under a new epoch, the credential generation advances (so model and
   * provider reads keyed on it retire), and only the reads that had been asked
   * for are re-issued for the new account.
   */
  const applyDirectorySnapshot = (
    snapshot: WebuiAccountSnapshot,
  ): boolean => {
    const previous = state.directory.snapshot;
    if (previous && snapshot.revision < previous.revision) return false;
    // The first snapshot establishes the baseline; it is not an account switch.
    // Advancing the credential epoch there would retire a catalogue read that
    // was already issued against the same server-active account.
    const activeChanged =
      previous !== undefined && previous.activeRef !== snapshot.activeRef;
    const previousActiveRef = previous?.activeRef;
    const was = {
      account: state.account.status !== "idle",
      usage: state.usage.status !== "idle",
      usageSummary: state.usageSummary.status !== "idle",
      profile: state.profile.status !== "idle",
      signin:
        state.signin.panel !== undefined ||
        state.signin.error !== undefined ||
        state.signin.loading,
      creditFallback: state.creditFallback.status !== "idle",
      resetCards:
        state.resetCards.cards.page !== 0 ||
        state.resetCards.cards.items.length > 0 ||
        state.resetCards.selected !== undefined ||
        state.resetCards.historyOpen,
      historyOpen: state.resetCards.historyOpen,
      selectedResetCard: state.resetCards.selected !== undefined,
    };
    if (!activeChanged) {
      set((current) => ({
        ...current,
        directory: {
          ...current.directory,
          status: "ready",
          snapshot,
          error: undefined,
        },
      }));
      if (previous?.revision !== snapshot.revision) {
        deps.accountSync?.broadcast?.publish(snapshot.revision);
      }
      return true;
    }
    scopeEpoch += 1;
    // Any in-flight answer captured under the old active account is now stale:
    // move the per-query versions so its completion check fails.
    for (const key of [
      "account",
      "usage",
      "usageSummary",
      "profile",
      "signin",
      "creditFallback",
      "resetCards.cards",
      "resetCards.history",
    ]) {
      bump(key);
    }
    lastCredentialFingerprint = undefined;
    // Rotate the credential generation before the snapshot is published to
    // subscribers: owners that react to the snapshot (the model catalogue) must
    // start their reload under the new generation, not be retired by it.
    if (previous !== undefined || snapshot.activeRef !== undefined) {
      afterCredentialChange();
    }
    set((current) => ({
      ...current,
      directory: {
        ...current.directory,
        status: "ready",
        snapshot,
        error: undefined,
      },
      account: initialWebuiAccountRecordState,
      usage: initialWebuiUsageQuotaState,
      usageByAccount: {},
      usageSummary: initialWebuiAccountUsageSummaryState,
      profile: initialWebuiAccountProfileState,
      creditFallback: initialWebuiCreditFallbackState,
      signin: initialWebuiSigninState,
      resetCards: {
        ...initialWebuiResetCardState,
        // An open confirmation belonged to the previous account: close it and
        // keep the phase so the surface says the action was not performed.
        phase: was.selectedResetCard ? "account_changed" : initialWebuiResetCardState.phase,
        historyOpen: false,
      },
    }));
    if (previous?.revision !== snapshot.revision) {
      deps.accountSync?.broadcast?.publish(snapshot.revision);
    }
    if (snapshot.activeRef === undefined) return true;
    if (was.account) void loadAccount();
    if (was.usage) void loadUsage(true);
    if (was.usageSummary) void loadAccountUsageSummary();
    if (was.profile) void loadAccountProfile();
    if (was.creditFallback) void loadCreditFallback();
    if (was.signin) void loadSigninPanel();
    if (was.resetCards) {
      if (was.historyOpen) void loadResetCardPage("history", 1);
      else void loadResetCardPage("cards", 1);
    }
    void previousActiveRef;
    return true;
  };

  const loadAccounts = async (): Promise<void> => {
    if (disposed) return;
    const read = port.listAccounts;
    if (!read) return;
    if (accountsInFlight) {
      accountsReloadQueued = true;
      return;
    }
    accountsInFlight = true;
    const request = ++accountsRequest;
    set((current) => ({
      ...current,
      directory: {
        ...current.directory,
        status: current.directory.snapshot ? current.directory.status : "loading",
        error: undefined,
      },
    }));
    try {
      const snapshot = await read({});
      if (disposed || request !== accountsRequest) return;
      const accepted = applyDirectorySnapshot(snapshot);
      if (
        !accepted ||
        (highestEventRevision > snapshot.revision)
      ) {
        accountsReloadQueued = true;
      }
    } catch (reason) {
      if (disposed || request !== accountsRequest) return;
      set((current) => ({
        ...current,
        directory: current.directory.snapshot
          ? {
              ...current.directory,
              actionError: formatAccountError(reason, "无法刷新账号列表"),
            }
          : {
              ...current.directory,
              status: "error",
              error: formatAccountError(reason, "无法读取账号列表"),
            },
      }));
    } finally {
      accountsInFlight = false;
      if (accountsReloadQueued && !disposed) {
        accountsReloadQueued = false;
        void loadAccounts();
      }
    }
  };

  const applyAccountsChangedEvent = (payload: unknown): void => {
    if (disposed || !port.listAccounts) return;
    const revision = readAccountsChangedRevision(payload);
    if (revision === undefined) return;
    if (revision > highestEventRevision) highestEventRevision = revision;
    const known = state.directory.snapshot?.revision;
    // An event for the revision already held (or older) is a duplicate or a
    // delayed delivery: it must not replace a newer snapshot or cause a read.
    if (known !== undefined && revision <= known) return;
    void loadAccounts();
  };

  const switchToAccount = async (accountRef: string): Promise<void> => {
    if (disposed) return;
    const switchAccountRead = port.switchAccount;
    const snapshot = state.directory.snapshot;
    if (!switchAccountRead || !snapshot) {
      set((current) => ({
        ...current,
        directory: {
          ...current.directory,
          actionError: "当前服务不支持切换账号。",
        },
      }));
      return;
    }
    if (!snapshot.accounts.some((account) => account.accountRef === accountRef)) {
      set((current) => ({
        ...current,
        directory: {
          ...current.directory,
          actionError: "该账号已不可用或已被移除，请刷新账号列表。",
        },
      }));
      void loadAccounts();
      return;
    }
    if (snapshot.activeRef === accountRef) return;
    const request = ++switchRequest;
    set((current) => ({
      ...current,
      directory: {
        ...current.directory,
        switchingRef: accountRef,
        actionError: undefined,
        conflict: undefined,
      },
    }));
    try {
      const next = await switchAccountRead({
        accountRef,
        expectedRevision: snapshot.revision,
      });
      if (disposed || request !== switchRequest) {
        // A newer switch owns the UI state, but a newer server snapshot is still
        // authoritative and may be applied by its monotonic revision guard.
        if (!disposed) applyDirectorySnapshot(next);
        return;
      }
      const accepted = applyDirectorySnapshot(next);
      const latest = state.directory.snapshot;
      const switched = accepted && latest?.activeRef === accountRef;
      if (!switched) {
        if (!accepted) void loadAccounts();
        set((current) => ({
          ...current,
          directory: {
            ...current.directory,
            switchingRef: undefined,
            conflict: {
              requestedRef: accountRef,
              latestRevision:
                state.directory.snapshot?.revision ?? snapshot.revision,
            },
            actionError: "账号状态已变化，请确认最新账号列表后重试。",
          },
        }));
        return;
      }
      set((current) => ({
        ...current,
        directory: {
          ...current.directory,
          switchingRef: undefined,
          conflict: undefined,
          actionError: undefined,
        },
      }));
    } catch (reason) {
      if (disposed || request !== switchRequest) return;
      const message = formatAccountError(reason, "切换账号失败");
      set((current) => ({
        ...current,
        directory: {
          ...current.directory,
          switchingRef: undefined,
          actionError: message,
        },
      }));
      const code = readAccountErrorCode(reason);
      if (
        isAccountRevisionConflict(reason) ||
        code === "ACCOUNT_UNAVAILABLE" ||
        code === "REAUTH_REQUIRED" ||
        code === "IDENTITY_UNVERIFIED"
      ) {
        void loadAccounts();
      }
    }
  };

  const signOutAccountFor = async (
    accountRef: string,
    scope: WebuiSignOutScope = "local",
  ): Promise<void> => {
    if (disposed) return;
    const signOut = port.signOut;
    const snapshot = state.directory.snapshot;
    if (!signOut || !snapshot) {
      set((current) => ({
        ...current,
        directory: {
          ...current.directory,
          actionError: "当前服务不支持指定账号退出。",
        },
      }));
      return;
    }
    if (!snapshot.accounts.some((account) => account.accountRef === accountRef)) {
      set((current) => ({
        ...current,
        directory: {
          ...current.directory,
          actionError: "该账号已不可用或已被移除，请刷新账号列表。",
        },
      }));
      void loadAccounts();
      return;
    }
    const request = ++signOutRequest;
    set((current) => ({
      ...current,
      directory: {
        ...current.directory,
        signingOutRef: accountRef,
        actionError: undefined,
        conflict: undefined,
      },
    }));
    try {
      const result = await signOut({
        accountRef,
        expectedRevision: snapshot.revision,
        scope,
      });
      if (disposed || request !== signOutRequest) return;
      if ("snapshot" in result && result.snapshot) {
        applyDirectorySnapshot(result.snapshot);
        set((current) => ({
          ...current,
          directory: {
            ...current.directory,
            signingOutRef: undefined,
            actionError:
              result.revocation === "failed"
                ? "远端撤销未确认，本地授权已移除。"
                : undefined,
          },
        }));
      } else {
        await loadAccounts();
        set((current) => ({
          ...current,
          directory: { ...current.directory, signingOutRef: undefined },
        }));
      }
    } catch (reason) {
      if (disposed || request !== signOutRequest) return;
      const message = formatAccountError(reason, "退出账号失败");
      set((current) => ({
        ...current,
        directory: {
          ...current.directory,
          signingOutRef: undefined,
          actionError: message,
        },
      }));
      if (
        isAccountRevisionConflict(reason) ||
        readAccountErrorCode(reason) === "ACCOUNT_UNAVAILABLE"
      ) {
        void loadAccounts();
      }
    }
  };

  const clearDirectoryActionError = (): void => {
    set((current) =>
      current.directory.actionError === undefined && current.directory.conflict === undefined
        ? current
        : {
            ...current,
            directory: {
              ...current.directory,
              actionError: undefined,
              conflict: undefined,
            },
          },
    );
  };

  const applyLoginView = (view: WebuiAccountLoginView): void => {
    set((current) => {
      // A poll that answers `idle` while the flow is already live (the network
      // slower than the first reply) must not walk a live phase back to idle;
      // only a forward transition is applied.
      let nextView =
        view.state === "idle" &&
        current.login.view !== undefined &&
        current.login.view.state !== "idle"
          ? current.login.view
          : view;
      if (nextView.state === "error" && nextView.reasonCode) {
        nextView = {
          ...nextView,
          error: formatAccountError(
            { code: "runtime_rejected", reasonCode: nextView.reasonCode },
            nextView.error,
          ),
        };
      }
      const authenticated = nextView.state === "authenticated";
      const terminal = authenticated || nextView.state === "error";
      const attemptId =
        nextView.state === "pending" || nextView.state === "authenticated"
          ? nextView.attemptId ?? current.login.attemptId
          : current.login.attemptId;
      const intent =
        nextView.state === "pending" || nextView.state === "error"
          ? nextView.intent ?? current.login.intent
          : current.login.intent;
      const targetAccountRef =
        nextView.state === "pending" || nextView.state === "authenticated" || nextView.state === "error"
          ? nextView.accountRef ?? current.login.targetAccountRef
          : current.login.targetAccountRef;
      return {
        ...current,
        login: {
          view: nextView,
          polling: terminal ? false : current.login.polling,
          ...(attemptId !== undefined ? { attemptId } : {}),
          ...(intent !== undefined ? { intent } : {}),
          ...(targetAccountRef !== undefined ? { targetAccountRef } : {}),
          ...(authenticated && current.login.view?.state !== "authenticated"
            ? { authenticatedAt: (current.login.authenticatedAt ?? 0) + 1 }
            : current.login.authenticatedAt !== undefined
              ? { authenticatedAt: current.login.authenticatedAt }
              : {}),
        },
      };
    });
    if (view.state === "authenticated" || view.state === "error") {
      stopLoginPolling();
    }
    if (view.state === "authenticated") {
      // Sign-in completed: the credential generation moves, so answers captured
      // while signed out cannot commit afterwards.
      afterCredentialChange();
      // A completed add/reauth changes the directory; refresh it now instead of
      // waiting for the broadcast so the new row appears for the acting tab.
      if (port.listAccounts) void loadAccounts();
    }
  };

  const pollLoginStatus = (): void => {
    const read = port.getAccountLoginStatus;
    if (!read || disposed) return;
    const attempt = loginAttempt;
    const request = ++loginRead;
    const attemptId = state.login.attemptId;
    void read(attemptId ? { attemptId } : undefined)
      .then((view) => {
        if (!disposed && attempt === loginAttempt && request === loginRead) applyLoginView(view);
      })
      .catch(() => undefined);
  };

  const startLoginPolling = (): void => {
    if (disposed) return;
    if (loginTimer !== undefined) return;
    if (!port.getAccountLoginStatus) return;
    loginTimer = setInterval(pollLoginStatus, WEBUI_ACCOUNT_LOGIN_POLL_MS);
    set((current) =>
      current.login.polling ? current : { ...current, login: { ...current.login, polling: true } },
    );
  };

  const loadLoginStatus = async (): Promise<void> => {
    const read = port.getAccountLoginStatus;
    if (!read || disposed) return;
    const attempt = loginAttempt;
    const request = ++loginRead;
    const attemptId = state.login.attemptId;
    try {
      const view = await read(attemptId ? { attemptId } : undefined);
      if (!disposed && attempt === loginAttempt && request === loginRead) applyLoginView(view);
    } catch {
      // A status that cannot be read leaves the page where it is. The page
      // offers a sign-in, and the attempt that follows reports its own error.
    }
  };

  const beginLogin = async (options?: {
    readonly intent?: WebuiAccountLoginIntent;
    readonly accountRef?: string;
  }): Promise<void> => {
    if (disposed) return;
    stopLoginPolling();
    const attempt = loginAttempt;
    const begin = port.beginAccountLogin;
    const intent = options?.intent ?? (options?.accountRef ? "reauth" : undefined);
    const targetAccountRef = options?.accountRef;
    if (!begin) {
      set((current) => ({
        ...current,
        login: { ...current.login, view: { state: "error", error: "当前服务未提供账号登录" } },
      }));
      return;
    }
    set((current) => ({
      ...current,
      login: {
        ...current.login,
        view: undefined,
        attemptId: undefined,
        ...(intent !== undefined ? { intent } : { intent: undefined }),
        ...(targetAccountRef !== undefined
          ? { targetAccountRef }
          : { targetAccountRef: undefined }),
      },
    }));
    try {
      const request =
        intent !== undefined || targetAccountRef !== undefined
          ? {
              ...(intent !== undefined ? { intent } : {}),
              ...(targetAccountRef !== undefined ? { accountRef: targetAccountRef } : {}),
            }
          : undefined;
      const view = await (request !== undefined ? begin(request) : begin());
      if (disposed || attempt !== loginAttempt) return;
      applyLoginView(view);
      if (view.state === "pending") startLoginPolling();
      return;
    } catch (reason) {
      if (disposed || attempt !== loginAttempt) return;
      set((current) => ({
        ...current,
        login: {
          ...current.login,
          view: { state: "error", error: formatAccountError(reason, "登录失败") },
        },
      }));
    }
  };

  const cancelLogin = async (): Promise<void> => {
    if (disposed) return;
    const attemptId = state.login.attemptId;
    stopLoginPolling();
    const attempt = loginAttempt;
    try {
      const cancel = port.cancelAccountLogin;
      if (cancel) {
        if (attemptId) await cancel({ attemptId });
        else await cancel();
      }
    } catch {
      // Cancelling is best-effort: the surface closes regardless, and the
      // server-side attempt expires on its own.
    }
    if (disposed || attempt !== loginAttempt) return;
    set((current) => ({
      ...current,
      login: {
        ...current.login,
        view: { state: "idle" },
        attemptId: undefined,
        intent: undefined,
        targetAccountRef: undefined,
      },
    }));
    await Promise.all([loadAccount(), loadUsage(true)]);
  };

  const switchAccount = async (): Promise<void> => {
    if (disposed) return;
    stopLoginPolling();
    const attempt = loginAttempt;
    set((current) => ({ ...current, login: { ...current.login, view: undefined } }));
    try {
      await removeCredentials();
    } catch (reason) {
      if (disposed || attempt !== loginAttempt) return;
      set((current) => ({
        ...current,
        login: { ...current.login, view: { state: "error", error: message(reason) } },
      }));
      return;
    }
    if (!disposed && attempt === loginAttempt) await beginLogin();
  };

  const loadAccount = async (sessionId?: string): Promise<void> => {
    const read = port.getAccountStatus;
    const key = "account";
    const version = bump(key);
    const epoch = scopeEpoch;
    if (!read) {
      set((current) => ({
        ...current,
        account: { status: "error", error: "当前服务未提供账号信息" },
      }));
      return;
    }
    set((current) => ({ ...current, account: { ...current.account, status: "loading" } }));
    try {
      const value = await read(sessionId ? { sessionId } : undefined);
      if (disposed || !isCurrent(key, version) || epoch !== scopeEpoch) return;
      set((current) => ({ ...current, account: { status: "ready", value } }));
      // Authoritative reconciliation: the runtime is the credential authority,
      // so an answer that reports a *different* identity advances the epoch. The
      // first answer establishes the baseline instead of retiring everything.
      const fingerprint = credentialFingerprint(value);
      if (lastCredentialFingerprint !== undefined && fingerprint !== lastCredentialFingerprint) {
        afterCredentialChange();
      }
      lastCredentialFingerprint = fingerprint;
    } catch (reason) {
      if (disposed || !isCurrent(key, version) || epoch !== scopeEpoch) return;
      set((current) => ({
        ...current,
        account: { ...current.account, status: "error", error: message(reason) },
      }));
    }
  };

  /**
   * The account page's two reads. They are separate because the page renders
   * them separately: a failed calendar must not hide the profile, and a failed
   * profile must not hide the calendar.
   */
  const loadAccountPageRead = async <T>(
    key: "usageSummary" | "profile",
    field: "summary" | "profile",
    read: ((target?: WebuiAccountTargetRequest) => Promise<T>) | undefined,
    unavailableMessage: string,
  ): Promise<void> => {
    if (!read) {
      set((current) => ({
        ...current,
        [key]: { status: "error", error: unavailableMessage },
      }));
      return;
    }
    const version = bump(key);
    const epoch = scopeEpoch;
    set((current) => ({
      ...current,
      [key]: { ...current[key], status: "loading" },
    }));
    try {
      const target = currentAccountTarget();
      const value = await (target === undefined ? read() : read(target));
      if (disposed || !isCurrent(key, version) || epoch !== scopeEpoch) return;
      set((current) => ({
        ...current,
        [key]: { status: "ready", [field]: value },
      }));
    } catch (reason) {
      if (disposed || !isCurrent(key, version) || epoch !== scopeEpoch) return;
      const code = readAccountErrorCode(reason);
      if (code === "ACTIVE_ACCOUNT_CHANGED") {
        void loadAccounts();
      }
      set((current) => ({
        ...current,
        [key]: { status: "error", error: formatAccountError(reason, unavailableMessage) },
      }));
    }
  };

  const loadAccountUsageSummary = async (): Promise<void> => {
    await loadAccountPageRead(
      "usageSummary",
      "summary",
      port.getAccountUsageSummary,
      "当前运行时不支持用量统计。",
    );
  };

  const loadAccountProfile = async (): Promise<void> => {
    await loadAccountPageRead(
      "profile",
      "profile",
      port.getAccountProfile,
      "当前运行时不支持账户资料。",
    );
  };

  const loadCreditFallback = async (): Promise<void> => {
    const read = port.getCreditFallback;
    const key = "creditFallback";
    const version = bump(key);
    const epoch = scopeEpoch;
    if (!read) {
      set((current) => ({
        ...current,
        creditFallback: { status: "idle", resolved: false, saving: false },
      }));
      return;
    }
    set((current) => ({
      ...current,
      creditFallback: { ...current.creditFallback, status: "loading" },
    }));
    try {
      const target = currentAccountTarget();
      const view = await (target === undefined ? read() : read(target));
      if (disposed || !isCurrent(key, version) || epoch !== scopeEpoch) return;
      set((current) => ({
        ...current,
        creditFallback: {
          status: "ready",
          resolved: view.resolved,
          ...(view.enabled !== undefined ? { enabled: view.enabled } : {}),
          saving: false,
        },
      }));
    } catch (reason) {
      if (disposed || !isCurrent(key, version) || epoch !== scopeEpoch) return;
      set((current) => ({
        ...current,
        creditFallback: {
          status: "error",
          resolved: false,
          saving: false,
          error: formatAccountError(reason, "无法读取积分回退设置。"),
        },
      }));
    }
  };

  const setCreditFallback = async (enabled: boolean): Promise<void> => {
    const write = port.setCreditFallback;
    if (!write) return;
    const target = captureWriteTarget();
    if (!target.ok) {
      set((current) => ({
        ...current,
        creditFallback: {
          ...current.creditFallback,
          saving: false,
          error: target.message,
        },
      }));
      return;
    }
    const key = "creditFallback";
    const version = bump(key);
    const epoch = scopeEpoch;
    set((current) => ({
      ...current,
      creditFallback: { ...current.creditFallback, saving: true, error: undefined },
    }));
    try {
      const view = await write({
        enabled,
        ...(target.request ?? {}),
      });
      if (disposed || !isCurrent(key, version) || epoch !== scopeEpoch) return;
      set((current) => ({
        ...current,
        creditFallback: {
          status: "ready",
          resolved: view.resolved,
          ...(view.enabled !== undefined ? { enabled: view.enabled } : {}),
          saving: false,
        },
      }));
    } catch (reason) {
      if (disposed || !isCurrent(key, version) || epoch !== scopeEpoch) return;
      if (isAccountRevisionConflict(reason)) void loadAccounts();
      set((current) => ({
        ...current,
        creditFallback: {
          ...current.creditFallback,
          saving: false,
          error: formatAccountError(reason, "未能保存积分回退设置。"),
        },
      }));
    }
  };

  const loadResetCards = async (): Promise<boolean> => loadResetCardPage("cards", 1);

  const loadMoreResetCards = async (): Promise<boolean> => {
    const page = state.resetCards.cards;
    if (!page.hasMore || page.loading) return false;
    return loadResetCardPage("cards", page.page + 1, true);
  };

  const openResetCardHistory = async (): Promise<boolean> => {
    set((current) => ({
      ...current,
      resetCards: { ...current.resetCards, historyOpen: true },
    }));
    return loadResetCardPage("history", 1);
  };

  const loadMoreResetCardHistory = async (): Promise<boolean> => {
    const page = state.resetCards.history;
    if (!page.hasMore || page.loading) return false;
    return loadResetCardPage("history", page.page + 1, true);
  };

  const closeResetCardHistory = (): void => {
    set((current) => ({
      ...current,
      resetCards: { ...current.resetCards, historyOpen: false },
    }));
  };

  const selectResetCard = (card: WebuiResetCardView): void => {
    const snapshot = state.directory.snapshot;
    set((current) => ({
      ...current,
      resetCards: {
        ...current.resetCards,
        selected: card,
        // Capture the account identity this confirmation belongs to. A switch
        // in another tab before the press must not turn this into an action
        // against the new account.
        confirmScope: snapshot
          ? {
              ...(snapshot.activeRef !== undefined ? { accountRef: snapshot.activeRef } : {}),
              revision: snapshot.revision,
            }
          : undefined,
        phase: "idle",
        error: undefined,
      },
    }));
  };

  const clearResetCardSelection = (): void => {
    set((current) => ({
      ...current,
      resetCards: {
        ...current.resetCards,
        selected: undefined,
        confirmScope: undefined,
      },
    }));
  };

  /**
   * Redeems the chosen card.
   *
   * The order of the checks: the card has to still be on the
   * list and unexpired, the account has to be online, and only then is the
   * request sent. The answer is mapped to a phase rather than to a boolean, so
   * "could not tell" stays a phase the user can retry from instead of becoming
   * a failure that pretends the card is untouched.
   */
  const redeemResetCard = async (): Promise<void> => {
    const read = port.useResetCard;
    const selected = state.resetCards.selected;
    if (!read || !selected) return;
    const epoch = scopeEpoch;
    const confirmScope = state.resetCards.confirmScope;
    const snapshot = state.directory.snapshot;
    // A confirmation opened under one account cannot execute against another:
    // compare with the snapshot this browser holds and refuse locally. When the
    // event never arrived, the revision on the wire makes the server refuse.
    if (
      snapshot &&
      confirmScope &&
      (snapshot.activeRef !== confirmScope.accountRef ||
        snapshot.revision !== confirmScope.revision)
    ) {
      set((current) => ({
        ...current,
        resetCards: {
          ...current.resetCards,
          selected: undefined,
          confirmScope: undefined,
          phase: "account_changed",
          error: undefined,
        },
      }));
      void loadAccounts();
      return;
    }
    if (!isOnline()) {
      set((current) => ({
        ...current,
        resetCards: { ...current.resetCards, phase: "offline", error: undefined },
      }));
      return;
    }
    set((current) => ({
      ...current,
      resetCards: { ...current.resetCards, phase: "using", error: undefined },
    }));
    let outcome: WebuiResetCardOutcome;
    try {
      const result = await read({
        ...(selected.sourceType !== undefined ? { sourceType: selected.sourceType } : {}),
        ...(selected.outBizNo !== undefined ? { outBizNo: selected.outBizNo } : {}),
        ...(confirmScope?.accountRef !== undefined
          ? { accountRef: confirmScope.accountRef }
          : {}),
        ...(confirmScope?.revision !== undefined
          ? { expectedRevision: confirmScope.revision }
          : {}),
      });
      if (disposed || epoch !== scopeEpoch) return;
      outcome = result.outcome;
    } catch (reason) {
      if (disposed || epoch !== scopeEpoch) return;
      if (isAccountRevisionConflict(reason)) {
        void loadAccounts();
        set((current) => ({
          ...current,
          resetCards: {
            ...current.resetCards,
            selected: undefined,
            confirmScope: undefined,
            phase: "account_changed",
            error: undefined,
          },
        }));
        return;
      }
      if (readAccountErrorCode(reason) === "ACCOUNT_UNAVAILABLE") void loadAccounts();
      set((current) => ({
        ...current,
        resetCards: {
          ...current.resetCards,
          phase: "unknown",
          error: formatAccountError(reason, "暂时无法确认重置结果。"),
        },
      }));
      return;
    }
    if (outcome === "SUCCESS" || outcome === "REPLAYED") {
      const redeemedPhase: WebuiResetCardPhase =
        outcome === "SUCCESS" ? "success" : "replayed";
      set((current) => ({
        ...current,
        resetCards: {
          ...current.resetCards,
          phase: redeemedPhase,
          selected: undefined,
          confirmScope: undefined,
        },
      }));
      await refreshAfterRedemption(redeemedPhase);
      return;
    }
    if (outcome === "EXPIRED" || outcome === "NOT_FOUND") {
      set((current) => ({
        ...current,
        resetCards: {
          ...current.resetCards,
          phase: "unavailable",
          selected: undefined,
          confirmScope: undefined,
        },
      }));
      await loadResetCards();
      return;
    }
    const phase: WebuiResetCardPhase =
      outcome === "RETRYABLE_FAIL" ? "retryable" : outcome === "LOCK_BUSY" ? "busy" : "unknown";
    set((current) => ({
      ...current,
      resetCards: { ...current.resetCards, phase },
    }));
  };

  /**
   * After a redemption the account's quota, its cards and its history have all
   * moved. All three are read again and the redemption's own phase is restored
   * when the refresh succeeded, so a successful reset does not leave the
   * panel saying "refreshing" forever.
   */
  const refreshAfterRedemption = async (
    redeemedPhase: WebuiResetCardPhase,
  ): Promise<void> => {
    set((current) => ({
      ...current,
      resetCards: { ...current.resetCards, phase: "refreshing" },
    }));
    const results = await Promise.all([
      loadUsage(true),
      loadResetCards(),
      // The history is re-read only when the history panel is open;
      // a closed panel has nothing to show and no reason to ask.
      state.resetCards.historyOpen ? loadResetCardPage("history", 1) : Promise.resolve(true),
    ]);
    const refreshed = results.every(Boolean);
    set((current) => ({
      ...current,
      resetCards: {
        ...current.resetCards,
        phase: refreshed ? redeemedPhase : "refresh_failed",
      },
    }));
  };

  /**
   * Reads one page of the card list or of the history. A failed "load more"
   * keeps the rows it already has and marks the retry on that button, so a
   * failed page does not wipe the list the user is reading.
   */
  const loadResetCardPage = async (
    kind: "cards" | "history",
    page: number,
    isMore = false,
  ): Promise<boolean> => {
    const key = `resetCards.${kind}`;
    const version = bump(key);
    const epoch = scopeEpoch;
    set((current) => ({
      ...current,
      resetCards: {
        ...current.resetCards,
        [kind]: {
          ...current.resetCards[kind],
          loading: true,
          error: undefined,
          retryMore: isMore,
        },
      },
    }));
    try {
      if (kind === "cards") {
        const read = port.listResetCards;
        if (!read) {
          set((current) => ({
            ...current,
            resetCards: {
              ...current.resetCards,
              cards: { ...current.resetCards.cards, loading: false, hasMore: false },
            },
          }));
          return false;
        }
        const snapshot = state.directory.snapshot;
        const target = snapshot?.activeRef ? { accountRef: snapshot.activeRef } : {};
        const result = await read({ page, size: RESET_CARD_PAGE_SIZE, ...target });
        if (disposed || !isCurrent(key, version) || epoch !== scopeEpoch) return false;
        set((current) => ({
          ...current,
          resetCards: {
            ...current.resetCards,
            total: result.total,
            cards: {
              items: isMore
                ? mergeResetCards(current.resetCards.cards.items, result.cards)
                : result.cards,
              page,
              loading: false,
              hasMore: result.cards.length > 0 && RESET_CARD_PAGE_SIZE * page < result.total,
              retryMore: false,
            },
          },
        }));
        return true;
      }
      const read = port.queryResetCardFlows;
      if (!read) {
        set((current) => ({
          ...current,
          resetCards: {
            ...current.resetCards,
            history: { ...current.resetCards.history, loading: false, hasMore: false },
          },
        }));
        return false;
      }
      const snapshot = state.directory.snapshot;
      const target = snapshot?.activeRef ? { accountRef: snapshot.activeRef } : {};
      const result = await read({
        page,
        size: RESET_CARD_PAGE_SIZE,
        createTimeMs: Date.now() - WEBUI_RESET_CARD_HISTORY_WINDOW_MS,
        ...target,
      });
      if (disposed || !isCurrent(key, version) || epoch !== scopeEpoch) return false;
      set((current) => ({
        ...current,
        resetCards: {
          ...current.resetCards,
          history: {
            items: isMore
              ? mergeResetCardFlows(current.resetCards.history.items, result.flows)
              : result.flows,
            page,
            loading: false,
            hasMore: result.flows.length > 0,
            retryMore: false,
          },
        },
      }));
      return true;
    } catch (reason) {
      if (disposed || !isCurrent(key, version) || epoch !== scopeEpoch) return false;
      if (isAccountRevisionConflict(reason)) void loadAccounts();
      set((current) => ({
        ...current,
        resetCards: {
          ...current.resetCards,
          [kind]: {
            ...current.resetCards[kind],
            loading: false,
            error: formatAccountError(reason, "加载失败"),
            retryMore: isMore,
          },
        },
      }));
      return false;
    }
  };

  /**
   * Reads the usage quota. The answer is `true` when the read produced a
   * result: the reset-card refresh needs to know whether the quota actually
   * moved, not merely whether the call returned.
   */
  const loadUsage = async (forceRefresh = false): Promise<boolean> => {
    const read = port.getUsageQuota;
    const key = "usage";
    const version = bump(key);
    const epoch = scopeEpoch;
    if (!read) {
      set((current) => ({ ...current, usage: { status: "idle" } }));
      return false;
    }
    set((current) => ({ ...current, usage: { ...current.usage, status: "loading" } }));
    try {
      const target = currentAccountTarget();
      const request =
        forceRefresh || target !== undefined
          ? { ...(forceRefresh ? { forceRefresh: true } : {}), ...(target ?? {}) }
          : undefined;
      const result = await (request === undefined ? read() : read(request));
      if (disposed || !isCurrent(key, version) || epoch !== scopeEpoch) return false;
      set((current) => ({ ...current, usage: { status: "ready", result } }));
      return true;
    } catch (reason) {
      if (disposed || !isCurrent(key, version) || epoch !== scopeEpoch) return false;
      if (isAccountRevisionConflict(reason)) void loadAccounts();
      set((current) => ({
        ...current,
        usage: { status: "error", error: formatAccountError(reason, "无法读取额度。") },
      }));
      return false;
    }
  };

  /**
   * Read a resolved model account's quota without touching the active
   * account's cache. The key is the accountRef itself, so two pinned accounts
   * never overwrite each other's figures.
   */
  const loadUsageForAccount = async (
    accountRef: string,
    forceRefresh = false,
  ): Promise<boolean> => {
    const read = port.getUsageQuota;
    if (!read || disposed || accountRef.trim().length === 0) return false;
    const key = `usageByAccount.${accountRef}`;
    const version = bump(key);
    const epoch = scopeEpoch;
    set((current) => ({
      ...current,
      usageByAccount: {
        ...current.usageByAccount,
        [accountRef]: { ...(current.usageByAccount[accountRef] ?? { status: "idle" }), status: "loading" },
      },
    }));
    try {
      const result = await read({
        accountRef,
        ...(forceRefresh ? { forceRefresh: true } : {}),
      });
      if (disposed || !isCurrent(key, version) || epoch !== scopeEpoch) return false;
      set((current) => ({
        ...current,
        usageByAccount: {
          ...current.usageByAccount,
          [accountRef]: { status: "ready", result },
        },
      }));
      return true;
    } catch (reason) {
      if (disposed || !isCurrent(key, version) || epoch !== scopeEpoch) return false;
      set((current) => ({
        ...current,
        usageByAccount: {
          ...current.usageByAccount,
          [accountRef]: {
            status: "error",
            error: formatAccountError(reason, "无法读取该账号的额度。"),
          },
        },
      }));
      return false;
    }
  };

  const loadSigninPanel = async (): Promise<void> => {
    const read = port.getSigninPanel;
    const key = "signin";
    const version = bump(key);
    const epoch = scopeEpoch;
    if (!read) {
      set((current) => ({
        ...current,
        signin: { ...current.signin, loading: false, error: "签到暂时不可用，请稍后重试" },
      }));
      return;
    }
    set((current) => ({ ...current, signin: { ...current.signin, loading: true, error: undefined } }));
    try {
      const target = currentAccountTarget();
      const panel = await (target === undefined ? read() : read(target));
      if (disposed || !isCurrent(key, version) || epoch !== scopeEpoch) return;
      set((current) => ({
        ...current,
        signin: { ...current.signin, loading: false, panel: normalizeSigninPanel(panel), error: undefined },
      }));
    } catch (reason) {
      if (disposed || !isCurrent(key, version) || epoch !== scopeEpoch) return;
      if (isAccountRevisionConflict(reason)) void loadAccounts();
      set((current) => ({
        ...current,
        signin: { ...current.signin, loading: false, error: formatAccountError(reason, "签到暂时不可用，请稍后重试") },
      }));
    }
  };

  const claimSignin = async (): Promise<void> => {
    const claim = port.claimSignin;
    if (!claim) return;
    const target = captureWriteTarget();
    if (!target.ok) {
      set((current) => ({
        ...current,
        signin: { ...current.signin, claiming: false, error: target.message },
      }));
      return;
    }
    const epoch = scopeEpoch;
    set((current) => ({ ...current, signin: { ...current.signin, claiming: true, error: undefined } }));
    try {
      const result = await (target.request === undefined ? claim() : claim(target.request));
      // Re-read the account's authoritative panel after the write. Some claim
      // responses can confirm the reward while still carrying the pre-claim
      // day status; relying on that snapshot leaves the button claimable until
      // the next page load. Keep the validated claim panel as a fallback if the
      // follow-up read is unavailable.
      if (disposed || epoch !== scopeEpoch) return;
      let panel = normalizeSigninPanel(result.panel);
      let refreshError: string | undefined;
      if (port.getSigninPanel) {
        try {
          const refreshTarget = currentAccountTarget();
          panel = normalizeSigninPanel(
            await (refreshTarget === undefined
              ? port.getSigninPanel()
              : port.getSigninPanel(refreshTarget)),
          );
        } catch (reason) {
          // The claim itself succeeded and its response already contains a
          // usable panel, so a failed reconciliation must not undo that result.
          refreshError = message(reason);
        }
      }
      if (disposed || epoch !== scopeEpoch) return;
      // A claim changes the account's credential facts, so it retires the
      // answers computed under the previous generation.
      afterCredentialChange();
      set((current) => ({
        ...current,
        signin: {
          ...current.signin,
          claiming: false,
          panel,
          error: refreshError,
          claim: result,
        },
      }));
    } catch (reason) {
      if (disposed || epoch !== scopeEpoch) return;
      if (isAccountRevisionConflict(reason)) void loadAccounts();
      set((current) => ({
        ...current,
        signin: {
          ...current.signin,
          claiming: false,
          error: formatAccountError(reason, "签到失败，请稍后重试"),
        },
      }));
    }
  };

  const removeCredentials = async (): Promise<void> => {
    const attempt = loginAttempt;
    const signOut = port.signOut;
    if (!signOut) throw new Error("当前服务未提供退出登录");
    await signOut();
    if (disposed) return;
    scopeEpoch += 1;
    lastCredentialFingerprint = undefined;
    afterCredentialChange();
    set((current) => ({
      ...current,
      account: initialWebuiAccountWorkflowsState.account,
      usage: initialWebuiAccountWorkflowsState.usage,
      usageByAccount: {},
      login:
        attempt === loginAttempt
          ? {
              ...current.login,
              view: { state: "idle" },
              attemptId: undefined,
              intent: undefined,
              targetAccountRef: undefined,
            }
          : current.login,
    }));
    // A directory-backed host refreshes the snapshot; the legacy host keeps
    // the single-account account/usage re-read.
    if (port.listAccounts) await loadAccounts();
    await Promise.all([loadAccount(), loadUsage(true)]);
  };

  const signOutAccount = async (): Promise<void> => {
    if (disposed) return;
    stopLoginPolling();
    set((current) => ({ ...current, signOut: { signingOut: true } }));
    try {
      await removeCredentials();
      set((current) => ({ ...current, signOut: { signingOut: false } }));
    } catch (reason) {
      set((current) => ({ ...current, signOut: { signingOut: false, error: message(reason) } }));
    }
  };

  const clearSignOutError = (): void => {
    set((current) =>
      current.signOut.error === undefined
        ? current
        : { ...current, signOut: { ...current.signOut, error: undefined } },
    );
  };

  const syncStops: (() => void)[] = [];
  if (deps.accountSync) {
    syncStops.push(
      deps.accountSync.subscribeResume(() => {
        if (!disposed && port.listAccounts) void loadAccounts();
      }),
    );
    const broadcast = deps.accountSync.broadcast;
    if (broadcast) {
      syncStops.push(
        broadcast.subscribe((revision) => {
          if (disposed || !port.listAccounts) return;
          applyAccountsChangedEvent({ revision });
        }),
      );
      if (state.directory.snapshot) {
        broadcast.publish(state.directory.snapshot.revision);
      }
    }
  }
  stopAccountSync = () => {
    for (const stop of syncStops.splice(0)) {
      try {
        stop();
      } catch {
        // A torn-down listener must not block the owner's disposal.
      }
    }
  };

  return {
    getSnapshot: () => state,
    subscribe: (listener) => {
      if (disposed) return () => undefined;
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    canReadAccount: port.getAccountStatus !== undefined,
    canReadUsage: port.getUsageQuota !== undefined,
    canLogin: port.beginAccountLogin !== undefined,
    canManageAccounts: port.listAccounts !== undefined,
    canSwitchAccount: port.switchAccount !== undefined,
    canSignOutTargeted:
      port.signOut !== undefined && port.listAccounts !== undefined,
    canReadSignin: port.getSigninPanel !== undefined,
    canClaimSignin: port.claimSignin !== undefined,
    canSignOut: port.signOut !== undefined,
    canReadApiKeyStatus: port.getMiniMaxApiKeyStatus !== undefined,
    canReadCodexOAuth: port.getCodexOAuthStatus !== undefined,
    // The reset cards are a plan feature: only a subscribed account gets them.
    // The answer follows the usage read, so it is a getter
    // rather than a value captured when the owner was built.
    get canUseResetCards(): boolean {
      const result = state.usage.result;
      return (
        port.listResetCards !== undefined &&
        result !== undefined &&
        result.signedIn === true &&
        result.hasTokenPlan === true
      );
    },
    loadApiKeyStatus: () =>
      loadCredentialStatus(
        "apiKeyStatus",
        port.getMiniMaxApiKeyStatus,
        "MiniMax API key status unavailable",
      ),
    loadCodexOAuthStatus: () =>
      loadCredentialStatus(
        "codexOAuth",
        port.getCodexOAuthStatus,
        "当前运行时不支持 Codex 登录状态。",
      ),
    acquireCodexOAuthPolling,
    dispose,
    loadAccounts,
    applyAccountsChangedEvent,
    switchToAccount,
    signOutAccountFor,
    clearDirectoryActionError,
    loadAccount,
    loadUsage,
    loadUsageForAccount,
    loadAccountUsageSummary,
    loadAccountProfile,
    loadCreditFallback,
    setCreditFallback,
    loadResetCards,
    loadMoreResetCards,
    openResetCardHistory,
    loadMoreResetCardHistory,
    closeResetCardHistory,
    selectResetCard,
    clearResetCardSelection,
    redeemResetCard,
    loadSigninPanel,
    claimSignin,
    loadLoginStatus,
    beginLogin,
    cancelLogin,
    stopLoginPolling,
    switchAccount,
    signOutAccount,
    clearSignOutError,
  };
}

/**
 * Whether the browser believes it is online. The `navigator.onLine` flag is
 * read and a card is not redeemed while it is false, so the failure is reported
 * as "offline" rather than as a request error. A host
 * without a `navigator` (a server render, a unit test) is treated as online:
 * the request itself is the real check.
 */
function isOnline(): boolean {
  if (typeof navigator === "undefined") return true;
  return navigator.onLine !== false;
}

/**
 * Merges a page into the list it extends. A card that is already on the list
 * is replaced by the newer copy, so a card the account re-issued does not
 * appear twice.
 */
function mergeResetCards(
  existing: readonly WebuiResetCardView[],
  incoming: readonly WebuiResetCardView[],
): readonly WebuiResetCardView[] {
  return [
    ...new Map([...existing, ...incoming].map((card) => [card.cardId, card])).values(),
  ];
}

/** Merges a history page into the list it extends, the same way. */
function mergeResetCardFlows(
  existing: readonly WebuiResetCardFlowView[],
  incoming: readonly WebuiResetCardFlowView[],
): readonly WebuiResetCardFlowView[] {
  return [
    ...new Map(
      [...existing, ...incoming].map((flow) => [
        `${flow.cardId}\u0000${flow.eventType}\u0000${flow.createTimeMs ?? ""}\u0000${flow.sourceType ?? ""}`,
        flow,
      ]),
    ).values(),
  ];
}
