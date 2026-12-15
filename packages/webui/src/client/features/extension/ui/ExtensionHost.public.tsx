import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";

import type { ExtensionHandle, ExtensionTree } from "@mavis/shared/plugin-extension";
import { WebuiButton } from "../../../ui/button.js";
import { FeedbackBusy, FeedbackError, FeedbackProgress } from "../../../ui/feedback.js";
import type { WebuiExtensionBandRowView, WebuiExtensionPaneView } from "../../../../shared/contracts/extension.js";
import type { createWebuiExtensionOwner } from "../application/extension-owner.js";
import { webuiExtensionErrorText } from "../application/extension-owner.js";

type ExtensionOwner = ReturnType<typeof createWebuiExtensionOwner>;
type PressHandler = (pluginId: string, handle: number) => void;

const SPACING: Record<string, string> = {
  none: "0",
  xs: "4px",
  s: "8px",
  m: "12px",
  l: "16px",
  xl: "24px",
};

function spacing(value: unknown): string | undefined {
  if (typeof value === "number") return `${value}px`;
  return typeof value === "string" ? SPACING[value] ?? value : undefined;
}

function boxStyle(props: Record<string, unknown>): CSSProperties {
  const style: CSSProperties = {};
  const padding = spacing(props.padding);
  const paddingX = spacing(props.paddingX);
  const paddingY = spacing(props.paddingY);
  if (padding) style.padding = padding;
  if (paddingX) {
    style.paddingLeft = paddingX;
    style.paddingRight = paddingX;
  }
  if (paddingY) {
    style.paddingTop = paddingY;
    style.paddingBottom = paddingY;
  }
  const gap = spacing(props.gap);
  if (gap) style.gap = gap;
  style.display = "flex";
  style.flexDirection = props.direction === "column" ? "column" : "row";
  style.alignItems = props.align === "center" ? "center" : props.align === "end" ? "flex-end" : props.align === "start" ? "flex-start" : "stretch";
  style.justifyContent = props.justify === "center" ? "center" : props.justify === "end" ? "flex-end" : props.justify === "between" ? "space-between" : "flex-start";
  if (props.wrap === true) style.flexWrap = "wrap";
  if (props.grow === true) style.flexGrow = 1;
  if (props.shrink === true) style.flexShrink = 1;
  if (props.grow !== true && props.shrink !== true) style.flexShrink = 0;
  if (props.border === true) style.border = "1px solid var(--border_default, rgba(127,127,127,.25))";
  if (typeof props.radius === "string") style.borderRadius = props.radius === "full" ? "999px" : "8px";
  if (typeof props.width === "string") style.width = props.width;
  if (props.scrollX === true) style.overflowX = "auto";
  return style;
}

function handleOf(value: unknown): ExtensionHandle | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as { plugin?: unknown; handle?: unknown };
  return typeof record.plugin === "string" && typeof record.handle === "number"
    ? { plugin: record.plugin, handle: record.handle }
    : undefined;
}

