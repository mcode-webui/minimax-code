// Runtime harness adapter for LAN Mesh, LAN Desktop, and Agent Hive.
// Instantiates services lazily behind the default-off feature flag so disabled hosts
// open zero sockets, zero timers, and zero native worker processes.

import { homedir } from "node:os";
import { join } from "node:path";
import { PermissionReply } from "@mavis/local-runtime-v2/cli-service";
import type { LanDesktopToolAdapter } from "@mavis/local-runtime-v2/process-local";
import type { LanHiveTask } from "../../shared/contracts/lan-hive.js";
import type { WebuiHarnessPort } from "../port.js";
import type {
  WebuiLanHiveRuntime,
  WebuiRuntimeHostHandle,
} from "./host-contract.js";
import {
  createLanMeshService,
  type LanMeshServiceOptions,
} from "../lan-mesh/service.js";
import { createLanDesktopService } from "../lan-desktop/service.js";
import type { LanDesktopNativeBackend } from "../lan-desktop/win32-bridge.js";
import {
  createLanHiveCoordinator,
  type LanHiveTaskExecutor,
} from "../lan-hive/coordinator.js";

const DEFAULT_HIVE_TASK_TIMEOUT_MS = 270_000;

type LanHiveHarnessMembers = Pick<
  WebuiHarnessPort,
  | "lanMeshGetSettings"
  | "lanMeshSetSettings"
  | "lanMeshListDevices"
  | "lanMeshGetPairingQr"
  | "lanMeshRequestPair"
  | "lanMeshRespondPair"
  | "lanMeshUnpair"
  | "lanDesktopGetStatus"
  | "lanDesktopSetBrake"
  | "lanDesktopSendInput"
  | "lanDesktopWatchFrames"
  | "lanDesktopGetUiTree"
  | "lanDesktopInvokeTool"
  | "lanHiveGetSnapshot"
  | "lanHiveCreateRoom"
  | "lanHiveDeleteRoom"
  | "lanHiveSetSeatPermission"
  | "lanHiveCreateTask"
  | "lanHiveUpdateTask"
  | "lanHiveDispatchRoom"
  | "lanHiveSubmitApproval"
  | "lanHiveResolveApproval"
  | "lanHiveWatchState"
>;

export interface CreateWebuiLanHiveRuntimeOptions {
  readonly dataDir: string;
  readonly getAccountId?: () => Promise<string | undefined> | string | undefined;
  readonly desktopBackend?: LanDesktopNativeBackend;
  readonly mesh?: Omit<LanMeshServiceOptions, "dataDir">;
  readonly taskTimeoutMs?: number;
}

export function buildHiveTaskPrompt(
  task: LanHiveTask,
  deviceName: string,
): string {
  switch (task.actionKind) {
    case "shell":
      return `[Agent Hive Shell 任务 · 节点 ${deviceName}]\n请在本机执行以下命令行/脚本任务，并返回真实执行输出与结果摘要：\n${task.prompt}`;
    case "file":
      return `[Agent Hive 文件任务 · 节点 ${deviceName}]\n请在本机执行以下文件任务，并返回真实执行结果摘要：\n${task.prompt}`;
    case "gui":
      return `[Agent Hive 桌面任务 · 节点 ${deviceName}]\n请使用本机的 desktop_* 工具完成以下桌面操作，并返回真实结果：\n${task.prompt}`;
    default:
      return task.prompt;
  }
}

function readMessageText(message: Record<string, unknown>): string {
  const candidates = [message.msgContent, message.msg_content, message.content];
  for (const raw of candidates) {
    if (typeof raw === "string" && raw.trim().length > 0) return raw;
    if (Array.isArray(raw)) {
      const joined = raw
        .map((part) =>
          part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"
            ? (part as { text: string }).text
            : "",
        )
        .filter(Boolean)
        .join("\n");
      if (joined.trim().length > 0) return joined;
    }
  }
  return "";
}

