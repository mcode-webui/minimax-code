// The Connector business's owner: the application list, one provider's detail/
// status/tools, and the first-party writes (start, credential submission, end).
//
// Every read and write carries its own generation, so a superseded answer (a
// second search, a detail for a dialog that closed, a poll from a previous
// attempt) is dropped instead of overwriting the current view. Credential
// values are passed as arguments and never stored in the snapshot.
//
// The OAuth polling schedule and resume rules follow Desktop 3.1.24 (`81098`):
// delays 1/2/4/8/8/8/15/15 s, `connected` settles success, `needs_reconnect`/
// `error` settles failure, exhausting the schedule or exceeding the deadline
// times out, and returning to the window probes immediately while a third
// unprompted probe after returning times out.
//
// Framework-free: no React, no DOM; the poll environment and request-id source
// are injected so the schedule is unit-tested with a fake clock.

import { webuiPluginFailureTextFrom } from "../../../projection/common/plugin-failure-text.js";
import type {
  ConnectorAppRow,
  ConnectorConnectContext,
  ConnectorConnectOutcomeView,
  ConnectorCredentialFieldRow,
  ConnectorCredentialSubmission,
  ConnectorPort,
  ConnectorReadState,
  ConnectorToolRow,
  ConnectorWriteOperation,
  ConnectorWriteState,
} from "../contracts/connector-port.js";
import {
  projectConnectorAppDetail,
  projectConnectorAppList,
  projectConnectorConnectOutcome,
  projectConnectorDisconnect,
  projectConnectorStatus,
  projectConnectorTools,
  readConnectorStatus,
  readConnectorStatusView,
  readConnectorWaitingStatus,
  type ConnectorStatusView,
} from "../projection/connector-view.js";

export interface WebuiConnectorListing {
  readonly state: ConnectorReadState;
  readonly apps: readonly ConnectorAppRow[];
  readonly keyword: string;
  readonly error?: string;
}

export interface WebuiConnectorDetail {
  readonly provider: string;
  readonly state: ConnectorReadState;
  readonly app?: ConnectorAppRow;
  readonly tools: readonly ConnectorToolRow[];
  /**
   * The tool read's own state.
   *
   * Kept apart from `tools` on purpose: a failed tool read must not look like
   * an application that exposes no tools, so the page tells "读取失败" with a
   * retry instead of claiming a definite empty result.
   */
  readonly toolsState: ConnectorReadState;
  readonly toolsError?: string;
  /** The status read, when it answered; absent means "not read yet". */
  readonly status?: ConnectorStatusView;
  readonly error?: string;
}

export interface WebuiConnectorWorkflowsState {
  readonly listing: WebuiConnectorListing;
  readonly detail?: WebuiConnectorDetail;
  readonly write: ConnectorWriteState;
}

/**
 * Injectable clock for the poll schedule; defaults to the global timers.
 *
 * Focus/visibility signals come from the binding layer through `notifyResume`/
 * `notifyBlur`: this application module never touches `window` or `document`.
 */
export interface ConnectorPollEnvironment {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  now(): number;
}

/** Desktop 81098's poll schedule, in milliseconds. */
export const CONNECTOR_POLL_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 8_000, 8_000, 15_000, 15_000] as const;

export interface WebuiConnectorWorkflows {
  getSnapshot(): WebuiConnectorWorkflowsState;
  subscribe(listener: () => void): () => void;
  /** False when this host has no Connector client at all. */
  readonly canRead: boolean;
  loadApps(input?: { readonly keyword?: string }): Promise<void>;
  openDetail(provider: string): Promise<void>;
  closeDetail(): void;
  /** Start a connection; a credential provider stops at the credential step. */
  beginConnect(context: ConnectorConnectContext): Promise<void>;
  /** Submit credential fields; the values are not stored in the snapshot. */
  submitCredentials(input: {
    readonly provider: string;
    readonly clientRequestId: string;
    readonly credentials: readonly ConnectorCredentialSubmission[];
  }): Promise<void>;
  /** End a connection and reload the application list. */
  disconnect(provider: string): Promise<void>;
  /** Abandon the current write and stop any poll. */
  clearWrite(): void;
  /** The host saw the page focused/visible: probe a waiting connection now. */
  notifyResume(): void;
  /** The host saw the page blurred/hidden: forget the resumed probe count. */
  notifyBlur(): void;
}

