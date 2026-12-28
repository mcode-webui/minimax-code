// Published Agent Hive panel: multi-machine Split/Think rooms, per-seat
// permission policies, shared task board, and Unified Approval Queue.

import { useEffect, useState, useSyncExternalStore, type ReactElement } from "react";
import type {
  LanHiveRoomMode,
  LanHiveSeatPermission,
} from "../../../../shared/contracts/lan-hive.js";
import { useWebuiLanHiveOwner } from "../../../bindings/lan-hive-owner-context.js";
import { WebuiButton } from "../../../ui/button.js";
import { WebuiTextInput } from "../../../ui/field.js";
import { WebuiDisclosure } from "../../../ui/page.js";
import { FeedbackEmpty } from "../../../ui/feedback.js";
import { WebuiInline, WebuiStack } from "../../../ui/layout-primitives.js";
import { useWebuiToastError, useWebuiToastSuccess } from "../../../ui/toast.js";
import {
  HIVE_PERMISSION_OPTIONS,
  hiveApprovalKindLabel,
  hiveModeLabel,
  hiveTaskStatusLabel,
  pendingApprovals,
} from "../projection/lan-hive-view.js";

export interface LanHivePanelProps {
  readonly onOpenDesktop?: (deviceId: string, deviceName: string) => void;
}