function extractFrameText(parsed: Record<string, unknown>): {
  readonly delta?: string;
  readonly committed?: string;
  readonly error?: string;
} {
  const data =
    parsed.data && typeof parsed.data === "object"
      ? (parsed.data as Record<string, unknown>)
      : parsed;
  if (typeof data.error === "string" && data.error.trim().length > 0) {
    return { error: data.error };
  }
  if (data.status === "failed") {
    const code = typeof data.errorSource === "string" ? data.errorSource : "";
    return { error: code ? `目标节点 Agent 回合失败 (${code})` : "目标节点 Agent 回合失败" };
  }
  const chunk =
    data.agent_message_chunk && typeof data.agent_message_chunk === "object"
      ? (data.agent_message_chunk as Record<string, unknown>)
      : undefined;
  if (chunk) {
    const text = readMessageText(chunk);
    if (text) return { delta: text };
  }
  const committed =
    data.agent_message && typeof data.agent_message === "object"
      ? (data.agent_message as Record<string, unknown>)
      : undefined;
  if (committed) {
    if (committed.finish_reason === "error" || committed.finishReason === "error") {
      return { error: readMessageText(committed) || "目标节点 Agent 执行失败" };
    }
    const text = readMessageText(committed);
    if (text) return { committed: text };
  }
  return {};
}

