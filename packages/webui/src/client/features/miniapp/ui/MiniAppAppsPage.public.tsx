// The unified 应用 page: installed Mini Apps in a stack or grid presentation,
// with Mini App creation, ideas, records and publishing in one place.
//
// Both presentations read the same Mini App owner and the same Launchpad
// commands. The mode and the selected card are local display state; switching
// modes keeps the selected app, so the stack and grid are two views of one
// surface rather than two pages.
//
// Motion comes from the shared slots (`WebuiMotionSlot` and `WebuiMotion`): this
// module computes a card's transform from its fan offset and lets the shared
// disclosure family animate the change. No timing lives in this feature.

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type ReactElement,
} from "react";
import {
  IconDownload,
  IconDots,
  IconPlayerPlay,
  IconPlayerStop,
  IconRefresh,
  IconShieldLock,
  IconSparkles,
  IconTrash,
} from "@tabler/icons-react";

import { WebuiConnectorAppDetailDialog } from "../../connectors/ui/ConnectorAppDetailDialog.public.js";
import { WebuiConnectorWriteHost } from "../../connectors/ui/ConnectorWriteHost.public.js";
import { webuiPluginIconSource } from "../../plugins/ui/PluginIconSource.public.js";
import {
  webuiMiniAppFailureCodeText,
  webuiMiniAppPermissionLabel,
  webuiMiniAppPermissionNote,
  webuiMiniAppConnectorPermissionProvider,
  webuiMiniAppRefusalText,
  type WebuiMiniAppRow,
} from "../projection/miniapp-view.js";
import {
  webuiMiniAppCoverTone,
  webuiMiniAppCreationStatusLabel,
  webuiMiniAppFilterRows,
  webuiMiniAppStackDepth,
  webuiMiniAppStackOffset,
  WEBUI_MINIAPP_STACK_RADIUS,
  type WebuiMiniAppPageMode,
} from "../projection/miniapp-apps-view.js";
import {
  useWebuiMiniAppListingInterest,
  useWebuiMiniAppWorkflows,
  useWebuiMiniAppWorkflowsState,
} from "../bindings/use-miniapp-workflows.js";
import { requestWebuiMiniAppNotificationPermission } from "../bindings/use-miniapp-permissions.public.js";
import {
  useWebuiMiniAppLaunchpad,
  useWebuiMiniAppPublishUrl,
} from "../bindings/use-miniapp-launchpad.js";
import {
  getLaunchpadRevision,
  subscribeLaunchpadRevision,
} from "../application/launchpad-events.js";
import {
  WebuiIconChevronLeft,
  WebuiIconChevronRight,
  WebuiIconClose,
  WebuiIconSearch,
  WebuiIconSend,
  WebuiIconSites,
} from "../../../shell/icons.js";
import { WebuiButton, WebuiIconButton } from "../../../ui/button.js";
import { useWebuiBrowserCapabilities } from "../../../bindings/browser-capabilities.js";
import { WebuiDialog } from "../../../ui/dialog.js";
import { WebuiCard } from "../../../ui/card.js";
import { WebuiSearchField, WebuiTextarea } from "../../../ui/field.js";
import { WebuiDropdown } from "../../../ui/Dropdown.js";
import { WebuiMenuItem } from "../../../ui/menu-item.js";
import { WebuiSegmentedControl } from "../../../ui/segmented-control.js";
import { ToggleSwitch } from "../../../ui/ToggleSwitch.js";
import {
  FeedbackBusy,
  FeedbackEmpty,
  FeedbackLiveRegion,
} from "../../../ui/feedback.js";
import {
  WebuiMotion,
  WebuiMotionSlot,
  WebuiPage,
  WebuiSkeleton,
} from "../../../ui/page.js";
import { useWebuiToast, useWebuiToastError } from "../../../ui/toast.js";
import type {
  WebuiMiniAppCreation,
  WebuiMiniAppCreationSummary,
  WebuiMiniAppIdea,
} from "../../../../shared/contracts/miniapp-launchpad.js";

const POLL_MS = 5_000;

const ICON_SIZE_CLASS: Readonly<Record<"card" | "cover" | "dock", string>> = {
  card: "webui-miniapp-app-icon--card",
  cover: "webui-miniapp-app-icon--cover",
  dock: "webui-miniapp-app-icon--dock",
};

const COVER_TONE_CLASS: readonly string[] = [
  "webui-miniapp-cover--tone-0",
  "webui-miniapp-cover--tone-1",
  "webui-miniapp-cover--tone-2",
  "webui-miniapp-cover--tone-3",
  "webui-miniapp-cover--tone-4",
  "webui-miniapp-cover--tone-5",
];

const MODE_OPTIONS: readonly { readonly value: WebuiMiniAppPageMode; readonly label: string }[] = [
  { value: "stack", label: "堆叠" },
  { value: "grid", label: "网格" },
];

export interface MiniAppAppsPageProps {
  /** The presentation the page opens in; stack unless a caller asked for grid. */
  readonly initialMode?: WebuiMiniAppPageMode;
  /** Open the standalone tab while the user gesture is still active. */
  readonly onOpen?: (pluginId: string) => void;
  /** The language ideas are suggested in. */
  readonly language?: "zh" | "en";
}

