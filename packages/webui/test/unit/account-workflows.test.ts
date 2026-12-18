// Unit tests for the account workflow owner.
//
// The owner is framework-free, so these run the real decision logic the user
// menu, the login dialog and the settings dialog delegate to: that the login
// poll has exactly one owner and stops when the flow is cancelled, abandoned
// or authenticated, and that a superseded account answer is dropped rather
// than applied over a newer one.

import { afterEach, describe, expect, it, vi } from "vitest";

import { createWebuiAccountWorkflows } from "../../src/client/features/account/application/account-workflows.js";
import type { WebuiAccountLoginView } from "../../src/shared/contracts/account.js";

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const pending: WebuiAccountLoginView = { state: "pending", attemptId: "attempt-1", intent: "add" };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe("B01 login attempt publication", () => {
  it.each(["cancel", "close", "dispose", "new attempt"])("does not restart polling when begin completes after %s", async (action) => {
    vi.useFakeTimers();
    const begin = deferred<WebuiAccountLoginView>();
    let calls = 0;
    const workflows = createWebuiAccountWorkflows({ port: {
      beginAccountLogin: () => ++calls === 1 ? begin.promise : Promise.resolve({ state: "error", error: "new" }),
      getAccountLoginStatus: async () => pending,
    } });
    const first = workflows.beginLogin();
    if (action === "cancel") await workflows.cancelLogin();
    if (action === "close") workflows.stopLoginPolling();
    if (action === "dispose") workflows.dispose();
    if (action === "new attempt") await workflows.beginLogin();
    const before = workflows.getSnapshot();
    begin.resolve(pending); await first;
    expect(workflows.getSnapshot()).toBe(before);
    expect(vi.getTimerCount()).toBe(0);
    workflows.dispose();
  });

  it.each(["cancel", "dispose"])("ignores an old authenticated poll after %s and reconciles cancel through account truth", async (action) => {
    vi.useFakeTimers();
    const poll = deferred<WebuiAccountLoginView>();
    const readAccount = vi.fn(async () => ({ signedIn: true, accountId: "host" }));
    const workflows = createWebuiAccountWorkflows({ port: {
      beginAccountLogin: async () => pending,
      getAccountLoginStatus: () => poll.promise,
      getAccountStatus: readAccount,
    } });
    await workflows.beginLogin(); await vi.advanceTimersByTimeAsync(2000);
    if (action === "cancel") await workflows.cancelLogin(); else workflows.dispose();
    const before = workflows.getSnapshot();
    poll.resolve({ state: "authenticated" }); await Promise.resolve(); await Promise.resolve();
    expect(workflows.getSnapshot()).toBe(before);
    expect(vi.getTimerCount()).toBe(0);
    expect(readAccount).toHaveBeenCalledTimes(action === "cancel" ? 1 : 0);
    workflows.dispose();
  });
});

describe("B02 credential removal settlement", () => {
  it("switch retires credentials and reconciles the departed account before beginning", async () => {
    const { createWebuiIdentityEpochs } = await import("../../src/client/application/identity-epochs.js");
    const epochs = createWebuiIdentityEpochs();
    const events: string[] = [];
    epochs.subscribe((event) => events.push(event.key));
    let signedIn = true;
    const account = vi.fn(async () => ({ signedIn, accountId: signedIn ? "old" : null }));
    const workflows = createWebuiAccountWorkflows({ identityEpochs: epochs, port: {
      getAccountStatus: account,
      signOut: async () => { signedIn = false; return { success: true }; },
      beginAccountLogin: async () => {
        expect(events).toEqual(["credentials"]);
        expect(workflows.getSnapshot().account.value?.signedIn).toBe(false);
        return pending;
      },
    } });
    await workflows.loadAccount(); await workflows.switchAccount();
    expect(account).toHaveBeenCalledTimes(2);
    expect(workflows.getSnapshot().login.view).toEqual(pending);
    workflows.dispose();
  });
  it("refuses a switch when sign-out is unavailable", async () => {
    const begin = vi.fn(async () => pending);
    const workflows = createWebuiAccountWorkflows({ port: { beginAccountLogin: begin } });
    await workflows.switchAccount();
    expect(begin).not.toHaveBeenCalled();
    expect(workflows.getSnapshot().login.view).toEqual({ state: "error", error: "当前服务未提供退出登录" });
  });
});

