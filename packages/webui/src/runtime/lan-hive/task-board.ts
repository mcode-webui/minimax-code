// Pure task-board helpers for Agent Hive Split & Think room modes.

import type {
  LanHiveRoom,
  LanHiveTask,
  LanHiveTaskStatus,
  WebuiLanHiveCreateTaskRequest,
} from "../../shared/contracts/lan-hive.js";
import { randomId } from "../../shared/random-id.js";

export function createHiveTaskRecord(
  input: WebuiLanHiveCreateTaskRequest,
): LanHiveTask {
  const now = Date.now();
  return {
    taskId: `task-${randomId().slice(0, 8)}`,
    roomId: input.roomId,
    title: input.title.trim() || "未命名任务",
    prompt: input.prompt,
    ...(input.assigneeDeviceId ? { assigneeDeviceId: input.assigneeDeviceId } : {}),
    actionKind: input.actionKind ?? (input.guiTool ? "gui" : "think"),
    ...(input.guiTool ? { guiTool: input.guiTool } : {}),
    ...(input.guiArgs ? { guiArgs: input.guiArgs } : {}),
    status: "todo",
    createdAt: now,
    updatedAt: now,
  };
}

export function patchHiveTask(
  tasks: readonly LanHiveTask[],
  taskId: string,
  patch: {
    readonly status?: LanHiveTaskStatus;
    readonly assigneeDeviceId?: string;
    readonly output?: string;
    readonly error?: string;
  },
): readonly LanHiveTask[] {
  const now = Date.now();
  return tasks.map((task) => {
    if (task.taskId !== taskId) return task;
    return {
      ...task,
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.assigneeDeviceId !== undefined
        ? { assigneeDeviceId: patch.assigneeDeviceId }
        : {}),
      ...(patch.output !== undefined ? { output: patch.output } : {}),
      ...(patch.error !== undefined ? { error: patch.error } : {}),
      updatedAt: now,
    };
  });
}

export function buildThinkComparisonTasks(
  room: LanHiveRoom,
  prompt: string,
): readonly LanHiveTask[] {
  return room.seats.map((seat) =>
    createHiveTaskRecord({
      roomId: room.roomId,
      title: `独立思考 · ${seat.deviceName}`,
      prompt,
      assigneeDeviceId: seat.deviceId,
      actionKind: "think",
    }),
  );
}