export const initialConnectorWriteState: ConnectorWriteState = { state: "idle" };

export const initialWebuiConnectorWorkflowsState: WebuiConnectorWorkflowsState = {
  listing: { state: "idle", apps: [], keyword: "" },
  write: initialConnectorWriteState,
};

const defaultPollEnvironment = (): ConnectorPollEnvironment => ({
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
});

const requestIdFromEnvironment = (): string =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `req-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;

export function createWebuiConnectorWorkflows(deps: {
  readonly port: ConnectorPort;
  readonly pollEnvironment?: ConnectorPollEnvironment;
  readonly newRequestId?: () => string;
}): WebuiConnectorWorkflows {
  const listeners = new Set<() => void>();
  let state: WebuiConnectorWorkflowsState = initialWebuiConnectorWorkflowsState;
  // One counter per read. A later request bumps its counter before awaiting, and
  // an answer whose counter is no longer current is dropped.
  let listingGeneration = 0;
  let detailGeneration = 0;
  let writeGeneration = 0;
  const poll = deps.pollEnvironment ?? defaultPollEnvironment();
  const newRequestId = deps.newRequestId ?? requestIdFromEnvironment;

  // OAuth polling state (Desktop 81098's semantics).
  let pollRunId = 0;
  let pollProvider: string | undefined;
  let pollAttempt = 0;
  let pollTimer: unknown;
  let pollInFlight = false;
  let pollSettled = true;
  let pollResumedAtAttempt: number | null = null;
  let pollDeadline: number | null = null;

  const set = (next: WebuiConnectorWorkflowsState): void => {
    state = next;
    for (const listener of listeners) listener();
  };
  const call = (request: Parameters<NonNullable<ConnectorPort["connectorApps"]>>[0]) => {
    const capability = deps.port.connectorApps;
    if (!capability) return Promise.reject(new Error("Connector applications are not available in this runtime."));
    return capability(request);
  };

  const stopPolling = (): void => {
    pollRunId += 1;
    if (pollTimer !== undefined) {
      poll.clearTimeout(pollTimer);
      pollTimer = undefined;
    }
    pollSettled = true;
    pollProvider = undefined;
    pollInFlight = false;
  };

  const setWrite = (write: ConnectorWriteState): void => {
    set({ ...state, write });
  };

  const finishWrite = (
    provider: string,
    outcome: "succeeded" | "failed",
    extra: {
      readonly operation: ConnectorWriteOperation;
      readonly error?: string;
      readonly notice?: string;
    },
  ): void => {
    stopPolling();
    setWrite({
      provider,
      state: outcome,
      operation: extra.operation,
      ...(extra.error ? { error: extra.error } : {}),
      ...(extra.notice ? { notice: extra.notice } : {}),
    });
    if (outcome === "succeeded") void reloadListing();
  };

  const reloadListing = async (): Promise<void> => {
    const keyword = state.listing.keyword;
    const generation = ++listingGeneration;
    try {
      const answer = await call({
        action: "listConnected",
        ...(keyword ? { input: { keyword } } : {}),
      });
      if (generation !== listingGeneration) return;
      set({
        ...state,
        listing: { state: "ready", apps: projectConnectorAppList(answer), keyword },
      });
    } catch (reason) {
      if (generation !== listingGeneration) return;
      // A failed refresh after a successful write keeps the previous rows so the
      // write's own result is not masked by a read error.
      if (state.listing.state === "ready") return;
      set({
        ...state,
        listing: { state: "error", apps: [], keyword, error: webuiPluginFailureTextFrom(reason) },
      });
    }
  };

  const settlePoll = (
    provider: string,
    kind: "connected" | "failed" | "timeout" | "error",
    reason?: unknown,
  ): void => {
    if (kind === "connected") {
      finishWrite(provider, "succeeded", { operation: "connect" });
      return;
    }
    if (kind === "failed") {
      finishWrite(provider, "failed", {
        operation: "connect",
        error: "连接未完成：云端报告需要重新连接或出错。",
      });
      return;
    }
    if (kind === "timeout") {
      finishWrite(provider, "failed", {
        operation: "connect",
        error: "授权超时：未在等待时间内完成连接。",
      });
      return;
    }
    finishWrite(provider, "failed", {
      operation: "connect",
      error: webuiPluginFailureTextFrom(reason),
    });
  };

  /**
   * Re-read the open detail's app row and status after a write settled.
   *
   * Only getDetail and getStatus are repeated: tools are unchanged by a
   * disconnect, and reading them while disconnected must not replace the
   * settled detail with an unrelated tools failure. A failed refresh keeps the
   * settled write's own result visible.
   */
  const refreshDetailAfterWrite = async (provider: string): Promise<void> => {
    const generation = detailGeneration;
    const open = state.detail;
    if (!open || open.provider !== provider || open.state !== "ready") return;
    const [detailAnswer, statusAnswer] = await Promise.allSettled([
      call({ action: "getDetail", input: { provider } }),
      call({ action: "getStatus", input: { provider } }),
    ]);
    if (generation !== detailGeneration) return;
    const current = state.detail;
    if (!current || current.provider !== provider || current.state !== "ready") return;
    const status = statusAnswer.status === "fulfilled" ? projectConnectorStatus(statusAnswer.value) : undefined;
    const app = detailAnswer.status === "fulfilled" ? projectConnectorAppDetail(detailAnswer.value) : undefined;
    const nextApp = app
      ? {
          ...app,
          ...(status?.connection
            ? { connection: { ...app.connection, ...status.connection } }
            : {}),
        }
      : current.app;
    const next: WebuiConnectorDetail = {
      ...current,
      ...(status
        ? {
            status: readConnectorStatusView(
              status.status,
              status.statusReason ?? status.connection?.statusReason,
            ),
          }
        : {}),
      ...(nextApp ? { app: nextApp } : {}),
    };
    set({ ...state, detail: next });
  };

  const runPoll = async (runId: number): Promise<void> => {
    if (runId !== pollRunId || pollSettled || pollInFlight || pollProvider === undefined) return;
    const provider = pollProvider;
    if (pollTimer !== undefined) {
      poll.clearTimeout(pollTimer);
      pollTimer = undefined;
    }
    pollInFlight = true;
    try {
      const answer = await call({ action: "getStatus", input: { provider } });
      if (runId !== pollRunId || pollSettled) return;
      const projected = projectConnectorStatus(answer);
      const status = projected.status;
      const waiting = readConnectorWaitingStatus(
        status,
        projected.statusReason ?? projected.connection?.statusReason,
      );
      if (waiting) {
        // Waiting for an external step is still in progress and is not settled
        // as a timeout; keep probing on the last schedule delay until the
        // person completes it or the provider reports a real terminal state.
        if (state.write.waiting !== waiting) {
          setWrite({
            ...state.write,
            provider,
            state: "polling",
            operation: "connect",
            waiting,
          });
        }
        pollTimer = poll.setTimeout(
          () => void runPoll(runId),
          CONNECTOR_POLL_DELAYS_MS[CONNECTOR_POLL_DELAYS_MS.length - 1],
        );
        return;
      }
      if (status === "connected") {
        settlePoll(provider, "connected");
        return;
      }
      if (status === "needs_reconnect" || status === "error") {
        settlePoll(provider, "failed");
        return;
      }
      if (state.write.waiting !== undefined) {
        setWrite({
          provider,
          state: "polling",
          operation: "connect",
          ...(state.write.clientRequestId ? { clientRequestId: state.write.clientRequestId } : {}),
          ...(state.write.authorizationUrl ? { authorizationUrl: state.write.authorizationUrl } : {}),
        });
      }
      pollAttempt += 1;
      if (
        (pollDeadline === null && pollAttempt >= CONNECTOR_POLL_DELAYS_MS.length) ||
        (pollDeadline !== null && poll.now() >= pollDeadline)
      ) {
        settlePoll(provider, "timeout");
        return;
      }
      if (pollResumedAtAttempt !== null && pollAttempt - pollResumedAtAttempt >= 3) {
        settlePoll(provider, "timeout");
        return;
      }
      pollTimer = poll.setTimeout(
        () => void runPoll(runId),
        CONNECTOR_POLL_DELAYS_MS[Math.min(pollAttempt, CONNECTOR_POLL_DELAYS_MS.length - 1)],
      );
    } catch (reason) {
      if (runId !== pollRunId || pollSettled) return;
      settlePoll(provider, "error", reason);
    } finally {
      pollInFlight = false;
    }
  };

  const probe = (): void => {
    if (pollSettled || pollProvider === undefined) return;
    if (pollTimer !== undefined) {
      poll.clearTimeout(pollTimer);
      pollTimer = undefined;
    }
    void runPoll(pollRunId);
  };

  const startPolling = (provider: string, options: { readonly maxWaitMs?: number } = {}): void => {
    stopPolling();
    pollRunId += 1;
    const runId = pollRunId;
    pollProvider = provider;
    pollAttempt = 0;
    pollSettled = false;
    pollInFlight = false;
    pollResumedAtAttempt = null;
    pollDeadline = options.maxWaitMs === undefined ? null : poll.now() + options.maxWaitMs;
    // Desktop waits the first delay before the first status read, even for an
    // immediate start.
    pollTimer = poll.setTimeout(() => void runPoll(runId), CONNECTOR_POLL_DELAYS_MS[0]);
  };

  const applyConnectOutcome = (
    provider: string,
    context: ConnectorConnectContext,
    outcome: ConnectorConnectOutcomeView,
    clientRequestId: string,
  ): void => {
    if (outcome.kind === "credential_required") {
      const fields: readonly ConnectorCredentialFieldRow[] = outcome.connector?.credentialFields ?? [];
      setWrite({
        provider,
        state: "credential",
        operation: "connect",
        clientRequestId,
        credential: {
          provider,
          appDisplayName: context.appDisplayName,
          fields,
        },
      });
      return;
    }
    const status = outcome.status;
    const waiting = readConnectorWaitingStatus(status);
    if (outcome.authorizationUrl) {
      setWrite({
        provider,
        state: "polling",
        operation: "connect",
        clientRequestId,
        authorizationUrl: outcome.authorizationUrl,
        ...(waiting ? { waiting } : {}),
      });
      startPolling(provider);
      return;
    }
    if (status === "connected") {
      finishWrite(provider, "succeeded", { operation: "connect" });
      return;
    }
    if (waiting) {
      setWrite({
        provider,
        state: "polling",
        operation: "connect",
        clientRequestId,
        waiting,
      });
      startPolling(provider);
      return;
    }
    if (status === "needs_reconnect" || status === "error") {
      finishWrite(provider, "failed", {
        operation: "connect",
        error: "连接失败：云端报告需要重新连接或出错。",
      });
      return;
    }
    // No authorization URL and no settled status: the cloud accepted the start,
    // so poll for the outcome like Desktop does (immediate first probe).
    setWrite({ provider, state: "polling", operation: "connect", clientRequestId });
    startPolling(provider);
  };

  return {
    getSnapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    canRead: deps.port.connectorApps !== undefined,

    async loadApps(input = {}) {
      const keyword = input.keyword?.trim() ?? "";
      const generation = ++listingGeneration;
      if (!deps.port.connectorApps) {
        set({ ...state, listing: { state: "unavailable", apps: [], keyword } });
        return;
      }
      set({ ...state, listing: { state: "loading", apps: [], keyword } });
      try {
        const answer = await call({
          action: "listConnected",
          ...(keyword ? { input: { keyword } } : {}),
        });
        if (generation !== listingGeneration) return;
        set({ ...state, listing: { state: "ready", apps: projectConnectorAppList(answer), keyword } });
      } catch (reason) {
        if (generation !== listingGeneration) return;
        set({
          ...state,
          listing: {
            state: "error",
            apps: [],
            keyword,
            error: webuiPluginFailureTextFrom(reason),
          },
        });
      }
    },

    /**
     * Open one provider's detail.
     *
     * Detail, status and tools are separate cloud reads (Desktop calls all
     * three), so they are read together but land independently: detail lands
     * first, a failed tool read is recorded as `toolsState: "error"` rather
     * than an empty list, and a failed status read leaves the status 未知.
     */
    async openDetail(provider) {
      const generation = ++detailGeneration;
      if (!deps.port.connectorApps) {
        set({
          ...state,
          detail: { provider, state: "unavailable", tools: [], toolsState: "unavailable" },
        });
        return;
      }
      set({ ...state, detail: { provider, state: "loading", tools: [], toolsState: "loading" } });
      const appPromise = call({ action: "getDetail", input: { provider } }).then(
        (answer) => ({ ok: true as const, value: projectConnectorAppDetail(answer) }),
        (reason: unknown) => ({ ok: false as const, reason }),
      );
      const statusPromise = call({ action: "getStatus", input: { provider } }).then(
        (answer) => ({ ok: true as const, value: projectConnectorStatus(answer) }),
        (reason: unknown) => ({ ok: false as const, reason }),
      );
      const toolsPromise = call({ action: "listTools", input: { provider } }).then(
        (answer) => ({ ok: true as const, value: projectConnectorTools(answer) }),
        (reason: unknown) => ({ ok: false as const, reason }),
      );
      const app = await appPromise;
      if (generation !== detailGeneration) return;
      const patch = (
        fields: Partial<Pick<WebuiConnectorDetail, "app" | "status" | "tools" | "toolsState" | "toolsError">>,
      ): void => {
        if (generation !== detailGeneration) return;
        const current = state.detail;
        if (!current || current.provider !== provider) return;
        const next: WebuiConnectorDetail = { ...current, ...fields };
        if (next.toolsState === "ready") delete (next as { toolsError?: string }).toolsError;
        set({ ...state, detail: next });
      };
      if (!app.ok) {
        set({
          ...state,
          detail: {
            provider,
            state: "error",
            tools: [],
            toolsState: "loading",
            error: webuiPluginFailureTextFrom(app.reason),
          },
        });
      } else {
        set({
          ...state,
          detail: {
            provider,
            state: "ready",
            ...(app.value ? { app: app.value } : {}),
            tools: [],
            toolsState: "loading",
          },
        });
      }
      const [status, tools] = await Promise.all([statusPromise, toolsPromise]);
      if (generation !== detailGeneration) return;
      const projectedStatus = status.ok ? projectConnectorStatus(status.value) : undefined;
      patch({
        status: projectedStatus
          ? readConnectorStatusView(
              projectedStatus.status,
              projectedStatus.statusReason ?? projectedStatus.connection?.statusReason,
            )
          : readConnectorStatus(undefined),
        ...(status.ok && status.value.connection && app.ok && app.value
          ? { app: { ...app.value, connection: { ...app.value.connection, ...status.value.connection } } }
          : {}),
      });
      if (tools.ok) {
        patch({ tools: tools.value, toolsState: "ready" });
      } else {
        patch({
          tools: [],
          toolsState: "error",
          toolsError: webuiPluginFailureTextFrom(tools.reason),
        });
      }
    },

    closeDetail() {
      detailGeneration += 1;
      if (state.detail === undefined) return;
      const next: WebuiConnectorWorkflowsState = { ...state };
      delete (next as { detail?: WebuiConnectorDetail }).detail;
      set(next);
    },

    async beginConnect(context) {
      const generation = ++writeGeneration;
      stopPolling();
      if (!deps.port.connectorApps) {
        setWrite({
          provider: context.provider,
          state: "failed",
          operation: "connect",
          error: "应用连接能力未接入",
        });
        return;
      }
      const clientRequestId = newRequestId();
      setWrite({
        provider: context.provider,
        state: "connecting",
        operation: "connect",
        clientRequestId,
      });
      try {
        const answer = await call({
          action: "connect",
          input: {
            provider: context.provider,
            origin: context.origin,
            appDisplayName: context.appDisplayName,
            ...(context.pluginName ? { pluginName: context.pluginName } : {}),
            ...(context.pluginDisplayName
              ? { pluginDisplayName: context.pluginDisplayName }
              : {}),
            clientRequestId,
          },
        });
        if (generation !== writeGeneration) return;
        const outcome = projectConnectorConnectOutcome(answer);
        if (!outcome) {
          finishWrite(context.provider, "failed", {
            operation: "connect",
            error: "连接应答无效",
          });
          return;
        }
        applyConnectOutcome(context.provider, context, outcome, clientRequestId);
      } catch (reason) {
        if (generation !== writeGeneration) return;
        finishWrite(context.provider, "failed", {
          operation: "connect",
          error: webuiPluginFailureTextFrom(reason),
        });
      }
    },

    async submitCredentials(input) {
      const generation = ++writeGeneration;
      const credential = state.write.credential;
      if (!credential || state.write.state !== "credential" || credential.provider !== input.provider) return;
      const context: ConnectorConnectContext = {
        provider: input.provider,
        origin: "management",
        appDisplayName: state.write.credential?.appDisplayName ?? input.provider,
      };
      setWrite({
        provider: input.provider,
        state: "connecting",
        operation: "connect",
        clientRequestId: input.clientRequestId,
        credential,
      });
      try {
        const answer = await call({
          action: "connectWithCredentials",
          input: {
            provider: input.provider,
            clientRequestId: input.clientRequestId,
            credentials: input.credentials.map((entry) => ({
              name: entry.name,
              value: entry.value,
            })),
          },
        });
        if (generation !== writeGeneration) return;
        const outcome = projectConnectorConnectOutcome(answer);
        if (!outcome || outcome.status === "error" || outcome.status === "needs_reconnect") {
          setWrite({ provider: input.provider, state: "credential", operation: "connect", clientRequestId: input.clientRequestId, credential, error: "凭据提交未完成，请检查后重试。" });
          return;
        }
        applyConnectOutcome(input.provider, context, outcome, input.clientRequestId);
      } catch (reason) {
        if (generation !== writeGeneration) return;
        // Only the fixed gate refusal is safe to show; other errors may contain credentials.
        const disabled = reason && typeof reason === "object" &&
          (reason as { code?: unknown }).code === "CONNECTOR_CREDENTIALS_DISABLED";
        setWrite({ provider: input.provider, state: "credential", operation: "connect", clientRequestId: input.clientRequestId, credential, error: disabled ? "提交连接器凭据不可用：此部署尚未启用连接器云端账号写入。" : "凭据提交失败，请检查后重试。" });
      }
    },

    async disconnect(provider) {
      const generation = ++writeGeneration;
      stopPolling();
      if (!deps.port.connectorApps) {
        setWrite({
          provider,
          state: "failed",
          operation: "disconnect",
          error: "应用连接能力未接入",
        });
        return;
      }
      setWrite({ provider, state: "disconnecting", operation: "disconnect" });
      try {
        const answer = await call({ action: "disconnect", input: { provider } });
        if (generation !== writeGeneration) return;
        const result = projectConnectorDisconnect(answer);
        if (result.status !== "disconnected") {
          finishWrite(provider, "failed", {
            operation: "disconnect",
            error: "断开未完成：云端未报告已断开。",
          });
          return;
        }
        const notice =
          result.revoked === false
            ? "已断开连接，但 GitHub 授权可能未完全撤销，请在 GitHub 设置中确认。"
            : "已断开连接。";
        finishWrite(provider, "succeeded", { operation: "disconnect", notice });
        await refreshDetailAfterWrite(provider);
      } catch (reason) {
        if (generation !== writeGeneration) return;
        finishWrite(provider, "failed", {
          operation: "disconnect",
          error: webuiPluginFailureTextFrom(reason),
        });
      }
    },

    clearWrite() {
      writeGeneration += 1;
      stopPolling();
      if (state.write.state === "idle") return;
      setWrite(initialConnectorWriteState);
    },

    notifyResume() {
      if (pollSettled || pollProvider === undefined) return;
      if (pollResumedAtAttempt === null) pollResumedAtAttempt = pollAttempt;
      probe();
    },

    notifyBlur() {
      if (pollSettled || pollProvider === undefined) return;
      pollResumedAtAttempt = null;
    },
  };
}