it("B08 exposes a recoverable malformed panel error and permits a valid retry", async () => {
  let malformed = true;
  const panel = { scene: 0, days: Array.from({ length: 7 }, (_, i) => ({ day_no: i + 1, points: 0, status: 1, is_today: false })) };
  const workflows = createWebuiAccountWorkflows({ port: { getSigninPanel: async () => malformed ? {} as never : panel } });
  await workflows.loadSigninPanel();
  expect(workflows.getSnapshot().signin.error).toBe("Invalid sign-in panel");
  expect(workflows.getSnapshot().signin.panel).toBeUndefined();
  malformed = false; await workflows.loadSigninPanel();
  expect(workflows.getSnapshot().signin.panel).toEqual(panel);
  expect(workflows.getSnapshot().signin.error).toBeUndefined();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the login poll has one owner", () => {
  it("stops polling when the flow is cancelled", async () => {
    vi.useFakeTimers();
    const status = vi.fn(async (): Promise<WebuiAccountLoginView> => pending);
    const cancel = vi.fn(async () => ({ ok: true as const }));
    const workflows = createWebuiAccountWorkflows({
      port: {
        beginAccountLogin: async () => pending,
        getAccountLoginStatus: status,
        cancelAccountLogin: cancel,
      },
    });

    await workflows.beginLogin();
    expect(workflows.getSnapshot().login.polling).toBe(true);

    await vi.advanceTimersByTimeAsync(2_000);
    expect(status).toHaveBeenCalledTimes(1);

    await workflows.cancelLogin();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(workflows.getSnapshot().login.polling).toBe(false);

    // An abandoned login must not keep asking.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(status).toHaveBeenCalledTimes(1);
    expect(workflows.getSnapshot().login.view).toEqual({ state: "idle" });
  });

  it("stops polling when the dialog closes without cancelling", async () => {
    vi.useFakeTimers();
    const status = vi.fn(async (): Promise<WebuiAccountLoginView> => pending);
    const cancel = vi.fn(async () => ({ ok: true as const }));
    const workflows = createWebuiAccountWorkflows({
      port: {
        beginAccountLogin: async () => pending,
        getAccountLoginStatus: status,
        cancelAccountLogin: cancel,
      },
    });

    await workflows.beginLogin();
    workflows.stopLoginPolling();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(status).not.toHaveBeenCalled();
    // Closing the dialog is not a cancel: the server-side attempt lives on.
    expect(cancel).not.toHaveBeenCalled();
  });

  it("stops polling once the flow authenticates", async () => {
    vi.useFakeTimers();
    const status = vi.fn(
      async (): Promise<WebuiAccountLoginView> => ({ state: "authenticated" }),
    );
    const workflows = createWebuiAccountWorkflows({
      port: {
        beginAccountLogin: async () => pending,
        getAccountLoginStatus: status,
      },
    });

    await workflows.beginLogin();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(status).toHaveBeenCalledTimes(1);
    expect(workflows.getSnapshot().login.authenticatedAt).toBe(1);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(status).toHaveBeenCalledTimes(1);
  });

  it("never walks a live phase back to idle on a slow first reply", async () => {
    vi.useFakeTimers();
    const workflows = createWebuiAccountWorkflows({
      port: {
        beginAccountLogin: async () => pending,
        getAccountLoginStatus: async () => ({ state: "idle" }),
      },
    });

    await workflows.beginLogin();
    await vi.advanceTimersByTimeAsync(2_000);

    expect(workflows.getSnapshot().login.view).toEqual(pending);
  });

  it("reports a missing login capability instead of polling", async () => {
    const workflows = createWebuiAccountWorkflows({ port: {} });
    await workflows.beginLogin();
    expect(workflows.getSnapshot().login.view).toEqual({
      state: "error",
      error: "当前服务未提供账号登录",
    });
    expect(workflows.getSnapshot().login.polling).toBe(false);
  });

  it("signs out before starting a fresh flow when switching accounts", async () => {
    const calls: string[] = [];
    const workflows = createWebuiAccountWorkflows({
      port: {
        signOut: async () => {
          calls.push("signOut");
          return { success: true };
        },
        beginAccountLogin: async () => {
          calls.push("begin");
          return pending;
        },
      },
    });

    await workflows.switchAccount();
    expect(calls).toEqual(["signOut", "begin"]);
    expect(workflows.getSnapshot().login.view).toEqual(pending);
  });
});