function launchpadErrorCode(failure: unknown): string | undefined {
  if (failure && typeof failure === "object" && "code" in failure) {
    const code = (failure as { readonly code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  const message = failure instanceof Error ? failure.message : "";
  for (const code of ["maintenance_archived", "maintenance_missing", "busy"]) {
    if (message.includes(code)) return code;
  }
  return undefined;
}

function MiniAppAppsPageRefusal({
  pluginId,
  text,
}: {
  readonly pluginId: string;
  readonly text: string;
}): null {
  useWebuiToastError(text, { testId: `miniapp-app-refusal-${pluginId}` });
  return null;
}

function MiniAppIcon({
  row,
  size,
}: {
  readonly row: WebuiMiniAppRow;
  readonly size: "card" | "cover" | "dock";
}): ReactElement {
  const [failed, setFailed] = useState(false);
  const src =
    !failed && typeof window !== "undefined"
      ? webuiPluginIconSource(row.iconUrl)
      : undefined;
  return (
    <span
      className={`webui-miniapp-app-icon ${ICON_SIZE_CLASS[size]}`}
      data-webui-card-motion={size === "card" ? "icon" : undefined}
      data-testid={`miniapp-app-icon-${size}-${row.pluginId}`}
      aria-hidden="true"
    >
      {src ? (
        <img
          src={src}
          alt=""
          draggable={false}
          onError={() => setFailed(true)}
        />
      ) : (
        <WebuiIconSites />
      )}
    </span>
  );
}

function MiniAppCover({ row }: { readonly row: WebuiMiniAppRow }): ReactElement {
  const tone = webuiMiniAppCoverTone(row.pluginId);
  return (
    <div className={`webui-miniapp-cover ${COVER_TONE_CLASS[tone] ?? COVER_TONE_CLASS[0]}`}>
      <svg
        className="webui-miniapp-cover-art"
        data-webui-card-motion="art"
        viewBox="0 0 330 262"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <circle cx="272" cy="54" r="84" fill="currentColor" opacity="0.18" />
        <circle cx="42" cy="226" r="106" fill="currentColor" opacity="0.13" />
        <circle cx="238" cy="224" r="44" fill="currentColor" opacity="0.12" />
        <path
          d="M-20 210 C 70 150 142 226 226 164 S 330 74 360 96"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          opacity="0.36"
        />
        <path
          d="M-20 232 C 78 172 150 242 236 182 S 334 104 360 122"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.2"
          opacity="0.28"
        />
      </svg>
      <div className="webui-miniapp-cover-mark" data-webui-card-motion="icon">
        <MiniAppIcon row={row} size="cover" />
      </div>
    </div>
  );
}

function stackCardTransform(offset: number): string {
  const depth = webuiMiniAppStackDepth(offset);
  // Keep the fan proportional to the card as the stage contracts in either axis.
  const x = Math.sign(offset) * depth * 56;
  const y = depth * depth * 5.5 + depth * 3.5;
  const rotation = offset * 10;
  const scale = 1 - depth * 0.067;
  return `translate(${x}%, calc(${y}% + var(--app-lift, 0px))) rotate(${rotation}deg) scale(${scale}) scale(var(--app-zoom, 1))`;
}

export function MiniAppAppsPage({
  initialMode = "stack",
  onOpen,
  language = "zh",
}: MiniAppAppsPageProps): ReactElement {
  const { dom } = useWebuiBrowserCapabilities();
  const workflows = useWebuiMiniAppWorkflows();
  const state = useWebuiMiniAppWorkflowsState();
  const launchpad = useWebuiMiniAppLaunchpad();
  const publishUrl = useWebuiMiniAppPublishUrl();
  const toast = useWebuiToast();
  useWebuiMiniAppListingInterest("live");

  const { rows, loading, error } = state.listing;
  const [mode, setMode] = useState<WebuiMiniAppPageMode>(initialMode);
  const [selectedPluginId, setSelectedPluginId] = useState<string>();
  const [query, setQuery] = useState("");
  const [openMenuPluginId, setOpenMenuPluginId] = useState<string>();
  const [permissionsPluginId, setPermissionsPluginId] = useState<string>();
  const [connectorProvider, setConnectorProvider] = useState<string>();
  const [showRecords, setShowRecords] = useState(false);

  const [requirements, setRequirements] = useState("");
  const [creations, setCreations] = useState<readonly WebuiMiniAppCreationSummary[]>([]);
  const [ideas, setIdeas] = useState<readonly WebuiMiniAppIdea[]>([]);
  const [ideasBusy, setIdeasBusy] = useState(false);
  const [recoverPluginId, setRecoverPluginId] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [creationError, setCreationError] = useState<string>();
  const requestSeq = useRef(0);
  const createFieldRef = useRef<HTMLTextAreaElement>(null);
  const revision = useSyncExternalStore(
    subscribeLaunchpadRevision,
    getLaunchpadRevision,
    getLaunchpadRevision,
  );

  const available = launchpad !== undefined;
  const permissionSlice =
    permissionsPluginId === undefined ? undefined : state.permissions[permissionsPluginId];

  useWebuiToastError(error);
  useWebuiToastError(state.unavailable);
  useWebuiToastError(permissionSlice?.error);
  useWebuiToastError(creationError, { testId: "miniapp-launchpad-error" });

  useEffect(() => {
    if (!available) return undefined;
    let cancelled = false;
    const read = async (): Promise<void> => {
      try {
        const answer = await launchpad!.list();
        if (!cancelled) {
          setCreations(Array.isArray(answer?.creations) ? answer.creations : []);
        }
      } catch (failure) {
        if (!cancelled) {
          setCreationError(failure instanceof Error ? failure.message : "无法读取创建记录");
        }
      }
    };
    void read();
    const timer = setInterval(() => void read(), POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [available, launchpad, revision]);

  const visibleRows = useMemo(
    () => webuiMiniAppFilterRows(rows, query),
    [rows, query],
  );
  const selectedIndex = useMemo(() => {
    if (visibleRows.length === 0) return 0;
    if (selectedPluginId) {
      const found = visibleRows.findIndex((row) => row.pluginId === selectedPluginId);
      if (found >= 0) return found;
    }
    return 0;
  }, [selectedPluginId, visibleRows]);
  const selectedRow = visibleRows[selectedIndex];

  const selectOffset = useCallback(
    (delta: number) => {
      if (visibleRows.length === 0) return;
      const next = (selectedIndex + delta + visibleRows.length) % visibleRows.length;
      setSelectedPluginId(visibleRows[next]?.pluginId);
    },
    [selectedIndex, visibleRows],
  );

  const selectPlugin = useCallback((pluginId: string) => {
    setSelectedPluginId(pluginId);
  }, []);

  const handleStackKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (openMenuPluginId !== undefined || event.defaultPrevented) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        selectOffset(-1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        selectOffset(1);
      }
    },
    [openMenuPluginId, selectOffset],
  );

  const toSummary = (creation: WebuiMiniAppCreation): WebuiMiniAppCreationSummary => ({
    id: creation.id,
    pluginId: creation.pluginId,
    title: (creation.requirements || creation.sourceTitle || creation.pluginId).slice(0, 160),
    status: creation.status,
    createdAt: creation.createdAt,
    ...(creation.sessionId ? { sessionId: creation.sessionId } : {}),
    ...(creation.sourceSessionId ? { sourceSessionId: creation.sourceSessionId } : {}),
    ...(creation.recommendationId ? { recommendationId: creation.recommendationId } : {}),
  });

  const rememberCreation = (creation: WebuiMiniAppCreation): void => {
    setCreations((current) => [
      toSummary(creation),
      ...current.filter((item) => item.id !== creation.id),
    ]);
    setShowRecords(true);
  };

  const nextRequestId = (): string => {
    requestSeq.current += 1;
    return `miniapp-create-${Date.now().toString(36)}-${requestSeq.current}`;
  };

  const submitCreation = async (): Promise<void> => {
    if (!launchpad || !requirements.trim() || busy) return;
    setBusy("create");
    setCreationError(undefined);
    try {
      const creation = await launchpad.create({
        requestId: nextRequestId(),
        requirements: requirements.trim(),
      });
      rememberCreation(creation);
      setRequirements("");
      toast.success("已开始创建应用");
    } catch (failure) {
      setCreationError(failure instanceof Error ? failure.message : "创建失败");
    } finally {
      setBusy(undefined);
    }
  };

  const loadIdeas = async (): Promise<void> => {
    if (!launchpad?.suggestIdeas || ideasBusy) return;
    setIdeasBusy(true);
    setCreationError(undefined);
    try {
      const result = await launchpad.suggestIdeas({ language });
      setIdeas(Array.isArray(result?.ideas) ? result.ideas.slice(0, 2) : []);
    } catch (failure) {
      setIdeas([]);
      setCreationError(
        failure instanceof Error ? failure.message : "无法生成建议，请稍后再试",
      );
    } finally {
      setIdeasBusy(false);
    }
  };

  const createFromIdea = async (idea: WebuiMiniAppIdea): Promise<void> => {
    if (!launchpad || busy) return;
    setBusy(`idea-${idea.sourceSessionId}`);
    setCreationError(undefined);
    try {
      const creation = await launchpad.create({
        requestId: nextRequestId(),
        requirements: idea.requirements,
        sourceSessionId: idea.sourceSessionId,
      });
      rememberCreation(creation);
      setIdeas([]);
      toast.success("已开始创建应用");
    } catch (failure) {
      setCreationError(failure instanceof Error ? failure.message : "创建失败");
    } finally {
      setBusy(undefined);
    }
  };

  const maintain = async (
    creation: WebuiMiniAppCreationSummary,
    recover: boolean,
  ): Promise<void> => {
    if (!launchpad?.maintain || busy) return;
    setBusy(`maintain-${creation.id}`);
    setCreationError(undefined);
    setRecoverPluginId(undefined);
    try {
      await launchpad.maintain({ pluginId: creation.pluginId, recover });
      const answer = await launchpad.list();
      setCreations(Array.isArray(answer?.creations) ? answer.creations : []);
    } catch (failure) {
      const code = launchpadErrorCode(failure);
      if (
        !recover &&
        (code === "maintenance_archived" || code === "maintenance_missing")
      ) {
        setRecoverPluginId(creation.pluginId);
      }
      setCreationError(failure instanceof Error ? failure.message : "维护失败");
    } finally {
      setBusy(undefined);
    }
  };

  const runCreation = async (id: string, action: () => Promise<unknown>): Promise<void> => {
    setBusy(id);
    setCreationError(undefined);
    try {
      await action();
      const answer = await launchpad?.list();
      if (answer) setCreations(Array.isArray(answer.creations) ? answer.creations : []);
    } catch (failure) {
      setCreationError(
        launchpadErrorCode(failure) === "busy"
          ? "该创建正在另一个客户端运行，请在那里停止后再试。"
          : failure instanceof Error
            ? failure.message
            : "操作失败",
      );
    } finally {
      setBusy(undefined);
    }
  };

  const openApp = (row: WebuiMiniAppRow): void => {
    setOpenMenuPluginId(undefined);
    if (!row.enabled || primaryDisabled(row)) return;
    onOpen?.(row.pluginId);
  };

  const primaryLabel = (row: WebuiMiniAppRow): string => {
    if (!row.enabled) return "启用";
    if (row.ownedElsewhere) return "其他客户端运行中";
    if (row.status === "starting" || row.status === "stopping") return row.statusLabel;
    return row.running ? "返回应用" : "打开";
  };

  const primaryDisabled = (row: WebuiMiniAppRow): boolean =>
    row.ownedElsewhere ||
    (!row.enabled && !workflows) ||
    row.status === "starting" ||
    row.status === "stopping";

  const runPrimary = (row: WebuiMiniAppRow): void | Promise<void> => {
    if (!row.enabled) return workflows?.setPluginEnabled(row.pluginId, true);
    return openApp(row);
  };

  const renderMenuItems = (row: WebuiMiniAppRow): ReactElement => {
    const ownedWarning = row.ownedElsewhere
      ? `另一个客户端${row.ownerClient ? `（${row.ownerClient}）` : ""}正在运行此 Mini App`
      : undefined;
    if (!row.enabled) {
      return (
        <>
          <WebuiMenuItem
            icon={<IconPlayerPlay size={18} stroke={1.7} />}
            data-testid={`miniapp-app-enable-${row.pluginId}`}
            disabled={!workflows}
            onClick={() => {
              setOpenMenuPluginId(undefined);
              void workflows?.setPluginEnabled(row.pluginId, true);
            }}
          >
            启用
          </WebuiMenuItem>
          <WebuiMenuItem
            icon={<IconShieldLock size={18} stroke={1.7} />}
            data-testid={`miniapp-app-permissions-${row.pluginId}`}
            onClick={() => {
              setOpenMenuPluginId(undefined);
              setPermissionsPluginId(row.pluginId);
              void workflows?.loadPermissions(row.pluginId);
            }}
          >
            权限
          </WebuiMenuItem>
          <WebuiMenuItem
            danger
            icon={<IconTrash size={18} stroke={1.7} />}
            onClick={() => {
              setOpenMenuPluginId(undefined);
              if (window.confirm(`确定卸载 ${row.name}？`)) void workflows?.uninstall(row.pluginId);
            }}
          >
            卸载
          </WebuiMenuItem>
        </>
      );
    }
    return (
      <>
        <WebuiMenuItem
          icon={<IconPlayerPlay size={18} stroke={1.7} />}
          data-testid={`miniapp-app-open-${row.pluginId}`}
          disabled={row.ownedElsewhere || state.opening === row.pluginId}
          title={ownedWarning}
          onClick={() => {
            setOpenMenuPluginId(undefined);
            void openApp(row);
          }}
        >
          {row.ownedElsewhere
            ? `其他客户端运行中${row.ownerClient ? `（${row.ownerClient}）` : ""}`
            : row.running
              ? "返回应用"
              : "打开"}
        </WebuiMenuItem>
        <WebuiMenuItem
          icon={<IconPlayerStop size={18} stroke={1.7} />}
          data-testid={`miniapp-app-stop-${row.pluginId}`}
          disabled={!row.canStop}
          onClick={() => {
            setOpenMenuPluginId(undefined);
            void workflows?.stop(row.pluginId);
          }}
        >
          停止
        </WebuiMenuItem>
        <WebuiMenuItem
          icon={<IconRefresh size={18} stroke={1.7} />}
          data-testid={`miniapp-app-restart-${row.pluginId}`}
          disabled={row.ownedElsewhere || state.opening === row.pluginId}
          title={ownedWarning}
          onClick={() => {
            setOpenMenuPluginId(undefined);
            void workflows?.restart(row.pluginId);
          }}
        >
          重启
        </WebuiMenuItem>
        {row.updateAvailable ? (
          <WebuiMenuItem
            icon={<IconDownload size={18} stroke={1.7} />}
            data-testid={`miniapp-app-update-${row.pluginId}`}
            disabled={row.ownedElsewhere || state.opening === row.pluginId}
            onClick={() => {
              setOpenMenuPluginId(undefined);
              if (
                window.confirm(
                  `更新并重启「${row.name}」？其他会话中打开的页面需要手动刷新，未保存的内容和进行中的任务可能中断。`,
                )
              )
                void workflows?.update(row.pluginId);
            }}
          >
            更新
          </WebuiMenuItem>
        ) : null}
        <WebuiMenuItem
          icon={<IconShieldLock size={18} stroke={1.7} />}
          data-testid={`miniapp-app-permissions-${row.pluginId}`}
          onClick={() => {
            setOpenMenuPluginId(undefined);
            setPermissionsPluginId(row.pluginId);
            void workflows?.loadPermissions(row.pluginId);
          }}
        >
          权限
        </WebuiMenuItem>
        <WebuiMenuItem
          icon={<IconPlayerStop size={18} stroke={1.7} />}
          data-testid={`miniapp-app-disable-${row.pluginId}`}
          disabled={!workflows}
          onClick={() => {
            setOpenMenuPluginId(undefined);
            void workflows?.setPluginEnabled(row.pluginId, false);
          }}
        >
          停用
        </WebuiMenuItem>
        <WebuiMenuItem
          danger
          icon={<IconTrash size={18} stroke={1.7} />}
          onClick={() => {
            setOpenMenuPluginId(undefined);
            if (window.confirm(`确定卸载 ${row.name}？`)) void workflows?.uninstall(row.pluginId);
          }}
        >
          卸载
        </WebuiMenuItem>
      </>
    );
  };

  const renderMenu = (row: WebuiMiniAppRow): ReactElement => (
    <WebuiDropdown
      managed
      managedLayerId={`miniapp-row-actions-${row.pluginId}`}
      open={openMenuPluginId === row.pluginId}
      onOpen={() => setOpenMenuPluginId(row.pluginId)}
      onClose={() => setOpenMenuPluginId(undefined)}
      role="menu"
      ariaLabel={`${row.name}的更多操作`}
      align="end"
      collision="flip"
      wrapperClassName="webui-miniapp-menu-anchor"
      className="webui-miniapp-row-menu"
      trigger={(triggerProps) => {
        const { ref, ...rest } = triggerProps;
        return (
          <WebuiIconButton
            label={`${row.name}的更多操作`}
            tone="bare"
            size="compact"
            {...rest}
            ref={ref}
          >
            <IconDots aria-hidden="true" size={18} stroke={1.7} />
          </WebuiIconButton>
        );
      }}
    >
      {renderMenuItems(row)}
    </WebuiDropdown>
  );

  const statusText = (row: WebuiMiniAppRow): string =>
    row.enabled
      ? `${row.statusLabel}${row.errorCode ? `（${webuiMiniAppFailureCodeText(row.errorCode)}）` : ""}`
      : "已停用";

  const renderRecords = (): ReactElement => (
    <section className="webui-miniapp-records" data-testid="miniapp-creation-records">
      <header className="webui-miniapp-records-head">
        <div>
          <h2>创建记录</h2>
          <span>{creations.length > 0 ? `${creations.length} 条` : "暂无记录"}</span>
        </div>
        <WebuiIconButton
          label="关闭创建记录"
          title="关闭"
          tone="bare"
          size="compact"
          onClick={() => setShowRecords(false)}
        >
          <WebuiIconClose />
        </WebuiIconButton>
      </header>
      {creations.length === 0 ? (
        <p className="webui-miniapp-records-empty">还没有创建记录，在上方描述想做的应用即可开始。</p>
      ) : (
        <ul className="webui-miniapp-records-list" data-testid="miniapp-launchpad-list">
          {creations.map((creation) => (
            <li key={creation.id} data-testid={`miniapp-launchpad-item-${creation.id}`}>
              <div className="webui-miniapp-record-copy">
                <strong>{creation.title}</strong>
                <span data-status={creation.status}>{webuiMiniAppCreationStatusLabel(creation.status)}</span>
              </div>
              <div className="webui-miniapp-record-actions">
                {creation.status !== "ready" ? (
                  <>
                    <WebuiButton
                      variant="quiet-subtle"
                      size="compact"
                      disabled={busy === creation.id}
                      data-testid={`miniapp-launchpad-stop-${creation.id}`}
                      onClick={() => void runCreation(creation.id, () => launchpad!.stop(creation.id))}
                    >
                      停止
                    </WebuiButton>
                    <WebuiButton
                      variant="quiet-subtle"
                      size="compact"
                      disabled={busy === creation.id}
                      data-testid={`miniapp-launchpad-remove-${creation.id}`}
                      onClick={() => void runCreation(creation.id, () => launchpad!.remove(creation.id))}
                    >
                      移除
                    </WebuiButton>
                  </>
                ) : null}
                {creation.status === "ready" && launchpad?.maintain ? (
                  <WebuiButton
                    variant="secondary"
                    size="compact"
                    disabled={busy === `maintain-${creation.id}`}
                    data-testid={`miniapp-launchpad-maintain-${creation.id}`}
                    onClick={() => void maintain(creation, false)}
                  >
                    维护
                  </WebuiButton>
                ) : null}
                {creation.status === "ready" &&
                launchpad?.maintain &&
                recoverPluginId === creation.pluginId ? (
                  <WebuiButton
                    variant="secondary"
                    size="compact"
                    disabled={busy === `maintain-${creation.id}`}
                    data-testid={`miniapp-launchpad-recover-${creation.id}`}
                    onClick={() => void maintain(creation, true)}
                  >
                    恢复维护
                  </WebuiButton>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  const renderStack = (): ReactElement => {
    if (loading && rows.length === 0) {
      return <FeedbackBusy label="加载中…" />;
    }
    if (visibleRows.length === 0) {
      return (
        <div className="webui-miniapp-empty" data-testid="miniapp-stack-empty">
          <FeedbackEmpty
            title={rows.length === 0 ? "暂无已安装的 Mini App" : "没有匹配的应用"}
            description={
              rows.length === 0
                ? "在网格模式中描述你想做的应用，或从近期对话获取灵感。"
                : "换个关键词试试，或清空搜索。"
            }
            action={
              rows.length === 0 && available ? (
                <WebuiButton
                  variant="primary"
                  size="compact"
                  onClick={() => setMode("grid")}
                >
                  创建应用
                </WebuiButton>
              ) : undefined
            }
          />
        </div>
      );
    }
    return (
      <div className="webui-miniapp-stack-layout" data-testid="miniapp-stack-layout">
        <div
          className="webui-miniapp-stack-stage"
          data-testid="miniapp-stack-stage"
          role="group"
          aria-label="应用堆叠视图"
          tabIndex={0}
          onKeyDown={handleStackKeyDown}
        >
          {visibleRows.map((row, index) => {
            const offset = webuiMiniAppStackOffset(index, selectedIndex, visibleRows.length);
            const depth = webuiMiniAppStackDepth(offset);
            const selected = offset === 0;
            const hidden = depth > WEBUI_MINIAPP_STACK_RADIUS;
            const style = {
              transform: stackCardTransform(offset),
              zIndex: 10 - depth,
              opacity: hidden ? 0 : 1,
              pointerEvents: hidden ? "none" : "auto",
            } as CSSProperties;
            const className = [
              "webui-miniapp-stack-card",
              selected ? "is-center" : "is-side",
              offset > 0 ? "is-right" : offset < 0 ? "is-left" : "",
            ]
              .filter(Boolean)
              .join(" ");
            const ariaHidden = hidden ? true : undefined;
            return (
              <WebuiMotionSlot key={row.pluginId} kind="disclosure">
                <article
                  className={className}
                  style={style}
                  data-testid={`miniapp-stack-card-${row.pluginId}`}
                  data-selected={selected ? "true" : "false"}
                  data-webui-card-motion="lift"
                  data-openable={row.enabled && !primaryDisabled(row)}
                  data-offset={offset}
                  aria-hidden={ariaHidden}
                >
                  <header className="webui-miniapp-stack-card-head">
                    <MiniAppIcon row={row} size="card" />
                    <span className="webui-miniapp-stack-card-name">{row.name}</span>
                    {selected ? renderMenu(row) : null}
                  </header>
                  <MiniAppCover row={row} />
                  <button
                    type="button"
                    className="webui-miniapp-stack-card-pick"
                    tabIndex={hidden ? -1 : undefined}
                    disabled={selected && (!row.enabled || primaryDisabled(row))}
                    aria-label={row.enabled && !primaryDisabled(row) ? `在新标签页打开 ${row.name}` : `选择应用 ${row.name}`}
                    onClick={() => {
                      selectPlugin(row.pluginId);
                      openApp(row);
                    }}
                  />
                </article>
              </WebuiMotionSlot>
            );
          })}
        </div>

        {selectedRow ? (
          <div className="webui-miniapp-stack-meta" data-testid="miniapp-stack-meta">
            <h2>{selectedRow.name}</h2>
            <p title={selectedRow.description || selectedRow.pluginId}>{selectedRow.description || selectedRow.pluginId}</p>
            <span
              className="webui-miniapp-status"
              data-testid={`miniapp-app-status-${selectedRow.pluginId}`}
              data-status={selectedRow.enabled ? selectedRow.status : "disabled"}
            >
              <span className="webui-miniapp-status-dot" aria-hidden="true" />
              {statusText(selectedRow)}
            </span>
            <div className="webui-miniapp-stack-controls">
              <WebuiIconButton
                label="上一个应用"
                title="上一个"
                tone="surface"
                size="panel"
                disabled={visibleRows.length <= 1}
                data-testid="miniapp-stack-prev"
                onClick={() => selectOffset(-1)}
              >
                <WebuiIconChevronLeft />
              </WebuiIconButton>
              <WebuiButton
                variant="primary"
                size="regular"
                className="webui-miniapp-stack-open"
                data-testid="miniapp-stack-open"
                disabled={primaryDisabled(selectedRow)}
                onClick={() => void runPrimary(selectedRow)}
              >
                {primaryLabel(selectedRow)}
              </WebuiButton>
              <WebuiIconButton
                label="下一个应用"
                title="下一个"
                tone="surface"
                size="panel"
                disabled={visibleRows.length <= 1}
                data-testid="miniapp-stack-next"
                onClick={() => selectOffset(1)}
              >
                <WebuiIconChevronRight />
              </WebuiIconButton>
            </div>
          </div>
        ) : null}

        <div className="webui-miniapp-stack-dock" role="navigation" aria-label="应用 Dock" data-testid="miniapp-stack-dock">
          {visibleRows.map((row) => {
            const current = row.pluginId === selectedRow?.pluginId;
            return (
              <button
                type="button"
                key={`dock-${row.pluginId}`}
                className={`webui-miniapp-dock-item${current ? " is-current" : ""}`}
                aria-label={row.name}
                aria-pressed={current}
                data-testid={`miniapp-dock-${row.pluginId}`}
                onClick={() => selectPlugin(row.pluginId)}
              >
                <WebuiMotion
                  as="span"
                  kind="card"
                  hoverable
                  motionRole="icon"
                  className="webui-miniapp-dock-mark"
                >
                  <MiniAppIcon row={row} size="dock" />
                </WebuiMotion>
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  const renderGrid = (): ReactElement => (
    <div className="webui-miniapp-grid-layout" data-testid="miniapp-grid-layout">
      <section className="webui-miniapp-hero" aria-label="创建应用">
        <svg
          className="webui-miniapp-hero-waves"
          viewBox="0 0 1060 262"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {Array.from({ length: 48 }, (_, index) => (
            <path
              key={index}
              d={`M350 290 C 600 ${250 - index * 2} 649 ${20 + index * 6} 820 ${139 + index * 2} S 1010 ${28 - index * 3} 1110 ${18 + index * 2}`}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.1"
              opacity={0.36}
            />
          ))}
        </svg>
        <div className="webui-miniapp-hero-inner">
          <h2>想做一个什么应用？</h2>
          {available ? (
            <div className="webui-miniapp-composer" data-testid="miniapp-create-composer">
              <WebuiTextarea
                ref={createFieldRef}
                controlSize="compact"
                rows={2}
                value={requirements}
                placeholder="例如，帮我把每周的会议记录整理成周报…"
                aria-label="描述你想做的应用"
                data-testid="miniapp-launchpad-requirements"
                onChange={(event) => setRequirements(event.currentTarget.value)}
              />
              <div className="webui-miniapp-composer-footer">
                {launchpad.suggestIdeas ? (
                  <WebuiButton
                    variant="quiet-highlight"
                    size="inline"
                    data-testid="miniapp-launchpad-suggest-ideas"
                    loading={ideasBusy}
                    loadingLabel="正在生成建议…"
                    onClick={() => void loadIdeas()}
                  >
                    <IconSparkles aria-hidden="true" size={16} stroke={1.7} />
                    从近期对话获取灵感
                  </WebuiButton>
                ) : (
                  <span className="webui-miniapp-composer-hint">用一句话描述你的想法</span>
                )}
                <WebuiButton
                  variant="send-action"
                  size="composer-action"
                  aria-label="创建应用"
                  data-testid="miniapp-launchpad-create"
                  disabled={!requirements.trim()}
                  loading={busy === "create"}
                  loadingLabel="正在创建…"
                  onClick={() => void submitCreation()}
                >
                  <WebuiIconSend />
                </WebuiButton>
              </div>
            </div>
          ) : (
            <p className="webui-miniapp-hero-unavailable">当前运行时未提供创建应用能力。</p>
          )}
          {ideas.length > 0 ? (
            <ul className="webui-miniapp-ideas" data-testid="miniapp-launchpad-ideas">
              {ideas.map((idea, index) => (
                <li key={`${idea.sourceSessionId}-${idea.title}`} data-testid={`miniapp-launchpad-idea-${index}`}>
                  <div className="webui-miniapp-idea-copy">
                    <strong>{idea.title}</strong>
                    <span>{idea.subtitle}</span>
                    <small>来源：{idea.sourceTitle}</small>
                  </div>
                  <WebuiButton
                    variant="primary"
                    size="compact"
                    disabled={Boolean(busy)}
                    data-testid={`miniapp-launchpad-idea-create-${index}`}
                    onClick={() => void createFromIdea(idea)}
                  >
                    用这个点子创建
                  </WebuiButton>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </section>

      <section className="webui-miniapp-grid-section" aria-label="我的应用">
        <header className="webui-miniapp-grid-heading">
          <div>
            <h2>我的应用</h2>
            <span className="webui-miniapp-grid-count">{visibleRows.length}</span>
          </div>
        </header>
        {loading && rows.length === 0 ? (
          <div className="webui-miniapp-grid" aria-hidden="true" data-testid="miniapp-apps-loading">
            <FeedbackLiveRegion screenReaderOnly testId="miniapp-apps-loading-status">
              正在加载应用…
            </FeedbackLiveRegion>
            {Array.from({ length: 6 }, (_, index) => (
              <div className="webui-miniapp-card-skeleton" key={`loading-${index}`}>
                <WebuiSkeleton />
                <WebuiSkeleton />
                <WebuiSkeleton />
              </div>
            ))}
          </div>
        ) : visibleRows.length === 0 ? (
          <FeedbackEmpty
            testId="miniapp-grid-empty"
            title={rows.length === 0 ? "暂无已安装的 Mini App" : "没有匹配的应用"}
            description={
              rows.length === 0
                ? "在上方描述你想做的应用，创建的第一个应用会出现在这里。"
                : "换个关键词试试，或清空搜索。"
            }
          />
        ) : (
          <div className="webui-miniapp-grid">
            {visibleRows.map((row) => {
              return (
                <div
                  key={row.pluginId}
                  className="webui-miniapp-card-item"
                  data-testid={`miniapp-app-${row.pluginId}`}
                  data-status={row.enabled ? row.status : "disabled"}
                >
                  <WebuiMotionSlot kind="feedback">
                    <WebuiCard as="article" className="webui-miniapp-card" data-webui-card-motion="lift" data-openable={row.enabled && !primaryDisabled(row)}>
                      {row.enabled && !primaryDisabled(row) ? (
                        <button
                          type="button"
                          className="webui-miniapp-grid-card-open"
                          aria-label={`在新标签页打开 ${row.name}`}
                          tabIndex={-1}
                          onClick={() => openApp(row)}
                        />
                      ) : null}
                      <header className="webui-miniapp-card-head">
                        <MiniAppIcon row={row} size="card" />
                        <h3>{row.name}</h3>
                        {renderMenu(row)}
                      </header>
                      <p className="webui-miniapp-card-description">
                        {row.description || row.pluginId}
                      </p>
                      <footer className="webui-miniapp-card-foot">
                        <span
                          className="webui-miniapp-status"
                          data-testid={`miniapp-app-status-${row.pluginId}`}
                          data-status={row.enabled ? row.status : "disabled"}
                        >
                          <span className="webui-miniapp-status-dot" aria-hidden="true" />
                          {statusText(row)}
                        </span>
                        <div className="webui-miniapp-card-actions">
                          <ToggleSwitch
                            checked={row.enabled}
                            label={`启用 ${row.name}`}
                            testId={`miniapp-app-toggle-${row.pluginId}`}
                            onChange={(enabled) => workflows?.setPluginEnabled(row.pluginId, enabled)}
                          />
                          <WebuiButton
                            variant="secondary"
                            size="compact"
                            data-testid={`miniapp-app-primary-${row.pluginId}`}
                            disabled={primaryDisabled(row)}
                            onClick={() => void runPrimary(row)}
                          >
                            {primaryLabel(row)}
                          </WebuiButton>
                        </div>
                      </footer>
                    </WebuiCard>
                  </WebuiMotionSlot>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );

  return (
    <WebuiPage
      as="section"
      kind="content"
      className="webui-miniapp-apps-page"
      data-testid="miniapp-apps-page"
      data-mode={mode}
    >
      <header className="webui-miniapp-apps-header">
        <div className="webui-miniapp-apps-heading">
          <h1>应用</h1>
          <WebuiSegmentedControl
            ariaLabel="应用视图模式"
            className="webui-miniapp-mode-switch"
            options={MODE_OPTIONS}
            value={mode}
            onChange={(next) => setMode(next as WebuiMiniAppPageMode)}
            variant="page-header"
            testId="miniapp-mode-switch"
            itemTestIdPrefix="miniapp-mode"
          />
        </div>
        <div className="webui-miniapp-apps-actions">
          <WebuiSearchField
            className="webui-miniapp-search"
            label="搜索应用"
            placeholder="搜索应用"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            icon={<WebuiIconSearch />}
          />
          {available ? (
            <WebuiButton
              variant="secondary"
              size="compact"
              data-testid="miniapp-records-toggle"
              aria-pressed={showRecords}
              onClick={() => setShowRecords((value) => !value)}
            >
              创建记录
            </WebuiButton>
          ) : null}
          <WebuiButton
            variant="secondary"
            size="compact"
            data-testid="miniapp-launchpad-publish"
            onClick={() => {
              void window.open(publishUrl, "_blank", "noopener,noreferrer");
            }}
          >
            发布应用
          </WebuiButton>
          {mode === "stack" && available ? (
            <WebuiButton
              variant="primary"
              size="compact"
              data-testid="miniapp-launchpad-open"
              onClick={() => setMode("grid")}
            >
              创建应用
            </WebuiButton>
          ) : null}
        </div>
      </header>

      {showRecords && available ? renderRecords() : null}

      <div className="webui-miniapp-apps-body">
        {mode === "stack" ? renderStack() : renderGrid()}
      </div>

      <WebuiDialog
        id="miniapp-permissions"
        testId="miniapp-permissions"
        open={permissionsPluginId !== undefined}
        portalTarget={dom.portalTarget()}
        title={`${rows.find((row) => row.pluginId === permissionsPluginId)?.name ?? permissionsPluginId ?? ""}的权限`}
        description="调整此应用可使用的功能，修改后自动保存。"
        dismissOnEscape
        onClose={() => setPermissionsPluginId(undefined)}
      >
        {permissionsPluginId && permissionSlice?.items.length ? (
          permissionSlice.items.map((permission) => {
            const label = webuiMiniAppPermissionLabel(permission.id);
            const note = webuiMiniAppPermissionNote(permission.id);
            const provider = webuiMiniAppConnectorPermissionProvider(permission.id);
            return (
              <div className="webui-miniapp-permission-row" key={permission.id}>
                <div className="webui-miniapp-permission-copy">
                  <strong>{label}</strong>
                  {note ? (
                    <p
                      className="webui-miniapp-permission-note"
                      data-testid={`miniapp-permission-note-${permission.id}`}
                    >
                      {note}
                    </p>
                  ) : null}
                  {provider ? (
                    <WebuiButton
                      variant="secondary"
                      size="compact"
                      data-testid={`miniapp-permission-connect-${provider}`}
                      onClick={() => setConnectorProvider(provider)}
                    >
                      连接账号
                    </WebuiButton>
                  ) : null}
                </div>
                <ToggleSwitch
                  checked={permission.enabled}
                  label={label}
                  testId={`miniapp-permission-${permission.id}`}
                  disabled={permissionSlice.saving !== undefined}
                  loading={permissionSlice.saving === permission.id}
                  onChange={(next) => {
                    requestWebuiMiniAppNotificationPermission(permission.id, next);
                    void workflows?.setPermission(permissionsPluginId, permission.id, next);
                  }}
                />
              </div>
            );
          })
        ) : permissionSlice?.loading ? (
          <FeedbackBusy label="加载中…" />
        ) : permissionSlice?.error && permissionsPluginId ? (
          <WebuiButton variant="secondary" onClick={() => void workflows?.loadPermissions(permissionsPluginId)}>
            重新加载权限
          </WebuiButton>
        ) : (
          <p className="webui-miniapp-permissions-empty">这个应用没有声明可切换的权限。</p>
        )}
        <WebuiConnectorAppDetailDialog
          provider={connectorProvider}
          open={connectorProvider !== undefined}
          origin="management"
          onClose={() => setConnectorProvider(undefined)}
        />
      </WebuiDialog>

      {Object.entries(state.refusals).map(([pluginId, refusal]) => (
        <MiniAppAppsPageRefusal
          key={pluginId}
          pluginId={pluginId}
          text={webuiMiniAppRefusalText({
            code: refusal.code,
            message: refusal.message,
            rows,
          })}
        />
      ))}

      <WebuiConnectorWriteHost />
    </WebuiPage>
  );
}