export function createRuntimeHiveTaskExecutor(
  getHost: () => WebuiRuntimeHostHandle | undefined,
  options?: { readonly taskTimeoutMs?: number },
): LanHiveTaskExecutor {
  const timeoutMs = options?.taskTimeoutMs ?? DEFAULT_HIVE_TASK_TIMEOUT_MS;

  return async (task, ctx) => {
    // Explicit structured GUI tool call runs directly through the guarded desktop service.
    if (task.actionKind === "gui" && task.guiTool) {
      const res = await ctx.desktop.invokeTool({
        deviceId: ctx.deviceId,
        tool: task.guiTool,
        args: task.guiArgs,
        approvedOverride: ctx.approvedOverride,
      });
      if (res.ok) {
        return {
          ok: true,
          output: JSON.stringify({
            tool: task.guiTool,
            device: ctx.deviceName,
            result: res.data,
          }),
        };
      }
      return {
        ok: false,
        code: res.code,
        status: res.status,
        error: res.message ?? `GUI tool ${task.guiTool} failed`,
        sensitiveReason: res.sensitiveHit?.reason,
        ...(res.sensitiveHit?.approvalId
          ? { approvalId: res.sensitiveHit.approvalId }
          : {}),
      };
    }

    const cliService = getHost()?.cliService;
    if (!cliService) {
      return {
        ok: false,
        status: 503,
        code: "RUNTIME_UNAVAILABLE",
        error: "当前节点未连接 Agent Runtime，无法执行该任务。",
      };
    }

    let sessionId: string | undefined;
    let agentName = "main";
    try {
      const created = await cliService.createSession(
        {
          name: "main",
        },
        {},
      );
      sessionId = created.session?.sessionId;
      agentName = created.session?.agentName ?? "main";
    } catch (error) {
      return {
        ok: false,
        status: 500,
        code: "SESSION_CREATE_FAILED",
        error:
          error instanceof Error
            ? `无法在目标节点创建 Runtime 会话: ${error.message}`
            : String(error),
      };
    }
    if (!sessionId) {
      return {
        ok: false,
        status: 500,
        code: "SESSION_CREATE_FAILED",
        error: "无法在目标节点创建 Runtime 会话",
      };
    }

    const controller = new AbortController();
    const permAbort = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    timer.unref?.();

    const activeSessionId = sessionId;
    const allowPermissions =
      ctx.seatPermission === "full-access" || ctx.approvedOverride === true;

    // Watch session-scoped permission requests and route ask/smart seats to the
    // Unified Approval Queue without blocking the event stream.
    let permTask: Promise<void> | undefined;
    if (
      typeof cliService.watchEvents === "function" &&
      typeof cliService.replyPermission === "function"
    ) {
      permTask = (async () => {
        const handledRequestIds = new Set<string>();
        const inFlightReplies = new Set<Promise<void>>();
        try {
          for await (const event of cliService.watchEvents(permAbort.signal)) {
            if (permAbort.signal.aborted) break;
            if (event.type !== "permission.ask") continue;
            const payload = event.payload as Record<string, unknown> | undefined;
            if (payload?.sessionId !== activeSessionId) continue;
            const requestId =
              typeof payload.requestId === "string" ? payload.requestId : "";
            if (!requestId || handledRequestIds.has(requestId)) continue;
            handledRequestIds.add(requestId);

            const replyAgentName =
              typeof payload.agentName === "string" && payload.agentName.trim()
                ? payload.agentName
                : agentName;

            const replyPromise = (async () => {
              let reply: PermissionReply;
              if (allowPermissions) {
                reply = PermissionReply.AllowOnce;
              } else if (
                ctx.seatPermission === "read-only" ||
                !ctx.requestRuntimeApproval
              ) {
                reply = PermissionReply.Deny;
              } else {
                const toolLabel =
                  typeof payload.toolName === "string" && payload.toolName.trim()
                    ? payload.toolName
                    : typeof payload.permission === "string" && payload.permission.trim()
                      ? payload.permission
                      : typeof payload.title === "string" && payload.title.trim()
                        ? payload.title
                        : "Runtime 工具权限";
                const toolDesc =
                  typeof payload.toolDescription === "string" && payload.toolDescription.trim()
                    ? payload.toolDescription.trim()
                    : typeof payload.description === "string" && payload.description.trim()
                      ? payload.description.trim()
                      : "";
                const toolInput =
                  typeof payload.toolInput === "string" && payload.toolInput.trim()
                    ? payload.toolInput.trim()
                    : typeof payload.command === "string" && payload.command.trim()
                      ? payload.command.trim()
                      : "";
                const ruleSummary = Array.isArray(payload.ruleContents)
                  ? payload.ruleContents
                      .filter((entry): entry is string => typeof entry === "string")
                      .map((entry) => entry.trim())
                      .filter(Boolean)
                      .join("; ")
                  : "";
                const detailParts: string[] = [];
                for (const part of [toolDesc, toolInput, ruleSummary]) {
                  if (part && !detailParts.includes(part)) detailParts.push(part);
                }
                const detailText =
                  detailParts.length > 0 ? detailParts.join("\n") : task.prompt;
                const payloadReason =
                  typeof payload.reason === "string" ? payload.reason.trim() : "";
                const reason = payloadReason
                  ? `席位策略 (${ctx.seatPermission ?? "ask"}) 要求人工确认后再在「${ctx.deviceName}」执行该工具：${payloadReason}`
                  : `席位策略 (${ctx.seatPermission ?? "ask"}) 要求人工确认后再在「${ctx.deviceName}」执行该工具。`;
                const kind: "shell" | "file" =
                  /^(write|edit|patch|delete|rm|file|multi_edit|notebook_edit)/iu.test(
                    toolLabel,
                  )
                    ? "file"
                    : "shell";

                const decision = await ctx.requestRuntimeApproval({
                  kind,
                  title: `${task.title} · 请求权限 (${toolLabel})`,
                  detail: detailText,
                  reason,
                  signal: permAbort.signal,
                });
                if (permAbort.signal.aborted) return;
                reply =
                  decision === "approve"
                    ? PermissionReply.AllowOnce
                    : PermissionReply.Deny;
              }

              await cliService
                .replyPermission({
                  name: replyAgentName,
                  requestId,
                  reply,
                })
                .catch(() => undefined);
            })().finally(() => {
              inFlightReplies.delete(replyPromise);
            });
            inFlightReplies.add(replyPromise);
          }
        } catch {
          // Stream closed or aborted on teardown.
        } finally {
          await Promise.allSettled([...inFlightReplies]);
        }
      })();
    }

    let streamedText = "";
    let committedText = "";
    let streamError: string | undefined;

    try {
      const streamResult = await cliService.sendMessage(
        {
          id: activeSessionId,
          content: buildHiveTaskPrompt(task, ctx.deviceName),
        },
        { signal: controller.signal },
      );
      if (!streamResult.ok) {
        return {
          ok: false,
          status: streamResult.status,
          code: streamResult.body?.key ?? "RUNTIME_TURN_REJECTED",
          error:
            streamResult.body?.message ?? "目标节点 Runtime 拒绝了任务执行请求",
        };
      }

      for await (const frame of streamResult.source) {
        if (controller.signal.aborted) break;
        const raw =
          frame && typeof frame === "object"
            ? (frame as unknown as Record<string, unknown>)
            : undefined;
        const dataJson = typeof raw?.dataJson === "string" ? raw.dataJson : undefined;
        if (!dataJson) continue;
        try {
          const parsed = JSON.parse(dataJson) as Record<string, unknown>;
          const extracted = extractFrameText(parsed);
          if (extracted.delta) streamedText += extracted.delta;
          if (extracted.committed) committedText = extracted.committed;
          if (extracted.error) streamError = extracted.error;
        } catch {
          // Ignore non-JSON frame payloads.
        }
      }

      if (timedOut) {
        await cliService.abortSession({ id: activeSessionId }).catch(() => undefined);
        return {
          ok: false,
          status: 504,
          code: "RUNTIME_TASK_TIMEOUT",
          error: "目标节点任务执行超时",
        };
      }

      let historyText = "";
      let historyError = false;
      try {
        const history = await cliService.getMessages({ id: activeSessionId }, {});
        const messages = history.messages ?? [];
        for (let i = messages.length - 1; i >= 0; i--) {
          const msg = messages[i] as unknown as Record<string, unknown>;
          if (msg.role !== "assistant") continue;
          const finishReason = msg.finishReason ?? msg.finish_reason;
          if (finishReason === "error") {
            historyError = true;
          }
          historyText = readMessageText(msg);
          break;
        }
      } catch {
        // Minimal test stubs may omit getMessages; fall back to streamed frames.
      }

      if (historyError) {
        return {
          ok: false,
          code: "RUNTIME_TURN_FAILED",
          error: historyText || streamError || "目标节点 Agent 执行失败",
        };
      }

      const output = (historyText || committedText || streamedText).trim();
      if (!output) {
        if (streamError) {
          return {
            ok: false,
            code: "RUNTIME_TURN_FAILED",
            error: streamError,
          };
        }
        return {
          ok: false,
          code: "RUNTIME_EMPTY_RESPONSE",
          error: "目标节点 Runtime 已完成执行，但未返回文本结果",
        };
      }

      return { ok: true, output };
    } catch (error) {
      if (timedOut) {
        await cliService.abortSession({ id: activeSessionId }).catch(() => undefined);
        return {
          ok: false,
          status: 504,
          code: "RUNTIME_TASK_TIMEOUT",
          error: "目标节点任务执行超时",
        };
      }
      return {
        ok: false,
        code: "RUNTIME_TURN_FAILED",
        error: error instanceof Error ? error.message : String(error),
      };
    } finally {
      clearTimeout(timer);
      permAbort.abort();
      await permTask?.catch(() => undefined);
      await cliService
        .archiveSession?.({ id: activeSessionId, archived: true }, {})
        .catch(() => undefined);
    }
  };
}

