// Cross-device Unified Approval Queue with per-seat permission evaluation.
// INVARIANT: `gui_sensitive` redline hits ALWAYS require human approval,
// even when the seat permission is set to `full-access`.

import type {
  LanHiveApprovalItem,
  LanHiveApprovalKind,
  LanHiveApprovalStatus,
  LanHiveSeatPermission,
  WebuiLanHiveSubmitApprovalRequest,
} from "../../shared/contracts/lan-hive.js";
import { randomId } from "../../shared/random-id.js";

export type LanHivePolicyDecision = "allow" | "require_approval" | "deny";

export function evaluateSeatPermission(
  permission: LanHiveSeatPermission,
  kind: LanHiveApprovalKind,
  options?: { readonly lowRisk?: boolean },
): LanHivePolicyDecision {
  // Sensitive GUI redlines are NEVER bypassed by full-access or smart mode.
  if (kind === "gui_sensitive") {
    return "require_approval";
  }
  switch (permission) {
    case "read-only":
      return "deny";
    case "ask":
      return "require_approval";
    case "smart":
      return options?.lowRisk ? "allow" : "require_approval";
    case "full-access":
      return "allow";
  }
}

export class LanHiveApprovalQueue {
  private readonly items = new Map<string, LanHiveApprovalItem>();
  private readonly listeners = new Set<() => void>();

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  listAll(): readonly LanHiveApprovalItem[] {
    return [...this.items.values()].sort((a, b) => b.requestedAt - a.requestedAt);
  }

  listPending(): readonly LanHiveApprovalItem[] {
    return this.listAll().filter((item) => item.status === "pending");
  }

  get(approvalId: string): LanHiveApprovalItem | undefined {
    return this.items.get(approvalId);
  }

  submit(
    input: WebuiLanHiveSubmitApprovalRequest & {
      readonly deviceId: string;
      readonly deviceName: string;
    },
  ): LanHiveApprovalItem {
    const item: LanHiveApprovalItem = {
      approvalId: `apr-${randomId().slice(0, 8)}`,
      ...(input.roomId ? { roomId: input.roomId } : {}),
      ...(input.taskId ? { taskId: input.taskId } : {}),
      deviceId: input.deviceId,
      deviceName: input.deviceName,
      kind: input.kind,
      title: input.title,
      detail: input.detail,
      reason: input.reason,
      status: "pending",
      requestedAt: Date.now(),
      desktopTakeoverRecommended:
        input.desktopTakeoverRecommended ?? input.kind === "gui_sensitive",
    };
    this.items.set(item.approvalId, item);
    this.emit();
    return item;
  }

  resolve(
    approvalId: string,
    decision: "approve" | "reject" | "takeover",
  ): LanHiveApprovalItem | undefined {
    const current = this.items.get(approvalId);
    if (!current) return undefined;
    const status: LanHiveApprovalStatus =
      decision === "approve"
        ? "approved"
        : decision === "takeover"
          ? "human_takeover"
          : "rejected";
    const updated: LanHiveApprovalItem = {
      ...current,
      status,
      resolvedAt: Date.now(),
    };
    this.items.set(approvalId, updated);
    this.emit();
    return updated;
  }

  clear(): void {
    this.items.clear();
    this.emit();
  }
}