describe("the account answer has one owner", () => {
  it("drops a superseded account read", async () => {
    let resolveFirst: (value: Record<string, unknown>) => void = () => undefined;
    let call = 0;
    const workflows = createWebuiAccountWorkflows({
      port: {
        getAccountStatus: () => {
          call += 1;
          if (call === 1) {
            return new Promise<Record<string, unknown>>((resolve) => {
              resolveFirst = resolve;
            });
          }
          return Promise.resolve({ nickname: "second" });
        },
      },
    });

    void workflows.loadAccount();
    await workflows.loadAccount();
    resolveFirst({ nickname: "first" });
    await flush();

    expect(workflows.getSnapshot().account.value).toEqual({ nickname: "second" });
    expect(workflows.getSnapshot().account.status).toBe("ready");
  });

  it("records one error for a failed account read", async () => {
    const workflows = createWebuiAccountWorkflows({
      port: { getAccountStatus: async () => Promise.reject(new Error("nope")) },
    });
    await workflows.loadAccount();
    expect(workflows.getSnapshot().account).toEqual({ status: "error", error: "nope" });
  });

  it("re-reads the account and quota after a successful sign-out", async () => {
    const reads: string[] = [];
    const workflows = createWebuiAccountWorkflows({
      port: {
        signOut: async () => ({ success: true }),
        getAccountStatus: async () => {
          reads.push("account");
          return { nickname: "after" };
        },
        getUsageQuota: async () => {
          reads.push("usage");
          return { signedIn: false };
        },
      },
    });

    await workflows.signOutAccount();
    expect(reads).toEqual(["account", "usage"]);
    expect(workflows.getSnapshot().signOut).toEqual({ signingOut: false });
    expect(workflows.getSnapshot().account.value).toEqual({ nickname: "after" });
    expect(workflows.getSnapshot().usage.result).toEqual({ signedIn: false });
  });

  it("records a sign-out failure instead of throwing it at the surface", async () => {
    const workflows = createWebuiAccountWorkflows({
      port: { signOut: async () => Promise.reject(new Error("revoked")) },
    });
    await workflows.signOutAccount();
    expect(workflows.getSnapshot().signOut.error).toBe("revoked");
    expect(workflows.getSnapshot().account.status).toBe("idle");
  });
});

describe("the login page reads the persisted state without starting a flow", () => {
  it("reports an account that is already signed in", async () => {
    // The page asks before it offers: an account that is signed in is offered
    // the switch, not a second sign-in.
    const begin = vi.fn(async (): Promise<WebuiAccountLoginView> => pending);
    const workflows = createWebuiAccountWorkflows({
      port: {
        beginAccountLogin: begin,
        getAccountLoginStatus: async () => ({ state: "authenticated" }),
      },
    });

    await workflows.loadLoginStatus();

    expect(begin).not.toHaveBeenCalled();
    expect(workflows.getSnapshot().login.view).toEqual({ state: "authenticated" });
  });

  it("leaves the view alone when the status cannot be read", async () => {
    const workflows = createWebuiAccountWorkflows({
      port: {
        getAccountLoginStatus: async () => Promise.reject(new Error("offline")),
      },
    });

    await workflows.loadLoginStatus();

    expect(workflows.getSnapshot().login.view).toBeUndefined();
  });
});

