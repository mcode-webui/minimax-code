// The Mini App picker opened inside the conversation's workspace panel.
//
// Same listing as the unified apps page — one owner, one read — so a row here
// and a card there cannot disagree about what is running. The picker's own job
// is small: show the startable rows with their state, start the one that was
// chosen inside the tab that asked for it, and name the running ones when the
// runtime refuses a fourth.
//
// It opens the view by asking its owner to start the Mini App and then telling
// the workspace which tab to open. That direction is ADR 0020's: the business
// issues the workspace panel's own command, it never reaches into the panel's
// state.

import { useState, type ReactElement } from "react";

import {
  useWebuiMiniAppWorkflows,
  useWebuiMiniAppWorkflowsState,
  useWebuiMiniAppListingInterest,
} from "../bindings/use-miniapp-workflows.js";
import {
  webuiMiniAppCapacityText,
  webuiMiniAppFailureCodeText,
  webuiMiniAppRefusalText,
} from "../projection/miniapp-view.js";
import { WebuiIconChevronRight, WebuiIconSites } from "../../../shell/icons.js";
import { FeedbackEmpty, FeedbackLiveRegion } from "../../../ui/feedback.js";
import { useWebuiToastError } from "../../../ui/toast.js";
import { WebuiButton } from "../../../ui/button.js";
import {
  PluginRow,
  PluginRowActions,
  PluginRowCopy,
  PluginRowIcon,
  PluginRowList,
} from "../../plugins/ui/PluginRow.public.js";
import { webuiPluginIconSource } from "../../plugins/ui/PluginIconSource.public.js";

/**
 * A start this row's Mini App refused.
 *
 * The refusal is a fact about the row; the client says it once instead of
 * drawing it in the row, so each refused row needs its own notice.
 */
function MiniAppPickerRefusal({
  pluginId,
  text,
}: {
  readonly pluginId: string;
  readonly text: string;
}): null {
  useWebuiToastError(text, { testId: `miniapp-picker-refusal-${pluginId}` });
  return null;
}

export interface MiniAppPickerProps {
  /** The session the chosen Mini App's view belongs to. */
  readonly sessionId?: string;
  /** Called once a Mini App is started, with the plugin the tab is for. */
  readonly onOpened: (pluginId: string) => void;
  readonly onClose?: () => void;
  readonly onManage?: () => void;
  /** Opens the unified apps page on its creation surface. */
  readonly onCreate?: () => void;
}

