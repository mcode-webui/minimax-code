// The PTC (Programmatic Tool Calling) card.
//
// One switch, plus the fact it is a *preference* rather than a live mode: the
// runtime decides a Session's mode when it is created and after a summary
// compaction, so this row reports what the next Session takes and says so. The
// four displayed states are the two explicit choices and the two default values;
// a remote-default decision is named as such instead of being dressed up as the
// user's choice.

import { useCallback, useEffect, useState, type ReactElement } from "react";
import type { WebuiPtcSwitchView } from "../../../../shared/contracts/ptc.js";
import { ToggleSwitch } from "../../../ui/ToggleSwitch.js";
import { SettingsRow, SettingsSection } from "../../../ui/settings-layout.js";
import { useWebuiToastError } from "../../../ui/toast.js";

interface PtcSectionProps {
  readonly getPtcSwitch?: () => Promise<WebuiPtcSwitchView>;
  readonly setPtcSwitch?: (request: {
    readonly enabled: boolean;
  }) => Promise<WebuiPtcSwitchView>;
}

/** `已显式开启` / `已显式关闭` / `跟随默认（当前…）` / `由远端默认决定（当前…）`. */
export function ptcSwitchStateLabel(view: WebuiPtcSwitchView | undefined): string | undefined {
  if (!view) return undefined;
  if (view.source === "user")
    return view.explicit === true ? "已显式开启" : "已显式关闭";
  const mode = view.mode === "ptc" ? "开启" : "关闭";
  if (view.source === "remote-webui") return `由远端默认决定（当前${mode}）`;
  return `跟随默认（当前${mode}）`;
}

export function PtcSection({ getPtcSwitch, setPtcSwitch }: PtcSectionProps): ReactElement {
  const [view, setView] = useState<WebuiPtcSwitchView>();
  const [toggling, setToggling] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!getPtcSwitch) return;
    let cancelled = false;
    void getPtcSwitch()
      .then((value) => {
        if (cancelled || !value) return;
        setView(value);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => {
      cancelled = true;
    };
  }, [getPtcSwitch]);

  const toggle = useCallback(
    async (enabled: boolean) => {
      if (!setPtcSwitch || toggling || !view) return;
      setToggling(true);
      setError(undefined);
      const previous = view;
      // Optimistic, then the runtime's own answer wins — the switch must not lag
      // a click by a round trip, but the panel must not invent a value either.
      setView({ ...previous, mode: enabled ? "ptc" : "native", source: "user", explicit: enabled });
      try {
        const next = await setPtcSwitch({ enabled });
        if (next) setView(next);
      } catch (cause: unknown) {
        setView(previous);
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setToggling(false);
      }
    },
    [setPtcSwitch, toggling, view],
  );

  const stateLabel = ptcSwitchStateLabel(view);

  return (
    <SettingsSection
      title="程序化工具调用"
      testId="ptc-section"
      hint="让模型在程序化工具调用模式下用一段代码调度工具，减少逐次往返。"
      hintTestId="ptc-hint"
    >
      <SettingsRow
        title="程序化工具调用（PTC）"
        description={
          stateLabel
            ? `${stateLabel}。只影响新会话；已有会话在下一次摘要压缩后切换。`
            : "让模型用一段代码调度工具，而不是逐个调用。只影响新会话。"
        }
        testId="ptc-switch-row"
      >
        <ToggleSwitch
          checked={view?.mode === "ptc"}
          label="程序化工具调用"
          testId="ptc-switch"
          disabled={toggling || !view || !setPtcSwitch}
          onChange={(checked) => void toggle(checked)}
        />
      </SettingsRow>
      {!getPtcSwitch || !setPtcSwitch ? (
        <p data-testid="ptc-settings-unavailable" className="webui-settings-error">
          当前运行时不支持 PTC 开关。
        </p>
      ) : null}
      {error ? <PtcErrorNotice message={error} /> : null}
    </SettingsSection>
  );
}

/**
 * The failure notice. Mounted only while there is something to say, for the same
 * reason as the memory card's notice: the toast needs a provider, and this card
 * is also rendered in isolation by tests and static frames.
 */
function PtcErrorNotice({ message }: { readonly message: string }): ReactElement | null {
  useWebuiToastError(message, { testId: "ptc-error" });
  return null;
}