export function createWebuiLanHiveRuntime(
  options: CreateWebuiLanHiveRuntimeOptions,
): WebuiLanHiveRuntime {
  let attachedHost: WebuiRuntimeHostHandle | undefined;
  let disposePromise: Promise<void> | undefined;

  const getAccountId = options.mesh?.getAccountId ?? options.getAccountId;
  const mesh = createLanMeshService({
    ...options.mesh,
    dataDir: options.dataDir,
    ...(getAccountId ? { getAccountId } : {}),
  });
  const desktop = createLanDesktopService({
    mesh,
    ...(options.desktopBackend ? { backend: options.desktopBackend } : {}),
  });
  const hive = createLanHiveCoordinator({
    dataDir: options.dataDir,
    mesh,
    desktop,
    taskExecutor: createRuntimeHiveTaskExecutor(() => attachedHost, {
      ...(options.taskTimeoutMs ? { taskTimeoutMs: options.taskTimeoutMs } : {}),
    }),
  });
  const toolAdapter: LanDesktopToolAdapter = {
    isEnabled: () => mesh.isEnabled(),
    listDevices: () => mesh.listDevices(),
    invokeTool: (request) => desktop.invokeTool(request),
  };

  return {
    mesh,
    desktop,
    hive,
    toolAdapter,
    attachHost: (host) => {
      attachedHost = host;
    },
    dispose: () => {
      disposePromise ??= (async () => {
        await hive.dispose();
        await desktop.dispose();
        await mesh.dispose();
      })();
      return disposePromise;
    },
  };
}