export function MiniAppPicker({ sessionId, onOpened, onClose, onManage, onCreate }: MiniAppPickerProps): ReactElement {
  const workflows = useWebuiMiniAppWorkflows();
  const state = useWebuiMiniAppWorkflowsState();
  const { loading } = state.listing;
  useWebuiMiniAppListingInterest("catalogue");
  // Only a startable package belongs here: the picker exists to open one, and a
  // disabled Mini App cannot be opened — the unified apps page is where it is
  // enabled, and this surface would otherwise offer an action that always fails.
  const rows = state.listing.rows.filter((row) => row.enabled);
  const refused = Object.values(state.refusals);
  const capacityRefused = refused.some((refusal) => refusal.code === "BUSY");
  /* The capacity that was reached is an event, not a state: it is said once,
   * and the picker keeps the rows it has. */
  useWebuiToastError(capacityRefused ? webuiMiniAppCapacityText(rows) : undefined, {
    testId: "miniapp-picker-capacity",
  });

  return (
    <div className="webui-miniapp-picker" data-testid="miniapp-picker">
      <div className="webui-miniapp-picker-scroll">
      <div className="webui-miniapp-picker-heading">
        <h1>我的 Mini App</h1>
        <WebuiButton variant="quiet-highlight" size="inline" type="button" onClick={onManage} disabled={!onManage}>
          管理 <WebuiIconChevronRight />
        </WebuiButton>
        {onClose ? (
          <WebuiButton variant="secondary" size="compact" type="button" onClick={onClose}>
            取消
          </WebuiButton>
        ) : null}
      </div>
      {state.unavailable ? <FeedbackEmpty className="webui-plugin-empty" title={state.unavailable} /> : null}
      {loading && rows.length === 0 ? (
        // 加载中是一个要被听到的状态，播报通道交给共享契约。
        <FeedbackLiveRegion className="webui-plugin-empty">加载中…</FeedbackLiveRegion>
      ) : null}
      {!state.unavailable && !loading && rows.length === 0 ? (
        <FeedbackEmpty className="webui-plugin-empty" title={"暂无已安装的 Mini App"} />
      ) : null}
      {/* A refused fourth start says which applications are using the capacity,
          and each of them carries the stop button that frees one. */}
      <PluginRowList>
        {rows.map((row) => {
          const refusal = state.refusals[row.pluginId];
          const src = webuiPluginIconSource(row.iconUrl);
          return (
            <PluginRow className="webui-miniapp-picker-row" key={`picker-${row.pluginId}`} testId={`miniapp-picker-row-${row.pluginId}`}>
              <PluginRowIcon className="webui-miniapp-picker-icon">
                {src ? (
                  <>
                    <img
                      src={src}
                      alt=""
                      loading="lazy"
                      onError={(event) => {
                        event.currentTarget.style.display = "none";
                        event.currentTarget.nextElementSibling?.removeAttribute("hidden");
                      }}
                    />
                    <span hidden>
                      <WebuiIconSites />
                    </span>
                  </>
                ) : (
                  <WebuiIconSites />
                )}
              </PluginRowIcon>
              <PluginRowCopy>
                <h2>{row.name}</h2>
                <p>{row.description || row.pluginId}</p>
                <span className="webui-miniapp-picker-status" data-status={row.status}>
                  {row.statusLabel}{row.errorCode ? `（${webuiMiniAppFailureCodeText(row.errorCode)}）` : ""}
                </span>
                {refusal ? (
                  <MiniAppPickerRefusal
                    pluginId={row.pluginId}
                    text={webuiMiniAppRefusalText({
                      code: refusal.code,
                      message: refusal.message,
                      rows,
                    })}
                  />
                ) : null}
              </PluginRowCopy>
              <PluginRowActions>
                <WebuiButton
                  variant="secondary"
                  size="compact"
                  type="button"
                  data-testid={`miniapp-picker-open-${row.pluginId}`}
                  aria-label="打开"
                  disabled={state.opening === row.pluginId || row.ownedElsewhere}
                  title={row.ownedElsewhere ? `另一个客户端${row.ownerClient ? `（${row.ownerClient}）` : ""}正在运行此 Mini App` : undefined}
                  onClick={() => {
                    void workflows?.open(row.pluginId).then((opened) => {
                      if (opened) onOpened(row.pluginId);
                    });
                  }}
                >
                  {row.ownedElsewhere ? `其他客户端运行中${row.ownerClient ? `（${row.ownerClient}）` : ""}` : "使用"}
                </WebuiButton>
                {row.canStop ? (
                  <WebuiButton
                    variant="quiet-subtle"
                    size="compact"
                    type="button"
                    data-testid={`miniapp-picker-stop-${row.pluginId}`}
                    onClick={() => void workflows?.stop(row.pluginId)}
                  >
                    停止
                  </WebuiButton>
                ) : null}
              </PluginRowActions>
            </PluginRow>
          );
        })}
      </PluginRowList>
      {sessionId ? null : (
        <FeedbackEmpty className="webui-plugin-empty" title={"当前没有会话，Mini App 会打开在第一个标签页里。"} />
      )}
      </div>
      <WebuiButton variant="primary" size="panel" className="webui-miniapp-picker-create" type="button" onClick={onCreate ?? onManage} disabled={!onCreate && !onManage}>
        创建 Mini App
      </WebuiButton>
    </div>
  );
}
