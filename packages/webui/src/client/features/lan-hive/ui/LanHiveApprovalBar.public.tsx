// Compact global approval bar rendered only when Agent Hive is enabled and
// at least one approval item is pending across local or paired LAN devices.

import { useEffect, useState, useSyncExternalStore, type ReactElement } from "react";
import { useWebuiLanHiveOwner } from "../../../bindings/lan-hive-owner-context.js";
import { WebuiButton } from "../../../ui/button.js";
import { WebuiInline } from "../../../ui/layout-primitives.js";
import { useWebuiToastError, useWebuiToastSuccess } from "../../../ui/toast.js";
import {
  hiveApprovalKindLabel,
  pendingApprovals,
} from "../projection/lan-hive-view.js";

export interface LanHiveApprovalBarProps {
  readonly onOpenDesktop?: (deviceId: string, deviceName: string) => void;
}

export function LanHiveApprovalBar({
  onOpenDesktop,
}: LanHiveApprovalBarProps): ReactElement | null {
  const owner = useWebuiLanHiveOwner();
  const [toastSuccess, setToastSuccess] = useState<string>();
  const [toastError, setToastError] = useState<string>();

  useWebuiToastSuccess(toastSuccess, { testId: "lan-hive-bar-toast-success" });
  useWebuiToastError(toastError, { testId: "lan-hive-bar-toast-error" });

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
  const pending = pendingApprovals(snapshot.approvals);
  const top = pending[0];
  if (!top) return null;

  const act = (decision: "approve" | "reject" | "takeover"): void => {
    setToastSuccess(undefined);
    setToastError(undefined);
    void owner
      .resolveApproval({ approvalId: top.approvalId, decision })
      .then((res) => {
        if (res.ok) {
          if (res.message) setToastSuccess(res.message);
        } else {
          setToastError(res.message ?? "处理失败");
        }
      });
    if (decision === "takeover" && onOpenDesktop) {
      onOpenDesktop(top.deviceId, top.deviceName);
    }
  };

  return (
    <div
      className="webui-lan-hive-approval-bar"
      data-testid="lan-hive-approval-bar"
    >
      <WebuiInline gap="small" align="center">
        <span className="webui-lan-hive-badge is-sensitive">
          待审批 {pending.length}
        </span>
        <span className="webui-lan-hive-label">
          [{hiveApprovalKindLabel(top.kind)}] {top.deviceName} · {top.title}
        </span>
      </WebuiInline>
      <WebuiInline gap="small" align="center">
        {top.desktopTakeoverRecommended && onOpenDesktop ? (
          <WebuiButton
            variant="surface-quiet"
            size="compact"
            onClick={() => act("takeover")}
          >
            跳转桌面接管
          </WebuiButton>
        ) : null}
        <WebuiButton
          variant="surface-quiet"
          size="compact"
          onClick={() => act("approve")}
        >
          批准
        </WebuiButton>
        <WebuiButton
          variant="quiet-action"
          size="compact"
          onClick={() => act("reject")}
        >
          拒绝
        </WebuiButton>
      </WebuiInline>
    </div>
  );
}