export function LanHivePanel({ onOpenDesktop }: LanHivePanelProps): ReactElement | null {
  const owner = useWebuiLanHiveOwner();
  const [roomName, setRoomName] = useState("双机蜂巢协作");
  const [roomMode, setRoomMode] = useState<LanHiveRoomMode>("split");
  const [taskDrafts, setTaskDrafts] = useState<Record<string, string>>({});
  const [createOpen, setCreateOpen] = useState(false);
  const [toastSuccess, setToastSuccess] = useState<string>();
  const [toastError, setToastError] = useState<string>();

  useWebuiToastSuccess(toastSuccess, { testId: "lan-hive-toast-success" });
  useWebuiToastError(toastError, { testId: "lan-hive-toast-error" });

  const snapshot = useSyncExternalStore(
    owner ? owner.subscribe : () => () => undefined,
    owner
      ? owner.getSnapshot
      : () => ({
          status: "unavailable" as const,
          enabled: false,
          devices: [],
          rooms: [],
          approvals: [],
        }),
    owner
      ? owner.getSnapshot
      : () => ({
          status: "unavailable" as const,
          enabled: false,
          devices: [],
          rooms: [],
          approvals: [],
        }),
  );

  useEffect(() => {
    if (!owner) return;
    void owner.load();
  }, [owner]);

  if (!owner || !snapshot.enabled) return null;

  const runAction = async (
    action: () => Promise<{ readonly ok: boolean; readonly message?: string }>,
  ): Promise<void> => {
    setToastSuccess(undefined);
    setToastError(undefined);
    const res = await action();
    if (res.ok) {
      if (res.message) setToastSuccess(res.message);
    } else {
      setToastError(res.message ?? "操作失败");
    }
  };

  const pending = pendingApprovals(snapshot.approvals);
  const selectableDeviceIds = snapshot.devices
    .filter((d) => d.isLocal || d.paired)
    .map((d) => d.deviceId);

  return (
    <div className="webui-lan-hive-panel" data-testid="lan-hive-panel">
      <WebuiInline gap="small" align="center" justify="between">
        <h3 className="webui-lan-hive-section-title">
          Agent Hive 多机蜂巢房间
        </h3>
        <WebuiButton
          variant="surface-quiet"
          size="compact"
          data-testid="lan-hive-toggle-create"
          onClick={() => setCreateOpen((open) => !open)}
        >
          新建房间
        </WebuiButton>
      </WebuiInline>

      <WebuiDisclosure open={createOpen} axis="vertical">
        <div className="webui-lan-hive-card" data-testid="lan-hive-create-box">
          <WebuiTextInput
            value={roomName}
            aria-label="蜂巢房间名称"
            placeholder="房间名称"
            data-testid="lan-hive-room-name"
            onChange={(event) => setRoomName(event.currentTarget.value)}
          />
          <WebuiInline gap="small" align="center" justify="between">
            <WebuiInline gap="small">
              <WebuiButton
                variant="segmented"
                size="compact"
                aria-pressed={roomMode === "split"}
                onClick={() => setRoomMode("split")}
              >
                Split 分工看板
              </WebuiButton>
              <WebuiButton
                variant="segmented"
                size="compact"
                aria-pressed={roomMode === "think"}
                onClick={() => setRoomMode("think")}
              >
                Think 并行对比
              </WebuiButton>
            </WebuiInline>
            <WebuiButton
              variant="surface-quiet"
              size="compact"
              data-testid="lan-hive-create-submit"
              onClick={() => {
                setCreateOpen(false);
                void runAction(() =>
                  owner.createRoom({
                    name: roomName.trim() || "双机蜂巢协作",
                    mode: roomMode,
                    deviceIds: selectableDeviceIds,
                    defaultPermission: "ask",
                  }),
                );
              }}
            >
              创建（{selectableDeviceIds.length} 台设备）
            </WebuiButton>
          </WebuiInline>
        </div>
      </WebuiDisclosure>

      {pending.length > 0 ? (
        <div className="webui-lan-hive-card" data-testid="lan-hive-approval-queue">
          <h4 className="webui-lan-hive-section-title">
            统一待审批队列（{pending.length}）
          </h4>
          {pending.map((item) => (
            <div
              key={item.approvalId}
              className="webui-lan-hive-approval-row"
              data-testid={`lan-hive-approval-${item.approvalId}`}
            >
              <div className="webui-lan-hive-meta">
                <WebuiInline gap="small" align="center">
                  <span className="webui-lan-hive-label">{item.title}</span>
                  <span
                    className={`webui-lan-hive-badge${item.kind === "gui_sensitive" ? " is-sensitive" : ""}`}
                  >
                    {hiveApprovalKindLabel(item.kind)}
                  </span>
                  <span className="webui-lan-hive-sub">{item.deviceName}</span>
                </WebuiInline>
                <span className="webui-lan-hive-sub">{item.reason}</span>
              </div>
              <WebuiInline gap="small">
                {item.desktopTakeoverRecommended && onOpenDesktop ? (
                  <WebuiButton
                    variant="surface-quiet"
                    size="compact"
                    onClick={() => {
                      void runAction(() =>
                        owner.resolveApproval({
                          approvalId: item.approvalId,
                          decision: "takeover",
                        }),
                      );
                      onOpenDesktop(item.deviceId, item.deviceName);
                    }}
                  >
                    接管桌面
                  </WebuiButton>
                ) : null}
                <WebuiButton
                  variant="surface-quiet"
                  size="compact"
                  onClick={() =>
                    void runAction(() =>
                      owner.resolveApproval({
                        approvalId: item.approvalId,
                        decision: "approve",
                      }),
                    )
                  }
                >
                  批准
                </WebuiButton>
                <WebuiButton
                  variant="quiet-action"
                  size="compact"
                  onClick={() =>
                    void runAction(() =>
                      owner.resolveApproval({
                        approvalId: item.approvalId,
                        decision: "reject",
                      }),
                    )
                  }
                >
                  拒绝
                </WebuiButton>
              </WebuiInline>
            </div>
          ))}
        </div>
      ) : null}

      {snapshot.rooms.length === 0 ? (
        <FeedbackEmpty
          title="尚未创建蜂巢房间"
          description="点击「新建房间」拉起本机与已配对的同账号局域网设备进行 Split 分工或 Think 独立对比。"
        />
      ) : (
        <WebuiStack gap="medium">
          {snapshot.rooms.map((room) => {
            const draft = taskDrafts[room.roomId] ?? "";
            return (
              <div
                key={room.roomId}
                className="webui-lan-hive-card"
                data-testid={`lan-hive-room-${room.roomId}`}
              >
                <WebuiInline gap="small" align="center" justify="between">
                  <WebuiInline gap="small" align="center">
                    <span className="webui-lan-hive-label">{room.name}</span>
                    <span className="webui-lan-hive-badge">
                      {hiveModeLabel(room.mode)}
                    </span>
                  </WebuiInline>
                  <WebuiInline gap="small">
                    <WebuiButton
                      variant="surface-quiet"
                      size="compact"
                      onClick={() =>
                        void runAction(() =>
                          owner.dispatchRoom({
                            roomId: room.roomId,
                            ...(room.mode === "think" && draft.trim()
                              ? { prompt: draft.trim() }
                              : {}),
                          }),
                        )
                      }
                    >
                      并行派发
                    </WebuiButton>
                    <WebuiButton
                      variant="quiet-action"
                      size="compact"
                      onClick={() =>
                        void runAction(() => owner.deleteRoom(room.roomId))
                      }
                    >
                      删除
                    </WebuiButton>
                  </WebuiInline>
                </WebuiInline>

                <WebuiStack gap="small">
                  {room.seats.map((seat) => (
                    <div key={seat.deviceId} className="webui-lan-hive-seat-row">
                      <div className="webui-lan-hive-meta">
                        <span className="webui-lan-hive-label">
                          {seat.deviceName}
                          {seat.isLocal ? " (本机)" : ""}
                        </span>
                        <span className="webui-lan-hive-sub">
                          敏感 GUI 红线在所有权限策略下都会强制拦截
                        </span>
                      </div>
                      <WebuiInline gap="small">
                        {HIVE_PERMISSION_OPTIONS.map((opt) => (
                          <WebuiButton
                            key={opt.value}
                            variant="segmented"
                            size="compact"
                            aria-pressed={seat.permission === opt.value}
                            onClick={() =>
                              void runAction(() =>
                                owner.setSeatPermission({
                                  roomId: room.roomId,
                                  deviceId: seat.deviceId,
                                  permission: opt.value as LanHiveSeatPermission,
                                }),
                              )
                            }
                          >
                            {opt.label}
                          </WebuiButton>
                        ))}
                      </WebuiInline>
                    </div>
                  ))}
                </WebuiStack>

                <WebuiInline gap="small">
                  <WebuiTextInput
                    className="min-w-0 flex-1"
                    value={draft}
                    aria-label={
                      room.mode === "think" ? "输入对比思考题目" : "添加任务到共享看板"
                    }
                    placeholder={
                      room.mode === "think"
                        ? "输入问题，点「并行派发」让所有节点独立作答…"
                        : "输入任务内容，添加到共享任务看板…"
                    }
                    onChange={(event) =>
                      setTaskDrafts((prev) => ({
                        ...prev,
                        [room.roomId]: event.currentTarget.value,
                      }))
                    }
                  />
                  {room.mode === "split" ? (
                    <WebuiButton
                      variant="surface-quiet"
                      size="compact"
                      disabled={!draft.trim()}
                      onClick={() => {
                        const text = draft.trim();
                        setTaskDrafts((prev) => ({ ...prev, [room.roomId]: "" }));
                        void runAction(() =>
                          owner.createTask({
                            roomId: room.roomId,
                            title: text.slice(0, 24),
                            prompt: text,
                            assigneeDeviceId: room.seats[0]?.deviceId,
                            actionKind: "think",
                          }),
                        );
                      }}
                    >
                      添加任务
                    </WebuiButton>
                  ) : null}
                </WebuiInline>

                {room.tasks.length > 0 ? (
                  <WebuiStack gap="small">
                    {room.tasks.map((task) => (
                      <div key={task.taskId} className="webui-lan-hive-task-row">
                        <div className="webui-lan-hive-meta">
                          <WebuiInline gap="small" align="center">
                            <span className="webui-lan-hive-label">{task.title}</span>
                            <span className="webui-lan-hive-badge">
                              {hiveTaskStatusLabel(task.status)}
                            </span>
                          </WebuiInline>
                          <span className="webui-lan-hive-sub">
                            {task.output ?? task.error ?? task.prompt}
                          </span>
                        </div>
                      </div>
                    ))}
                  </WebuiStack>
                ) : null}
              </div>
            );
          })}
        </WebuiStack>
      )}
    </div>
  );
}
