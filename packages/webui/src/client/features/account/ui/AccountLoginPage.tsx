// AccountLoginPage — the browser's account selection and first sign-in page.
//
// The visual language is the approved morning-mist account page: a soft wave
// field, the confirmed octopus hero, avatar tiles for switching accounts, and
// an extra-authorization card for Codex. The page owns no authorization of its
// own: every state and command comes from the existing account, settings and
// models owners.

import { useEffect, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { IconCheck, IconCopy, IconExternalLink, IconTerminal2 } from "@tabler/icons-react";

import { WebuiPage } from "../../../ui/page.js";
import { WebuiButton } from "../../../ui/button.js";
import { WebuiDialog } from "../../../ui/dialog.js";
import { WebuiSpinner } from "../../../ui/feedback.js";
import { useWebuiBrowserCapabilities } from "../../../bindings/browser-capabilities.js";
import {
  useWebuiModelsWorkflows,
  useWebuiSettingsWorkflows,
} from "../../../bindings/use-query-state.js";
import {
  useWebuiAccountWorkflows,
  useWebuiAccountWorkflowsState,
} from "../bindings/use-account-workflows.public.js";
import { deriveWebuiAccountLoginPagePhase } from "../application/login-page-phase.js";
import type {
  WebuiAccountView,
  WebuiSignOutScope,
} from "../contracts/account-directory.js";
import { recordOf, textOf } from "../../../contracts/value-readers.js";
import { webuiAccountLegalLinks } from "../../../../shared/account-legal-links.js";
import type { WebuiAccountScope } from "../../../../shared/account-legal-links.js";
import { useDialogLayer } from "../../../ui/overlay-listeners.js";
import { useWebuiToastError, useWebuiToastSuccess } from "../../../ui/toast.js";

/** The copy this page shows. */
const COPY = {
  welcomeTitle: "欢迎使用 MiniMax Code",
  welcomeSubtitle: "登录后，开始你的第一个项目",
  selectTitle: "选择账号",
  selectSubtitle: "点击头像切换账号，新会话默认使用所选账号",
  waitingSubtitle: "请继续在浏览器中登录",
  returnWorkspace: "返回工作区",
  accountsTitle: "MiniMax 账号",
  manageAccounts: "管理账号",
  extraTitle: "额外授权",
  signIn: "登录 MiniMax",
  openingBrowser: "正在打开浏览器...",
  waitingAuthorization: "在浏览器中继续",
  cancelLogin: "取消登录",
  browserNotOpened: "浏览器没打开？",
  copyLoginLink: "复制登录链接",
  openLoginLink: "打开授权页面",
  openCodexLink: "打开 Codex 授权页面",
  linkCopied: "已复制",
  copyLinkFailed: "复制链接失败，请重试。",
  agreePrefix: "登录即表示你同意",
  termsOfService: "服务条款",
  and: "和",
  privacyPolicy: "隐私政策",
  openBrowserFailed: "打开浏览器失败，请稍后重试",
  signedIn: "已登录。切换账号会先退出当前账号，再开始新的登录。",
  switchAccount: "切换账号",
  addAccount: "添加账号",
  reauth: "重新授权",
  signOut: "退出",
  signOutLocal: "仅从 WebUI 移除",
  signOutRemote: "撤销授权并退出",
  signOutRemoteHint: "撤销授权可能同时退出命令行共享登录；只从 WebUI 移除不会改动命令行凭据。",
  cancel: "取消",
  statusReady: "可用",
  statusReauth: "需要重新授权",
  statusUnverified: "待验证",
  active: "当前",
  switching: "正在切换…",
  added: "已登录：账号已添加。",
  reauthorized: "已登录：授权已更新。",
  alreadySignedIn: "已登录",
  noAccounts: "还没有账号",
  deviceCode: "设备码",
  codexConnected: "已连接",
  codexConnectedHint: "切换 MiniMax 账号时保持连接",
  codexDisconnectedHint: "连接后可在模型选择器中使用 Codex",
  codexDeviceHint: "浏览器未自动打开，可复制链接继续授权。",
  codexPendingHint: "请继续在浏览器中完成 Codex 授权",
  codexConnect: "连接 Codex",
  codexDeviceCode: "设备码登录",
  codexRefreshModels: "获取模型列表",
  codexRefreshingModels: "正在刷新…",
  codexStarting: "正在连接…",
  codexWaiting: "等待授权",
  codexUnavailable: "当前版本未启用 Codex 授权。",
  copyCodexLink: "复制链接",
} as const;

const ACCOUNT_STATUS_LABEL: Record<WebuiAccountView["status"], string> = {
  ready: COPY.statusReady,
  reauth: COPY.statusReauth,
  unverified: COPY.statusUnverified,
};

// The wave field is the prototype's deterministic geometry: 62 hairline paths
// fanning from the lower left to the lower right. It is decoration, so it is
// hidden from assistive technology and carries no state.
const WAVE_PATHS = Array.from(
  { length: 62 },
  (_, index) =>
    `M-60 ${454 + index * 6} C300 ${550 + index * 7} 300 ${900 - index * 3} 745 ${765 + index} S1190 ${390 + index * 8} 1500 ${594 - index * 3}`,
);

const BRAND_MARK = (
  <svg width="30" height="26" viewBox="0 0 32 28" aria-hidden="true">
    <path
      d="M3 21V8l5-4h21v16l-5 4H3z"
      stroke="currentColor"
      strokeWidth="3.4"
      fill="none"
      strokeLinejoin="round"
    />
    <path stroke="currentColor" strokeWidth="3.6" d="M11 15v9m9-9v9" />
  </svg>
);

type CopyState = { readonly source: "minimax" | "codex"; readonly state: "success" | "error" };

interface CodexPendingLogin {
  readonly loginId?: string;
  readonly method?: string;
  readonly authUrl?: string;
  readonly deviceCode?: {
    readonly userCode: string;
    readonly verificationUri: string;
    readonly expiresAt?: number;
  };
}

function AccountAvatar({
  account,
  compact = false,
}: {
  readonly account: WebuiAccountView;
  readonly compact?: boolean;
}): ReactElement {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [account.avatarUrl]);
  const initial = Array.from(account.displayName.trim())[0]?.toUpperCase() || "M";
  return (
    <span
      className={`webui-account-avatar${compact ? " webui-account-avatar--compact" : ""}`}
      aria-hidden="true"
    >
      {account.avatarUrl && !failed ? (
        <img
          src={account.avatarUrl}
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

/** How the page was opened. */
export type WebuiAccountLoginPageMode =
  /** Sign in. An account that is already signed in is offered the switch. */
  | "sign-in"
  /** Sign the current account out first, then sign another one in. */
  | "switch";

export function AccountLoginPage({
  open,
  mode,
  scope,
  onClose,
  onAuthenticated,
}: {
  readonly open: boolean;
  readonly mode: WebuiAccountLoginPageMode;
  /** The account scope, so the legal notice names the account's own documents. */
  readonly scope?: WebuiAccountScope;
  readonly onClose: () => void;
  /** Fires once per transition into the authenticated state. */
  readonly onAuthenticated?: () => void;
}): ReactElement | null {
  const { dom } = useWebuiBrowserCapabilities();
  const workflows = useWebuiAccountWorkflows();
  const settings = useWebuiSettingsWorkflows();
  const modelsWorkflows = useWebuiModelsWorkflows();
  const snapshot = useWebuiAccountWorkflowsState();
  const view = snapshot.login.view;
  const phase = deriveWebuiAccountLoginPagePhase(view);
  const directory = snapshot.directory;
  const canManageAccounts = workflows?.canManageAccounts === true;
  const accounts = directory.snapshot?.accounts ?? [];
  const activeRef = directory.snapshot?.activeRef;
  const [pendingSignOut, setPendingSignOut] = useState<{
    readonly accountRef: string;
    readonly displayName: string;
  } | undefined>(undefined);
  const [manageOpen, setManageOpen] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState<CopyState | undefined>(undefined);
  const [browserError, setBrowserError] = useState<string | undefined>(undefined);
  const [localCodexLogin, setLocalCodexLogin] = useState<CodexPendingLogin | undefined>(undefined);
  const [codexStarting, setCodexStarting] = useState<"browser" | "device_code" | undefined>(undefined);
  const [localCodexError, setLocalCodexError] = useState<string | undefined>(undefined);
  const [refreshCodexBusy, setRefreshCodexBusy] = useState(false);
  const [dialogLayer, setDialogLayer] = useState<HTMLDivElement | null>(null);
  const loginBusy = phase.kind === "opening" || phase.kind === "awaiting";

  const codexStatusRecord = recordOf(snapshot.codexOAuth.value);
  const codexState = textOf(codexStatusRecord.state);
  const codexStatusError =
    snapshot.codexOAuth.status === "error"
      ? snapshot.codexOAuth.error
      : codexState === "failed"
        ? textOf(codexStatusRecord.error) || "Codex 授权失败，请重试。"
        : undefined;
  const codexConnected = codexState === "connected";
  const codexUnavailable = codexState === "hidden";
  const codexLoading =
    snapshot.codexOAuth.status === "idle" || snapshot.codexOAuth.status === "loading";
  const codexError = localCodexError ?? codexStatusError;
  const statusDevice = recordOf(codexStatusRecord.deviceCode);
  const statusUserCode = textOf(statusDevice.userCode);
  const statusVerificationUri = textOf(statusDevice.verificationUri);
  const pendingUserCode =
    localCodexLogin?.deviceCode?.userCode || statusUserCode;
  const pendingVerificationUri =
    localCodexLogin?.deviceCode?.verificationUri || statusVerificationUri;
  const pendingAuthUrl = localCodexLogin?.authUrl || textOf(codexStatusRecord.authUrl);
  const pendingLoginId = localCodexLogin?.loginId || textOf(codexStatusRecord.loginId);
  const pendingCodexMethod =
    localCodexLogin?.method || textOf(codexStatusRecord.method);
  const codexPending = !codexConnected && (localCodexLogin !== undefined || codexState === "pending");
  const codexLink = pendingAuthUrl || pendingVerificationUri;
  const codexCopied = copyFeedback?.source === "codex" && copyFeedback.state === "success";
  const minimaxCopied = copyFeedback?.source === "minimax" && copyFeedback.state === "success";

  useWebuiToastSuccess(copyFeedback?.state === "success" ? COPY.linkCopied : undefined, {
    testId: "account-login-copy-success",
  });
  useWebuiToastError(copyFeedback?.state === "error" ? COPY.copyLinkFailed : undefined, {
    testId: "account-login-copy-error",
  });
  useWebuiToastError(phase.kind === "error" ? phase.error : undefined, {
    testId: "account-login-error",
  });
  useWebuiToastError(browserError, { testId: "account-login-browser-error" });
  useWebuiToastError(codexError, { testId: "account-codex-error" });
  useWebuiToastError(open ? directory.actionError ?? directory.error : undefined, {
    testId: "account-directory-error",
  });

  const reservedTab = useRef<Window | null>(null);
  const authenticatedAt = snapshot.login.authenticatedAt;
  const notifiedRef = useRef<number | undefined>(undefined);

  const layerId = useDialogLayer({
    id: "account-login-page",
    active: open,
    dismissible: true,
    onClose,
  });

  useEffect(() => {
    if (!open) {
      setManageOpen(false);
      setPendingSignOut(undefined);
      return;
    }
    setCopyFeedback(undefined);
    setBrowserError(undefined);
    setPendingSignOut(undefined);
    setManageOpen(false);
    setLocalCodexLogin(undefined);
    setCodexStarting(undefined);
    setLocalCodexError(undefined);
    setRefreshCodexBusy(false);
    workflows?.clearDirectoryActionError();
    void workflows?.loadCodexOAuthStatus();
    if (canManageAccounts) {
      // The account page is the directory's surface: refresh the snapshot on
      // open so a change made in another tab or by the CLI is visible.
      void workflows?.loadAccounts();
      void workflows?.loadLoginStatus();
      return;
    }
    if (mode === "switch") {
      void workflows?.signOutAccount();
      return;
    }
    void workflows?.loadLoginStatus();
  }, [open, mode, workflows, canManageAccounts]);

  useEffect(() => {
    if (authenticatedAt === undefined) return;
    if (notifiedRef.current === authenticatedAt) return;
    notifiedRef.current = authenticatedAt;
    onAuthenticated?.();
  }, [authenticatedAt, onAuthenticated]);

  useEffect(() => {
    if (phase.kind !== "awaiting") return;
    const tab = reservedTab.current;
    if (!tab) return;
    reservedTab.current = null;
    try {
      tab.location.href = phase.verificationUri;
    } catch {
      setBrowserError(COPY.openBrowserFailed);
    }
  }, [phase]);

  useEffect(() => {
    if (view === undefined) return;
    if (phase.kind !== "error" && phase.kind !== "signed-out") return;
    const tab = reservedTab.current;
    if (!tab) return;
    reservedTab.current = null;
    tab.close();
  }, [phase, view]);

  useEffect(() => {
    if (codexConnected || codexState === "failed") {
      if (codexConnected) setLocalCodexError(undefined);
      setLocalCodexLogin(undefined);
      setCodexStarting(undefined);
    }
  }, [codexConnected, codexState]);

  // The owner owns the timer: this surface only asks for a polling interest
  // while a Codex login is pending, and releases it on unmount.
  useEffect(() => {
    if (!open || !codexPending || !workflows) return;
    return workflows.acquireCodexOAuthPolling();
  }, [open, codexPending, workflows]);

  const startLogin = (intent?: "add" | "reauth", accountRef?: string) => {
    setBrowserError(undefined);
    setCopyFeedback(undefined);
    const tab = window.open("", "_blank");
    if (!tab) {
      setBrowserError(COPY.openBrowserFailed);
    } else {
      reservedTab.current = tab;
    }
    if (intent !== undefined || accountRef !== undefined) {
      void workflows?.beginLogin({
        ...(intent !== undefined ? { intent } : {}),
        ...(accountRef !== undefined ? { accountRef } : {}),
      });
    } else {
      void workflows?.beginLogin();
    }
  };

  const signIn = () => startLogin();

  const signOut = (accountRef: string, outScope: WebuiSignOutScope) => {
    setPendingSignOut(undefined);
    setManageOpen(false);
    void workflows?.signOutAccountFor(accountRef, outScope);
  };

  const cancel = () => {
    const tab = reservedTab.current;
    reservedTab.current = null;
    tab?.close();
    void workflows?.cancelLogin();
  };

  const copyLink = async () => {
    if (phase.kind !== "awaiting") return;
    try {
      await navigator.clipboard.writeText(phase.verificationUri);
      setCopyFeedback({ source: "minimax", state: "success" });
    } catch {
      setCopyFeedback({ source: "minimax", state: "error" });
    }
  };

  const copyCodexLink = async () => {
    if (!codexLink) return;
    try {
      await navigator.clipboard.writeText(codexLink);
      setCopyFeedback({ source: "codex", state: "success" });
    } catch {
      setCopyFeedback({ source: "codex", state: "error" });
    }
  };

  const startCodex = async (method: "browser" | "device_code") => {
    if (!settings?.canStartCodexOAuth) {
      setLocalCodexError("当前运行时不支持 Codex 授权。");
      return;
    }
    const popup =
      method === "browser" && typeof window !== "undefined"
        ? window.open("", "_blank")
        : null;
    setLocalCodexError(undefined);
    setCopyFeedback(undefined);
    setCodexStarting(method);
    try {
      const result = recordOf(await settings.startCodexOAuth({ method }));
      const resultState = textOf(result.state);
      const loginId = textOf(result.loginId);
      const authUrl = textOf(result.authUrl);
      const device = recordOf(result.deviceCode);
      const userCode = textOf(device.userCode);
      const verificationUri = textOf(device.verificationUri);
      const deviceExpiresAt =
        typeof device.expiresAt === "number" ? device.expiresAt : undefined;
      if (resultState === "connected") {
        popup?.close();
        setLocalCodexLogin(undefined);
        void workflows?.loadCodexOAuthStatus();
        return;
      }
      if (resultState === "failed") {
        popup?.close();
        setLocalCodexError(textOf(result.error) || "Codex 授权失败，请重试。");
        return;
      }
      if (loginId || authUrl || (userCode && verificationUri)) {
        setLocalCodexLogin({
          ...(loginId ? { loginId } : {}),
          method,
          ...(authUrl ? { authUrl } : {}),
          ...(userCode && verificationUri
            ? {
                deviceCode: {
                  userCode,
                  verificationUri,
                  ...(deviceExpiresAt !== undefined ? { expiresAt: deviceExpiresAt } : {}),
                },
              }
            : {}),
        });
      }
      if (method === "browser") {
        if (authUrl && popup) popup.location.replace(authUrl);
        else if (popup && !authUrl) popup.close();
      } else {
        popup?.close();
      }
      if (resultState === "pending" && !loginId) {
        void workflows?.loadCodexOAuthStatus();
      }
    } catch (error) {
      popup?.close();
      setLocalCodexError(error instanceof Error ? error.message : String(error));
    } finally {
      setCodexStarting(undefined);
    }
  };

  const cancelCodex = async () => {
    if (!pendingLoginId || !settings) return;
    setLocalCodexError(undefined);
    try {
      await settings.cancelCodexOAuth(pendingLoginId);
      setLocalCodexLogin(undefined);
      void workflows?.loadCodexOAuthStatus();
    } catch (error) {
      setLocalCodexError(error instanceof Error ? error.message : String(error));
    }
  };

  const refreshCodexModels = async () => {
    if (!modelsWorkflows?.refreshModels) return;
    setLocalCodexError(undefined);
    setRefreshCodexBusy(true);
    try {
      await modelsWorkflows.refreshModels();
    } catch (error) {
      setLocalCodexError(error instanceof Error ? error.message : String(error));
    } finally {
      setRefreshCodexBusy(false);
    }
  };

  const links = webuiAccountLegalLinks(scope);
  const portalTarget = dom.portalTarget();
  if (!portalTarget) return null;

  const hasAccounts = canManageAccounts && accounts.length > 0;
  const title = hasAccounts ? COPY.selectTitle : COPY.welcomeTitle;
  const subtitle = hasAccounts
    ? COPY.selectSubtitle
    : loginBusy
      ? COPY.waitingSubtitle
      : COPY.welcomeSubtitle;
  const authenticatedStatus =
    snapshot.login.intent === "reauth"
      ? COPY.reauthorized
      : snapshot.login.intent === "add"
        ? COPY.added
        : COPY.alreadySignedIn;

  const renderLoginProgress = (): ReactElement => (
    <div className="webui-account-progress" data-testid="account-login-progress">
      <div className="webui-account-progress-head">
        <WebuiSpinner size="compact" />
        <span>
          {phase.kind === "opening"
            ? COPY.openingBrowser
            : COPY.waitingAuthorization}
        </span>
      </div>
      {phase.kind === "awaiting" && phase.userCode ? (
        <div className="webui-account-device-code">
          <span>{COPY.deviceCode}</span>
          <code data-testid="account-login-user-code">{phase.userCode}</code>
        </div>
      ) : null}
      {phase.kind === "awaiting" ? (
        <div className="webui-account-progress-links">
          <a
            className="webui-account-link-button"
            href={phase.verificationUri}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="account-login-open-link"
          >
            {COPY.openLoginLink}
            <IconExternalLink aria-hidden="true" size={13} stroke={1.8} />
          </a>
          <span>{COPY.browserNotOpened}</span>
          <WebuiButton
            variant="outline-secondary"
            size="inline"
            className="webui-account-copy-link"
            data-testid="account-login-copy-link"
            onClick={() => {
              void copyLink();
            }}
          >
            <IconCopy size={14} aria-hidden="true" />
            <span>{minimaxCopied ? COPY.linkCopied : COPY.copyLoginLink}</span>
          </WebuiButton>
        </div>
      ) : null}
      <WebuiButton
        variant="secondary"
        size="pill"
        className="webui-account-cancel"
        data-testid="account-login-cancel"
        onClick={cancel}
      >
        {COPY.cancelLogin}
      </WebuiButton>
    </div>
  );

  const renderCodexCard = (): ReactElement => (
    <section
      className="webui-account-extra"
      data-testid="account-extra-auth"
      aria-labelledby="webui-account-extra-title"
    >
      <div className="webui-account-section-head">
        <span id="webui-account-extra-title">{COPY.extraTitle}</span>
      </div>
      <div
        className="webui-account-codex-card"
        data-testid="account-codex-card"
        data-codex-state={codexConnected ? "connected" : codexPending ? "pending" : codexUnavailable ? "hidden" : "disconnected"}
      >
        <div className="webui-account-codex-main">
          <span className="webui-account-codex-mark" aria-hidden="true">
            <IconTerminal2 size={21} stroke={1.8} />
          </span>
          <div className="webui-account-codex-copy">
            <div className="webui-account-codex-title">
              <b>Codex</b>
              {codexConnected ? (
                <span className="webui-account-codex-state" data-testid="account-codex-status">
                  <span className="webui-account-codex-dot" aria-hidden="true" />
                  {COPY.codexConnected}
                </span>
              ) : codexPending ? (
                <span className="webui-account-codex-state" data-testid="account-codex-status">
                  {COPY.codexWaiting}
                </span>
              ) : null}
            </div>
            <small>
              {codexConnected
                ? COPY.codexConnectedHint
                : codexUnavailable
                  ? COPY.codexUnavailable
                  : COPY.codexDisconnectedHint}
            </small>
          </div>
          <div className="webui-account-codex-actions">
            {codexConnected ? (
              <WebuiButton
                variant="secondary"
                size="regular"
                className="webui-account-codex-action"
                data-testid="account-codex-refresh"
                loading={refreshCodexBusy}
                loadingLabel={COPY.codexRefreshingModels}
                disabled={
                  refreshCodexBusy ||
                  modelsWorkflows?.canManageProviders === false ||
                  !modelsWorkflows?.refreshModels
                }
                onClick={() => {
                  void refreshCodexModels();
                }}
              >
                {COPY.codexRefreshModels}
              </WebuiButton>
            ) : codexPending ? (
              <WebuiButton
                variant="secondary"
                size="regular"
                className="webui-account-codex-action"
                data-testid="account-codex-cancel"
                disabled={!pendingLoginId || !settings}
                onClick={() => {
                  void cancelCodex();
                }}
              >
                {COPY.cancel}
              </WebuiButton>
            ) : (
              <>
                <WebuiButton
                  variant="primary"
                  size="regular"
                  className="webui-account-codex-action"
                  data-testid="account-codex-connect"
                  loading={codexStarting === "browser"}
                  loadingLabel={COPY.codexStarting}
                  disabled={
                    codexUnavailable ||
                    codexLoading ||
                    codexStarting !== undefined ||
                    !settings?.canStartCodexOAuth
                  }
                  onClick={() => {
                    void startCodex("browser");
                  }}
                >
                  {COPY.codexConnect}
                  <IconExternalLink aria-hidden="true" size={14} stroke={1.8} />
                </WebuiButton>
                <WebuiButton
                  variant="plain"
                  size="inline"
                  className="webui-account-codex-device"
                  data-testid="account-codex-device-code"
                  loading={codexStarting === "device_code"}
                  loadingLabel={COPY.codexStarting}
                  disabled={
                    codexUnavailable ||
                    codexLoading ||
                    codexStarting !== undefined ||
                    !settings?.canStartCodexOAuth
                  }
                  onClick={() => {
                    void startCodex("device_code");
                  }}
                >
                  {COPY.codexDeviceCode}
                </WebuiButton>
              </>
            )}
          </div>
        </div>
        {codexPending ? (
          <div className="webui-account-codex-pending" data-testid="account-codex-pending">
            {pendingUserCode ? (
              <div className="webui-account-device-code">
                <span>{COPY.deviceCode}</span>
                <code data-testid="account-codex-user-code">{pendingUserCode}</code>
              </div>
            ) : null}
            <p className="webui-account-codex-hint">
              {pendingCodexMethod === "device_code"
                ? "在浏览器中输入设备码完成授权。"
                : COPY.codexPendingHint}
            </p>
            {codexLink ? (
              <div className="webui-account-progress-links">
                <a
                  className="webui-account-link-button"
                  href={codexLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="account-codex-open-link"
                >
                  {COPY.openCodexLink}
                  <IconExternalLink aria-hidden="true" size={13} stroke={1.8} />
                </a>
                <WebuiButton
                  variant="outline-secondary"
                  size="inline"
                  className="webui-account-copy-link"
                  data-testid="account-codex-copy-link"
                  onClick={() => {
                    void copyCodexLink();
                  }}
                >
                  <IconCopy size={14} aria-hidden="true" />
                  <span>{codexCopied ? COPY.linkCopied : COPY.copyCodexLink}</span>
                </WebuiButton>
              </div>
            ) : null}
          </div>
        ) : null}
        {codexError ? (
          <p className="webui-account-codex-error" data-testid="account-codex-error-text">
            {codexError}
          </p>
        ) : null}
      </div>
    </section>
  );

  const renderLegal = (): ReactElement => (
    <div className="webui-account-legal">
      <span>{COPY.agreePrefix}</span>
      {links ? (
        <a
          href={links.termsUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="account-login-terms"
        >
          {COPY.termsOfService}
        </a>
      ) : null}
      <span>{COPY.and}</span>
      {links ? (
        <a
          href={links.privacyUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="account-login-privacy"
        >
          {COPY.privacyPolicy}
        </a>
      ) : null}
    </div>
  );

  const renderWelcome = (): ReactElement => (
    <div className="webui-account-welcome">
      {!canManageAccounts && phase.kind === "authenticated" ? (
        <>
          <p className="webui-account-status-line" data-testid="account-login-status">
            {COPY.signedIn}
          </p>
          <WebuiButton
            variant="primary"
            size="pill"
            className="webui-account-cta"
            data-testid="account-login-switch"
            onClick={() => {
              void workflows?.switchAccount();
            }}
          >
            {COPY.switchAccount}
          </WebuiButton>
        </>
      ) : canManageAccounts && phase.kind === "authenticated" ? (
        <>
          <p className="webui-account-status-line" data-testid="account-login-status">
            {authenticatedStatus}
          </p>
          <WebuiButton
            variant="primary"
            size="pill"
            className="webui-account-cta"
            data-testid="account-login-sign-in"
            onClick={() => startLogin("add")}
          >
            {COPY.addAccount}
          </WebuiButton>
        </>
      ) : loginBusy ? (
        renderLoginProgress()
      ) : (
        <WebuiButton
          variant="primary"
          size="pill"
          className="webui-account-cta"
          data-testid="account-login-sign-in"
          onClick={canManageAccounts ? () => startLogin("add") : signIn}
          disabled={view === undefined && !canManageAccounts}
        >
          {canManageAccounts ? COPY.signIn : COPY.signIn}
          <span aria-hidden="true">→</span>
        </WebuiButton>
      )}
      {renderLegal()}
    </div>
  );

  const renderAccounts = (): ReactElement => (
    <>
      <section className="webui-account-section" data-testid="account-directory">
        <div className="webui-account-section-head">
          <span>{COPY.accountsTitle}</span>
          <WebuiButton
            variant="plain"
            size="compact"
            className="webui-account-manage"
            data-testid="account-directory-manage"
            disabled={loginBusy}
            onClick={() => {
              workflows?.clearDirectoryActionError();
              setManageOpen(true);
            }}
          >
            {COPY.manageAccounts}
          </WebuiButton>
        </div>
        <div
          className={`webui-account-people${accounts.length > 3 ? " is-many" : ""}${accounts.length > 8 ? " is-dense" : ""}`}
        >
          {accounts.map((account) => {
            const active = account.accountRef === activeRef;
            const switching = directory.switchingRef === account.accountRef;
            const signingOut = directory.signingOutRef === account.accountRef;
            const statusLabel = ACCOUNT_STATUS_LABEL[account.status];
            return (
              <div
                key={account.accountRef}
                className="webui-account-person-wrap"
                data-testid="account-directory-row"
                data-account-ref={account.accountRef}
                data-account-status={account.status}
                data-account-active={active ? "true" : "false"}
              >
                <WebuiButton
                  variant="plain"
                  size="regular"
                  className={`webui-account-person${active ? " is-active" : ""}${account.status !== "ready" ? " is-attention" : ""}`}
                  data-testid="account-directory-switch"
                  aria-pressed={active}
                  aria-label={`${account.displayName}${active ? `（${COPY.active}）` : ""}${account.status !== "ready" ? `（${statusLabel}）` : ""}`}
                  loading={switching}
                  loadingLabel={COPY.switching}
                  disabled={loginBusy || switching || signingOut}
                  onClick={() => {
                    workflows?.clearDirectoryActionError();
                    if (account.status !== "ready") {
                      startLogin("reauth", account.accountRef);
                    } else if (!active) {
                      void workflows?.switchToAccount(account.accountRef);
                    }
                  }}
                >
                  <span className="webui-account-avatar-wrap">
                    <AccountAvatar account={account} />
                    {active ? (
                      <span className="webui-account-check" aria-hidden="true">
                        <IconCheck size={13} stroke={2.6} />
                      </span>
                    ) : null}
                  </span>
                  <span className="webui-account-name">{account.displayName}</span>
                  <span className="sr-only">
                    {active ? COPY.active : ""} {statusLabel}
                  </span>
                  {account.status !== "ready" ? (
                    <span className="webui-account-person-status">{statusLabel}</span>
                  ) : null}
                </WebuiButton>
              </div>
            );
          })}
          <div className="webui-account-person-wrap webui-account-person-wrap--add">
            <WebuiButton
              variant="plain"
              size="regular"
              className="webui-account-person webui-account-person--add"
              data-testid="account-login-sign-in"
              data-webui-account-add="true"
              disabled={loginBusy}
              onClick={() => startLogin("add")}
            >
              <span className="webui-account-avatar webui-account-avatar--plus" aria-hidden="true">
                +
              </span>
              <span className="webui-account-name">{COPY.addAccount}</span>
            </WebuiButton>
          </div>
        </div>
      </section>
      {loginBusy ? renderLoginProgress() : null}
    </>
  );

  const page = (
    <div
      className={`webui-account-page${hasAccounts ? " is-full" : ""}`}
      data-testid="account-login-page"
      data-webui-account-login-phase={phase.kind}
    >
      <svg
        className="webui-account-waves"
        viewBox="0 0 1400 840"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="webui-account-wave-gradient" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" className="webui-account-wave-stop-start" />
            <stop offset=".52" className="webui-account-wave-stop-mid" />
            <stop offset="1" className="webui-account-wave-stop-end" />
          </linearGradient>
        </defs>
        {WAVE_PATHS.map((path, index) => (
          <path key={index} d={path} stroke="url(#webui-account-wave-gradient)" />
        ))}
      </svg>
      <header className="webui-account-header">
        <div className="webui-account-brand">
          {BRAND_MARK}
          <span>
            MiniMax <span>Code</span>
          </span>
        </div>
        <WebuiButton
          variant="plain"
          size="inline"
          className="webui-account-back"
          data-testid="account-login-back"
          onClick={onClose}
        >
          {COPY.returnWorkspace}
          <IconExternalLink aria-hidden="true" size={13} stroke={1.7} />
        </WebuiButton>
      </header>
      <main className="webui-account-main">
        <div className="webui-account-hero" data-testid="account-login-hero">
          <img
            src="/assets/img/minimax-octopus-account.png"
            alt=""
            aria-hidden="true"
          />
        </div>
        <h1>{title}</h1>
        <p className="webui-account-subtitle" data-testid="account-login-subtitle">
          {subtitle}
        </p>
        {phase.kind === "authenticated" && hasAccounts ? (
          <p className="webui-account-status-line" data-testid="account-login-status">
            {authenticatedStatus}
          </p>
        ) : null}
        {canManageAccounts && directory.snapshot === undefined ? (
          <p
            className="webui-account-directory-status"
            data-testid={directory.status === "error" ? "account-directory-error" : "account-directory-loading"}
          >
            {directory.status === "error"
              ? directory.error ?? "无法读取账号列表"
              : "正在读取账号…"}
          </p>
        ) : null}
        {canManageAccounts && directory.snapshot !== undefined && accounts.length === 0 && !loginBusy && phase.kind !== "authenticated" ? (
          <p className="webui-account-directory-empty" data-testid="account-directory-empty">
            {COPY.noAccounts}
          </p>
        ) : null}
        {hasAccounts ? renderAccounts() : renderWelcome()}
        <div
          className={`webui-account-extra-slot${accounts.length > 3 ? " is-compact" : ""}`}
        >
          {renderCodexCard()}
        </div>
      </main>
      <WebuiDialog
        open={manageOpen}
        onClose={() => {
          setManageOpen(false);
          setPendingSignOut(undefined);
        }}
        portalTarget={dialogLayer ?? portalTarget}
        parentLayerId={layerId}
        title={pendingSignOut ? `退出 ${pendingSignOut.displayName}？` : COPY.manageAccounts}
        description={pendingSignOut ? COPY.signOutRemoteHint : undefined}
        width="compact"
        testId="account-manage-dialog"
        dismissOnEscape
        dismissOnBackdrop
      >
        {pendingSignOut ? (
          <div
            className="webui-account-signout-confirm"
            data-testid="account-directory-signout-confirm"
          >
            <div className="webui-account-signout-actions">
              <WebuiButton
                variant="outline-secondary"
                size="regular"
                data-testid="account-signout-local"
                onClick={() => signOut(pendingSignOut.accountRef, "local")}
              >
                {COPY.signOutLocal}
              </WebuiButton>
              <WebuiButton
                variant="outline-secondary"
                size="regular"
                data-testid="account-signout-remote"
                onClick={() => signOut(pendingSignOut.accountRef, "remote")}
              >
                {COPY.signOutRemote}
              </WebuiButton>
              <WebuiButton
                variant="plain"
                size="inline"
                data-testid="account-signout-cancel"
                onClick={() => setPendingSignOut(undefined)}
              >
                {COPY.cancel}
              </WebuiButton>
            </div>
          </div>
        ) : (
          <div className="webui-account-manage-list">
            {accounts.length === 0 ? (
              <p className="webui-account-manage-empty">{COPY.noAccounts}</p>
            ) : null}
            {accounts.map((account) => {
              const active = account.accountRef === activeRef;
              const switching = directory.switchingRef === account.accountRef;
              const signingOut = directory.signingOutRef === account.accountRef;
              return (
                <div
                  key={account.accountRef}
                  className="webui-account-manage-row"
                  data-testid="account-directory-row"
                  data-account-ref={account.accountRef}
                  data-account-status={account.status}
                  data-account-active={active ? "true" : "false"}
                >
                  <AccountAvatar account={account} compact />
                  <div className="webui-account-manage-copy">
                    <span className="webui-account-manage-name">
                      {account.displayName}
                      {active ? <small>{COPY.active}</small> : null}
                    </span>
                    <span className="webui-account-manage-status">
                      {ACCOUNT_STATUS_LABEL[account.status]}
                    </span>
                  </div>
                  <div className="webui-account-manage-actions">
                    {account.status === "ready" ? (
                      <WebuiButton
                        variant="outline-secondary"
                        size="inline"
                        data-testid="account-directory-switch"
                        loading={switching}
                        loadingLabel={COPY.switching}
                        disabled={loginBusy || switching || signingOut}
                        onClick={() => {
                          setManageOpen(false);
                          if (!active) void workflows?.switchToAccount(account.accountRef);
                        }}
                      >
                        {active ? COPY.active : COPY.switchAccount}
                      </WebuiButton>
                    ) : null}
                    <WebuiButton
                      variant="outline-secondary"
                      size="inline"
                      data-testid="account-directory-reauth"
                      disabled={loginBusy || switching || signingOut}
                      onClick={() => {
                        setManageOpen(false);
                        startLogin("reauth", account.accountRef);
                      }}
                    >
                      {COPY.reauth}
                    </WebuiButton>
                    <WebuiButton
                      variant="outline-secondary"
                      size="inline"
                      data-testid="account-directory-signout"
                      loading={signingOut}
                      loadingLabel={COPY.signOut}
                      disabled={loginBusy || switching || signingOut}
                      onClick={() =>
                        setPendingSignOut({
                          accountRef: account.accountRef,
                          displayName: account.displayName,
                        })
                      }
                    >
                      {COPY.signOut}
                    </WebuiButton>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </WebuiDialog>
      <div
        ref={setDialogLayer}
        className="webui-account-dialog-layer"
        data-webui-account-dialog-layer="true"
      />
    </div>
  );

  return createPortal(
    <WebuiPage
      as="div"
      kind="dialog"
      present={open}
      motion={{ kind: "surface", state: "enter", direction: "none" }}
      className="webui-account-login-page-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="账号"
      data-overlay-layer={layerId}
      data-testid="account-login-page-overlay"
    >
      {page}
    </WebuiPage>,
    portalTarget,
  );
}