describe("a sign-out forgets the account's sign-in state", () => {
  it("resets the login view so the page offers a sign-in again", async () => {
    const workflows = createWebuiAccountWorkflows({
      port: {
        signOut: async () => ({ success: true }),
        getAccountLoginStatus: async () => ({ state: "authenticated" }),
      },
    });

    await workflows.loadLoginStatus();
    expect(workflows.getSnapshot().login.view).toEqual({ state: "authenticated" });

    await workflows.signOutAccount();
    // The sign-in state belonged to the account that just left. A page that
    // still read as signed in would offer a switch instead of a sign-in.
    expect(workflows.getSnapshot().login.view).toEqual({ state: "idle" });
  });
});

describe("the owner's disposal", () => {
  it("stops every timer it runs", async () => {
    vi.useFakeTimers();
    const loginStatus = vi.fn(async (): Promise<WebuiAccountLoginView> => pending);
    const codexStatus = vi.fn(async () => ({ state: "pending" }));
    const workflows = createWebuiAccountWorkflows({
      port: {
        beginAccountLogin: async () => pending,
        getAccountLoginStatus: loginStatus,
        getCodexOAuthStatus: codexStatus,
      },
    });

    await workflows.beginLogin();
    const release = workflows.acquireCodexOAuthPolling();
    await vi.advanceTimersByTimeAsync(2_000);
    const loginCalls = loginStatus.mock.calls.length;
    const codexCalls = codexStatus.mock.calls.length;
    expect(loginCalls).toBeGreaterThan(0);
    expect(codexCalls).toBeGreaterThan(0);

    workflows.dispose();
    // The release the surface still holds must not restart anything either.
    release();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(loginStatus.mock.calls.length).toBe(loginCalls);
    expect(codexStatus.mock.calls.length).toBe(codexCalls);
  });

  it("drops an answer that lands after disposal", async () => {
    let resolveAccount: ((value: Record<string, unknown>) => void) | undefined;
    const workflows = createWebuiAccountWorkflows({
      port: {
        getAccountStatus: () =>
          new Promise<Record<string, unknown>>((resolve) => {
            resolveAccount = resolve;
          }),
      },
    });

    const read = workflows.loadAccount();
    workflows.dispose();
    resolveAccount?.({ signedIn: true, accountId: "late" });
    await read;

    // A disposed owner commits nothing, so a late answer cannot resurrect state.
    expect(workflows.getSnapshot().account.status).toBe("loading");
  });

  it("refuses a poll interest once disposed", async () => {
    vi.useFakeTimers();
    const codexStatus = vi.fn(async () => ({ state: "pending" }));
    const workflows = createWebuiAccountWorkflows({
      port: { getCodexOAuthStatus: codexStatus },
    });

    workflows.dispose();
    const release = workflows.acquireCodexOAuthPolling();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(codexStatus).not.toHaveBeenCalled();
    release();
  });
});