function TreeNode(props: {
  readonly node: ExtensionTree;
  readonly pluginId: string;
  readonly onPress: PressHandler;
}): ReactNode {
  const { node, pluginId, onPress } = props;
  if (typeof node === "string") return node;
  const element = node;
  const propsRecord = (element.props ?? {}) as Record<string, unknown>;
  const children = (element.children ?? []).map((child, index) => (
    <TreeNode key={index} node={child} pluginId={pluginId} onPress={onPress} />
  ));
  const press = (value: unknown) => {
    const handle = handleOf(value);
    if (!handle) return;
    onPress(handle.plugin || pluginId, handle.handle);
  };
  switch (element.type) {
    case "Box":
      return (
        <div className="webui-extension-box" style={boxStyle(propsRecord)}>
          {children}
        </div>
      );
    case "Text": {
      const text = children.length > 0 ? children : typeof propsRecord.text === "string" ? propsRecord.text : null;
      return (
        <span
          className="webui-extension-text"
          data-tone={typeof propsRecord.tone === "string" ? propsRecord.tone : undefined}
          style={{
            fontSize: propsRecord.size === "l" ? "15px" : propsRecord.size === "s" ? "12px" : "13px",
            fontWeight: propsRecord.weight === "bold" || propsRecord.weight === "semibold" || propsRecord.weight === "medium" ? 600 : undefined,
            fontFamily: propsRecord.mono === true ? "var(--font-mono, monospace)" : undefined,
            whiteSpace: propsRecord.truncate === true ? "nowrap" : "pre-wrap",
            overflow: propsRecord.truncate === true ? "hidden" : undefined,
            textOverflow: propsRecord.truncate === true ? "ellipsis" : undefined,
          }}
        >
          {text}
        </span>
      );
    }
    case "Markdown": {
      const text = typeof propsRecord.text === "string" ? propsRecord.text : children;
      return <div className="webui-extension-markdown">{text}</div>;
    }
    case "Code": {
      const source = typeof propsRecord.source === "string" ? propsRecord.source : children;
      return (
        <pre className="webui-extension-code">
          <code>{source}</code>
        </pre>
      );
    }
    case "Tag":
      return (
        <span className="webui-extension-tag" data-tone={typeof propsRecord.tone === "string" ? propsRecord.tone : undefined}>
          {typeof propsRecord.label === "string" ? propsRecord.label : children}
        </span>
      );
    case "Button": {
      const handle = handleOf(propsRecord.onPress);
      return (
        <WebuiButton
          variant="secondary"
          size="inline-dense"
          className="webui-extension-button"
          disabled={propsRecord.disabled === true || !handle}
          onClick={() => press(propsRecord.onPress)}
        >
          {typeof propsRecord.label === "string" ? propsRecord.label : children}
        </WebuiButton>
      );
    }
    case "Spinner":
      return (
        <FeedbackBusy
          label={typeof propsRecord.label === "string" ? propsRecord.label : "处理中"}
          className="webui-extension-spinner"
        />
      );
    case "Progress": {
      const rawValue = typeof propsRecord.value === "number" ? propsRecord.value : 0;
      const rawMax = typeof propsRecord.max === "number" && propsRecord.max > 0 ? propsRecord.max : 100;
      const percent = Math.max(0, Math.min(100, (rawValue / rawMax) * 100));
      return (
        <span className="webui-extension-progress">
          <FeedbackProgress
            label={typeof propsRecord.label === "string" ? propsRecord.label : "进度"}
            value={rawValue}
            max={rawMax}
            className="webui-extension-progress-track"
          />
          <span>{typeof propsRecord.valueText === "string" ? propsRecord.valueText : `${Math.round(percent)}%`}</span>
        </span>
      );
    }
    case "Link": {
      const href = typeof propsRecord.href === "string" ? propsRecord.href : "";
      const safe = /^https?:\/\//iu.test(href) ? href : undefined;
      return safe ? (
        <a className="webui-extension-link" href={safe} target="_blank" rel="noreferrer noopener">
          {typeof propsRecord.label === "string" ? propsRecord.label : children}
        </a>
      ) : (
        <span className="webui-extension-text">{typeof propsRecord.label === "string" ? propsRecord.label : children}</span>
      );
    }
    case "Svg":
      return (
        <span className="webui-extension-fallback" data-extension-fallback="true">
          {typeof propsRecord.alt === "string" && propsRecord.alt ? propsRecord.alt : "SVG 暂不支持内联显示"}
        </span>
      );
    case "Input":
    case "Select":
    case "Switch":
      return (
        <span className="webui-extension-fallback" data-extension-fallback="true">
          {typeof propsRecord.label === "string" ? propsRecord.label : element.type}
        </span>
      );
    default:
      return (
        <span className="webui-extension-fallback" data-extension-fallback="true">
          扩展元素暂不支持显示
        </span>
      );
  }
}

function useExtensionOwner(owner: ExtensionOwner, sessionId: string | undefined, poll: boolean) {
  const snapshot = useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getSnapshot);
  useEffect(() => {
    if (!sessionId) return;
    void owner.read(sessionId);
    if (!poll) return;
    const timer = setInterval(() => {
      void owner.read(sessionId);
    }, 1_500);
    return () => clearInterval(timer);
  }, [owner, sessionId, poll]);
  return snapshot;
}