function bindLanHiveMembers(runtime: WebuiLanHiveRuntime): LanHiveHarnessMembers {
  const { mesh, desktop, hive } = runtime;
  return {
    lanMeshGetSettings: () => mesh.getSettings(),
    lanMeshSetSettings: (request) => mesh.setSettings(request),
    lanMeshListDevices: () => mesh.listDevices(),
    lanMeshGetPairingQr: () => mesh.getPairingQr(),
    lanMeshRequestPair: (request) => mesh.requestPair(request),
    lanMeshRespondPair: (request) => mesh.respondPair(request),
    lanMeshUnpair: (request) => mesh.unpair(request),
    lanDesktopGetStatus: (request) => desktop.getStatus(request),
    lanDesktopSetBrake: (request) => desktop.setBrake(request),
    lanDesktopSendInput: (request) => desktop.sendInput(request),
    lanDesktopWatchFrames: (request, signal) =>
      desktop.watchFrames(request, signal),
    lanDesktopGetUiTree: (request) => desktop.getUiTree(request),
    lanDesktopInvokeTool: (request) => desktop.invokeTool(request),
    lanHiveGetSnapshot: () => hive.getSnapshot(),
    lanHiveCreateRoom: (request) => hive.createRoom(request),
    lanHiveDeleteRoom: (request) => hive.deleteRoom(request.roomId),
    lanHiveSetSeatPermission: (request) => hive.setSeatPermission(request),
    lanHiveCreateTask: (request) => hive.createTask(request),
    lanHiveUpdateTask: (request) => hive.updateTask(request),
    lanHiveDispatchRoom: (request) => hive.dispatchRoom(request),
    lanHiveSubmitApproval: (request) => hive.submitApproval(request),
    lanHiveResolveApproval: (request) => hive.resolveApproval(request),
    lanHiveWatchState: (signal) => hive.watchState(signal),
  };
}

export function createLanHiveHarnessAdapter(
  host: WebuiRuntimeHostHandle,
  registerDispose?: (dispose: () => Promise<void>) => void,
): LanHiveHarnessMembers {
  if (host.lanHive) {
    host.lanHive.attachHost(host);
    return bindLanHiveMembers(host.lanHive);
  }
  const dataDir = host.dataDir ?? join(homedir(), ".minimax");
  const runtime = createWebuiLanHiveRuntime({
    dataDir,
    getAccountId: async () => {
      const cred = await host.getAuthCredential?.();
      return cred?.realUserID;
    },
  });
  runtime.attachHost(host);
  registerDispose?.(() => runtime.dispose());
  return bindLanHiveMembers(runtime);
}
