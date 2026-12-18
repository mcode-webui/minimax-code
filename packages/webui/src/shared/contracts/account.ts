import type { ClaimSigninData, SigninPanel } from "@mavis/shared/daily-signin";

// The check-in wire types are the shared validators' own types — the same
// `@mavis/shared/daily-signin` module the TUI uses as well (the webui
// panel renders them directly, so there is no second shape to drift).
//
// Wire contract record: every exported
// declaration below records its wire purpose, its producer and its
// consumers, verified against the tree. Documentation only.
//
// | Declaration | Wire purpose | Producer | Consumers |
// | --- | --- | --- | --- |
// | `WebuiSigninPanelView` | The daily check-in panel (streak, today's status, claimability). | Runtime `getSigninPanel` (`runtime/harness/account.ts`; host `getSigninPanel`, the shared `SigninPanel`). | `client/features/account/contracts/account-port.ts`; `client/features/account/ui/UserMenuSignin.tsx`. |
// | `WebuiClaimSigninView` | The result of claiming today's check-in. | Runtime `claimSignin` (`runtime/harness/account.ts`; host `claimSignin`). | `client/features/account/contracts/account-port.ts`; `client/features/account/ui/UserMenuSignin.tsx`. |
// | `WebuiAccountLoginPromptView` | The device-authorization prompt (code, verification URI, expiry) the login dialog shows. | Runtime `beginAccountLogin` / `getAccountLoginStatus` (`runtime/harness/account.ts`; host account directory). | nested in `WebuiAccountLoginView.prompt`. |
// | `WebuiAccountLoginView` | One answer for the account login and polling questions: idle / pending(+prompt) / authenticated / error. | Runtime `beginAccountLogin` / `getAccountLoginStatus`. | `client/features/account/contracts/account-port.ts`; `client/features/account/ui/AccountLoginPage.tsx`; `server/operation/account.ts` (response type). |
// | `WebuiAccountView` | One account in the server-owned directory snapshot (local ref, display name, avatar, status). | Runtime account directory (`runtime/account-directory.ts`). | `client/features/account/contracts/account-port.ts`; `client/features/account/application/account-workflows.ts`. |
// | `WebuiAccountSnapshot` | The versioned, read-only account directory snapshot. | Runtime `listAccounts` / `switchAccount` / `signOut` / `beginAccountLogin` (`runtime/account-directory.ts`). | `client/features/account/contracts/account-port.ts`; `client/features/account/application/account-workflows.ts`. |
// | `WebuiSignOutRequest` / `WebuiSignOutResult` | The explicit target/version/scope of an account sign-out or local disconnect. | Runtime `signOut` (`runtime/account-directory.ts`). | `client/features/account/contracts/account-port.ts`; `client/features/account/application/account-workflows.ts`. |
export type WebuiSigninPanelView = SigninPanel;
export type WebuiClaimSigninView = ClaimSigninData;

/** The device-authorization prompt the browser shows: a code to enter and
 *  the page to enter it on. Same fields the terminal client prints. */
export interface WebuiAccountLoginPromptView {
  readonly userCode: string;
  readonly verificationUri: string;
  readonly verificationUriComplete?: string;
  /** Unix ms, derived from the prompt's `expiresInSec`; the dialog counts
   *  down against it and offers a fresh code when it passes. */
  readonly expiresAtMs: number;
}

export type WebuiAccountStatus = "ready" | "reauth" | "unverified";

/** One server-owned account, as the browser may see it. Credentials, raw UIDs
 *  and storage paths never cross this boundary. */
export interface WebuiAccountView {
  readonly accountRef: string;
  readonly displayName: string;
  readonly avatarUrl?: string;
  readonly status: WebuiAccountStatus;
}

/** The versioned account directory snapshot. `revision` increases on every
 *  committed change; `activeRef` is absent when no account is selected. */
export interface WebuiAccountSnapshot {
  readonly revision: number;
  readonly activeRef?: string;
  readonly accounts: readonly WebuiAccountView[];
}

export type WebuiAccountLoginIntent = "add" | "reauth";

export interface WebuiAccountLoginRequest {
  /** Defaults to `add`. */
  readonly intent?: WebuiAccountLoginIntent;
  /** Required for `reauth`; forbidden for `add`. */
  readonly accountRef?: string;
}

export interface WebuiAccountLoginStatusRequest {
  /** When supplied, only that attempt's state may be returned. */
  readonly attemptId?: string;
}

export interface WebuiCancelAccountLoginRequest {
  readonly attemptId: string;
}

/**
 * One answer for both account questions the browser asks: is a login
 * attempt running (with its prompt), and is the account signed in —
 * `authenticated` covers a login this process started AND one made in the
 * terminal client, because the shared credential slot is listed as an account.
 */
export type WebuiAccountLoginView =
  | { readonly state: "idle" }
  | {
      readonly state: "pending";
      readonly attemptId: string;
      readonly intent: WebuiAccountLoginIntent;
      readonly accountRef?: string;
      readonly prompt?: WebuiAccountLoginPromptView;
    }
  | {
      readonly state: "authenticated";
      readonly attemptId?: string;
      readonly accountRef?: string;
      readonly activated?: boolean;
    }
  | {
      readonly state: "error";
      readonly attemptId?: string;
      readonly intent?: WebuiAccountLoginIntent;
      readonly accountRef?: string;
      readonly error: string;
      readonly reasonCode?: string;
    };

export type WebuiSignOutScope = "local" | "remote";

export interface WebuiSignOutRequest {
  readonly accountRef: string;
  readonly expectedRevision: number;
  /**
   * `local` removes only this WebUI's authorization (for a shared CLI slot it
   * detaches the WebUI entry while leaving the CLI login untouched);
   * `remote` also revokes the authorization, which for a shared CLI slot ends
   * the CLI login too.
   */
  readonly scope: WebuiSignOutScope;
}

export interface WebuiSignOutResult {
  readonly success: true;
  readonly accountRef: string;
  readonly scope: WebuiSignOutScope;
  readonly slotKind: "webui" | "shared";
  readonly revocation: "revoked" | "failed" | "skipped";
  readonly snapshot: WebuiAccountSnapshot;
}

/** The account-scoped target fields account reads/writes accept. Absent
 *  `accountRef` means the current active account for legacy callers. */
export interface WebuiAccountTargetRequest {
  readonly accountRef?: string;
  readonly expectedRevision?: number;
}

/** Structured reasons carried on `runtime_rejected` errors (`reasonCode`). */
export type WebuiAccountErrorReasonCode =
  | "ACTIVE_ACCOUNT_CHANGED"
  | "ACCOUNT_UNAVAILABLE"
  | "IDENTITY_UNVERIFIED"
  | "IDENTITY_MISMATCH"
  | "REAUTH_REQUIRED"
  | "AUTHORIZATION_CHANGED"
  | "MODEL_SOURCE_UNAVAILABLE";