/** Status band rendered above the message box. */
export function ExtensionBand(props: {
  readonly owner: ExtensionOwner;
  readonly sessionId?: string;
}) {
  const snapshot = useExtensionOwner(props.owner, props.sessionId, true);
  const rows: readonly WebuiExtensionBandRowView[] =
    snapshot.sessionId === props.sessionId && snapshot.band ? snapshot.band.rows : [];
  if (!props.sessionId || (rows.length === 0 && !snapshot.error)) return null;
  const onPress = (pluginId: string, handle: number) => {
    void props.owner.press(props.sessionId!, pluginId, handle);
  };
  return (
    <section
      className="webui-extension-band"
      data-testid="extension-above-prompt-band"
      data-webui-extension-band="true"
      role="region"
      aria-label="插件扩展状态"
    >
      {snapshot.error && snapshot.sessionId === props.sessionId ? (
        <FeedbackError
          className="webui-extension-error"
          message={webuiExtensionErrorText(snapshot.error)}
          dataAttributes={{ "data-webui-extension-error": "true" }}
        />
      ) : null}
      {rows.map((row) => (
        <div
          className="webui-extension-band-row"
          key={row.pluginId}
          data-extension-plugin={row.pluginId}
          title={row.title}
        >
          <TreeNode node={row.tree} pluginId={row.pluginId} onPress={onPress} />
        </div>
      ))}
    </section>
  );
}

/** Side panel listing open extension panes as tabs. */
export function ExtensionSidePanel(props: {
  readonly owner: ExtensionOwner;
  readonly sessionId?: string;
}) {
  const snapshot = useExtensionOwner(props.owner, props.sessionId, true);
  const panes: readonly WebuiExtensionPaneView[] =
    snapshot.sessionId === props.sessionId ? snapshot.panes : [];
  const [selectedKey, setSelectedKey] = useState<string | undefined>(undefined);
  const previousCount = useRef(0);
  useEffect(() => {
    if (panes.length === 0) setSelectedKey(undefined);
    else if (previousCount.current === 0) setSelectedKey(`${panes[0].pluginId}:${panes[0].paneId}`);
    previousCount.current = panes.length;
  }, [panes]);
  if (!props.sessionId || panes.length === 0) return null;
  const active =
    panes.find((pane) => `${pane.pluginId}:${pane.paneId}` === selectedKey) ?? panes[0];
  const onPress = (pluginId: string, handle: number) => {
    void props.owner.press(props.sessionId!, pluginId, handle);
  };
  return (
    <aside className="webui-extension-side-panel" data-testid="extension-side-panel" aria-label="扩展侧栏">
      <div className="webui-extension-pane-tabs" role="tablist">
        {panes.map((pane) => {
          const key = `${pane.pluginId}:${pane.paneId}`;
          return (
            <span className="webui-extension-pane-tab-wrap" key={key}>
              <WebuiButton
                variant={active === pane ? "secondary" : "plain"}
                size="inline-dense"
                role="tab"
                className="webui-extension-pane-tab"
                data-extension-pane-tab={key}
                aria-selected={active === pane}
                onClick={() => setSelectedKey(key)}
              >
                {pane.title}
              </WebuiButton>
              <WebuiButton
                variant="plain"
                size="inline-tiny"
                className="webui-extension-pane-close"
                aria-label={`关闭 ${pane.title}`}
                onClick={() => {
                  void props.owner.closePane(props.sessionId!, pane.pluginId, pane.paneId);
                }}
              >
                ×
              </WebuiButton>
            </span>
          );
        })}
      </div>
      <div className="webui-extension-pane-body" role="tabpanel" data-extension-pane={`${active.pluginId}:${active.paneId}`}>
        {snapshot.error && snapshot.sessionId === props.sessionId ? (
          <FeedbackError
            className="webui-extension-error"
            message={webuiExtensionErrorText(snapshot.error)}
            dataAttributes={{ "data-webui-extension-error": "true" }}
          />
        ) : null}
        <TreeNode node={active.tree} pluginId={active.pluginId} onPress={onPress} />
      </div>
    </aside>
  );
}