describe("account directory owner", () => {
  const accountA = { accountRef: "a", displayName: "账号 A", status: "ready" as const };
  const accountB = { accountRef: "b", displayName: "账号 B", status: "ready" as const };

  it("loads a versioned snapshot and ignores duplicate or older account events", async () => {
    let revision = 2;
    const listAccounts = vi.fn(async () => ({
      revision,
      activeRef: "a",
      accounts: [accountA, accountB],
    }));
    const workflows = createWebuiAccountWorkflows({ port: { listAccounts } });
    await workflows.loadAccounts();
    expect(workflows.getSnapshot().directory.snapshot).toEqual({
      revision: 2,
      activeRef: "a",
      accounts: [accountA, accountB],
    });

    workflows.applyAccountsChangedEvent({ revision: 2 });
    workflows.applyAccountsChangedEvent({ revision: 1 });
    await flush();
    expect(listAccounts).toHaveBeenCalledTimes(1);

    revision = 3;
    workflows.applyAccountsChangedEvent({ revision: 3 });
    await flush();
    expect(listAccounts).toHaveBeenCalledTimes(2);
    expect(workflows.getSnapshot().directory.snapshot?.revision).toBe(3);
    workflows.dispose();
  });

  it("switches with the observed revision and treats a returned different active account as a conflict", async () => {
    const accounts = [accountA, accountB, { accountRef: "c", displayName: "账号 C", status: "ready" as const }];
    const switchAccount = vi.fn(async () => ({ revision: 5, activeRef: "c", accounts }));
    const workflows = createWebuiAccountWorkflows({
      port: {
        listAccounts: async () => ({ revision: 4, activeRef: "a", accounts }),
        switchAccount,
      },
    });
    await workflows.loadAccounts();
    // Selecting the active account is an idempotent no-op.
    await workflows.switchToAccount("a");
    expect(switchAccount).not.toHaveBeenCalled();

    await workflows.switchToAccount("b");
    expect(switchAccount).toHaveBeenCalledWith({ accountRef: "b", expectedRevision: 4 });
    const directory = workflows.getSnapshot().directory;
    expect(directory.switchingRef).toBeUndefined();
    expect(directory.snapshot).toEqual({ revision: 5, activeRef: "c", accounts });
    expect(directory.conflict).toEqual({ requestedRef: "b", latestRevision: 5 });
    expect(directory.actionError).toContain("确认");
    workflows.dispose();
  });

  it("clears and fences the previous account's reads when the active account changes", async () => {
    let active = "a";
    let releaseProfileA: ((value: { userName: string }) => void) | undefined;
    const profile = vi.fn((request?: { accountRef?: string }) => {
      if (request?.accountRef === "a" && releaseProfileA === undefined) {
        return new Promise<{ userName: string }>((resolve) => { releaseProfileA = resolve; });
      }
      return Promise.resolve({ userName: request?.accountRef === "b" ? "B user" : "A user" });
    });
    const usage = vi.fn(async (request?: { accountRef?: string }) => ({
      signedIn: true as const,
      creditBalance: request?.accountRef === "b" ? "200" : "100",
    }));
    let snapshot = { revision: 1, activeRef: "a" as string | undefined, accounts: [accountA, accountB] };
    const workflows = createWebuiAccountWorkflows({
      port: {
        listAccounts: async () => snapshot,
        switchAccount: async () => {
          active = "b";
          snapshot = { revision: 2, activeRef: "b", accounts: [accountA, accountB] };
          return snapshot;
        },
        getAccountProfile: profile,
        getUsageQuota: usage,
      },
    });
    await workflows.loadAccounts();
    const stale = workflows.loadAccountProfile();
    await workflows.loadUsage();
    const quotaA = workflows.getSnapshot().usage.result;
    expect(quotaA?.signedIn === true ? quotaA.creditBalance : undefined).toBe("100");

    await workflows.switchToAccount("b");
    await flush();
    // The delayed A answer must not land once B is active.
    releaseProfileA?.({ userName: "A late" });
    await stale;
    expect(workflows.getSnapshot().profile.profile).toEqual({ userName: "B user" });
    expect(profile).toHaveBeenCalledWith({ accountRef: "b" });
    expect(usage).toHaveBeenCalledWith({ accountRef: "b", forceRefresh: true });
    const quotaB = workflows.getSnapshot().usage.result;
    expect(quotaB?.signedIn === true ? quotaB.creditBalance : undefined).toBe("200");
    expect(active).toBe("b");
    workflows.dispose();
  });

  it("begins add and reauth attempts with intent and target, polls and cancels by attempt id", async () => {
    vi.useFakeTimers();
    const begin = vi.fn(async (request?: { intent?: "add" | "reauth"; accountRef?: string }) => ({
      state: "pending" as const,
      attemptId: "att-9",
      intent: request?.intent ?? ("add" as const),
      ...(request?.accountRef ? { accountRef: request.accountRef } : {}),
    }));
    const status = vi.fn(async (request?: { attemptId?: string }) => ({
      state: "pending" as const,
      attemptId: request?.attemptId ?? "wrong",
      intent: "reauth" as const,
      accountRef: "b",
    }));
    const cancel = vi.fn(async () => ({ ok: true as const }));
    const workflows = createWebuiAccountWorkflows({
      port: { beginAccountLogin: begin, getAccountLoginStatus: status, cancelAccountLogin: cancel },
    });
    await workflows.beginLogin({ intent: "reauth", accountRef: "b" });
    expect(begin).toHaveBeenCalledWith({ intent: "reauth", accountRef: "b" });
    expect(workflows.getSnapshot().login).toMatchObject({
      attemptId: "att-9",
      intent: "reauth",
      targetAccountRef: "b",
      polling: true,
    });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(status).toHaveBeenCalledWith({ attemptId: "att-9" });
    await workflows.cancelLogin();
    expect(cancel).toHaveBeenCalledWith({ attemptId: "att-9" });
    expect(workflows.getSnapshot().login.attemptId).toBeUndefined();
    workflows.dispose();
    vi.useRealTimers();
  });

  it("refreshes the directory when a login poll authenticates", async () => {
    vi.useFakeTimers();
    let revision = 1;
    const listAccounts = vi.fn(async () => ({
      revision,
      activeRef: "a",
      accounts: revision > 1 ? [accountA] : [],
    }));
    const workflows = createWebuiAccountWorkflows({
      port: {
        listAccounts,
        beginAccountLogin: async () => ({ state: "pending" as const, attemptId: "att-1", intent: "add" as const }),
        getAccountLoginStatus: async () => ({ state: "authenticated" as const, attemptId: "att-1", accountRef: "a" }),
      },
    });
    await workflows.loadAccounts();
    await workflows.beginLogin({ intent: "add" });
    revision = 2;
    await vi.advanceTimersByTimeAsync(2_000);
    await vi.waitFor(() => expect(workflows.getSnapshot().directory.snapshot?.accounts).toHaveLength(1));
    expect(workflows.getSnapshot().login.view?.state).toBe("authenticated");
    workflows.dispose();
    vi.useRealTimers();
  });

  it("signs out an explicit target and leaves no automatic successor", async () => {
    const signOut = vi.fn(async () => ({
      success: true as const,
      accountRef: "a",
      scope: "remote" as const,
      slotKind: "shared" as const,
      revocation: "failed" as const,
      snapshot: { revision: 8, accounts: [accountB] },
    }));
    const workflows = createWebuiAccountWorkflows({
      port: {
        listAccounts: async () => ({ revision: 7, activeRef: "a", accounts: [accountA, accountB] }),
        signOut,
      },
    });
    await workflows.loadAccounts();
    await workflows.signOutAccountFor("a", "remote");
    expect(signOut).toHaveBeenCalledWith({
      accountRef: "a",
      expectedRevision: 7,
      scope: "remote",
    });
    const directory = workflows.getSnapshot().directory;
    expect(directory.snapshot?.accounts).toEqual([accountB]);
    expect(directory.snapshot?.activeRef).toBeUndefined();
    expect(directory.actionError).toContain("远端撤销");
    workflows.dispose();
  });

  it("refuses a stale reset-card confirmation instead of acting on the new account", async () => {
    const card = { cardId: "card-1", name: "完全重置", expireTimeMs: 1 };
    const useResetCard = vi.fn(async () => ({ outcome: "SUCCESS" as const }));
    const listResetCards = vi.fn(async () => ({ total: 1, cards: [card] }));
    let snapshot = { revision: 4, activeRef: "a" as string | undefined, accounts: [accountA, accountB] };
    const workflows = createWebuiAccountWorkflows({
      port: {
        listAccounts: async () => snapshot,
        switchAccount: async () => {
          snapshot = { revision: 5, activeRef: "b", accounts: [accountA, accountB] };
          return snapshot;
        },
        listResetCards,
        useResetCard,
      },
    });
    await workflows.loadAccounts();
    await workflows.loadResetCards();
    workflows.selectResetCard(card);
    expect(workflows.getSnapshot().resetCards.confirmScope).toEqual({
      accountRef: "a",
      revision: 4,
    });

    await workflows.switchToAccount("b");
    await flush();
    await workflows.redeemResetCard();
    expect(useResetCard).not.toHaveBeenCalled();
    expect(workflows.getSnapshot().resetCards.selected).toBeUndefined();
    expect(workflows.getSnapshot().resetCards.phase).toBe("account_changed");
    workflows.dispose();
  });

  it("turns a server-side ACTIVE_ACCOUNT_CHANGED refusal into a refreshed confirmation", async () => {
    const card = { cardId: "card-1", name: "完全重置", expireTimeMs: 1 };
    const useResetCard = vi.fn(async () => {
      throw Object.assign(new Error("stale write"), {
        code: "runtime_rejected",
        reasonCode: "ACTIVE_ACCOUNT_CHANGED",
      });
    });
    let revision = 4;
    const listAccounts = vi.fn(async () => ({
      revision,
      activeRef: "a",
      accounts: [accountA, accountB],
    }));
    const workflows = createWebuiAccountWorkflows({
      port: {
        listAccounts,
        listResetCards: async () => ({ total: 1, cards: [card] }),
        useResetCard,
      },
    });
    await workflows.loadAccounts();
    workflows.selectResetCard(card);
    await workflows.redeemResetCard();
    expect(useResetCard).toHaveBeenCalledWith({
      accountRef: "a",
      expectedRevision: 4,
    });
    expect(workflows.getSnapshot().resetCards.phase).toBe("account_changed");
    expect(workflows.getSnapshot().resetCards.selected).toBeUndefined();
    // The refusal asks the owner to re-read the authoritative snapshot.
    await flush();
    expect(listAccounts).toHaveBeenCalledTimes(2);
    workflows.dispose();
  });

  it("keeps per-account model quota reads isolated from the active account quota", async () => {
    const getUsageQuota = vi.fn(async (request?: { accountRef?: string }) => ({
      signedIn: true as const,
      creditBalance: request?.accountRef === "b" ? "222" : "111",
    }));
    const workflows = createWebuiAccountWorkflows({
      port: {
        listAccounts: async () => ({ revision: 1, activeRef: "a", accounts: [accountA, accountB] }),
        getUsageQuota,
      },
    });
    await workflows.loadAccounts();
    await workflows.loadUsage();
    await workflows.loadUsageForAccount("b");
    expect(getUsageQuota).toHaveBeenCalledWith({ accountRef: "b" });
    const activeQuota = workflows.getSnapshot().usage.result;
    const quotaB = workflows.getSnapshot().usageByAccount.b?.result;
    expect(activeQuota?.signedIn === true ? activeQuota.creditBalance : undefined).toBe("111");
    expect(quotaB?.signedIn === true ? quotaB.creditBalance : undefined).toBe("222");
    expect(workflows.getSnapshot().usageByAccount.a).toBeUndefined();
    workflows.dispose();
  });

  it("re-reads on foreground resume and publishes/accepts cross-tab revision nudges", async () => {
    let revision = 1;
    const listAccounts = vi.fn(async () => ({
      revision,
      activeRef: "a",
      accounts: [accountA, accountB],
    }));
    let resumeListener: (() => void) | undefined;
    let broadcastListener: ((revision: number) => void) | undefined;
    const publish = vi.fn();
    const stopResume = vi.fn();
    const stopBroadcast = vi.fn();
    const workflows = createWebuiAccountWorkflows({
      port: { listAccounts },
      accountSync: {
        subscribeResume: (listener) => {
          resumeListener = listener;
          return stopResume;
        },
        broadcast: {
          subscribe: (listener) => {
            broadcastListener = listener;
            return stopBroadcast;
          },
          publish,
        },
      },
    });
    await workflows.loadAccounts();
    expect(publish).toHaveBeenCalledWith(1);

    resumeListener?.();
    await flush();
    expect(listAccounts).toHaveBeenCalledTimes(2);

    revision = 2;
    broadcastListener?.(2);
    await flush();
    expect(listAccounts).toHaveBeenCalledTimes(3);
    expect(workflows.getSnapshot().directory.snapshot?.revision).toBe(2);

    broadcastListener?.(2);
    broadcastListener?.(1);
    await flush();
    expect(listAccounts).toHaveBeenCalledTimes(3);

    workflows.dispose();
    expect(stopResume).toHaveBeenCalledTimes(1);
    expect(stopBroadcast).toHaveBeenCalledTimes(1);
  });
});
