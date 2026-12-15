import {
  useEffect,
  useId,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";

import type { ExtensionHandle, ExtensionTree } from "@mavis/shared/plugin-extension";
import { WebuiButton } from "../../../ui/button.js";
import { WebuiSelectMenu, WebuiTextarea, WebuiTextInput } from "../../../ui/field.js";
import { FeedbackBusy, FeedbackEmpty, FeedbackError, FeedbackProgress } from "../../../ui/feedback.js";
import { ToggleSwitch } from "../../../ui/ToggleSwitch.js";
import type { WebuiExtensionBandRowView } from "../../../../shared/contracts/extension.js";
import type { createWebuiExtensionOwner } from "../application/extension-owner.js";
import { webuiExtensionErrorText } from "../application/extension-owner.js";

type ExtensionOwner = ReturnType<typeof createWebuiExtensionOwner>;
type GestureKind = "press" | "input" | "select" | "change";
type GestureHandler = (
  pluginId: string,
  handle: number,
  gesture: GestureKind,
  value?: string | boolean,
) => void;

const SPACING: Record<string, string> = {
  none: "0",
  xs: "4px",
  s: "8px",
  m: "12px",
  l: "16px",
  xl: "24px",
};

const SAFE_COLOR = /^(?:#[0-9a-f]{3,8}|var\(--[a-z0-9_-]+\))$/iu;

function spacing(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return `${value}px`;
  return typeof value === "string" ? SPACING[value] : undefined;
}

function safeColor(value: unknown): string | undefined {
  return typeof value === "string" && SAFE_COLOR.test(value) ? value : undefined;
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
  style.alignItems =
    props.align === "center"
      ? "center"
      : props.align === "end"
        ? "flex-end"
        : props.align === "start"
          ? "flex-start"
          : "stretch";
  style.justifyContent =
    props.justify === "center"
      ? "center"
      : props.justify === "end"
        ? "flex-end"
        : props.justify === "between"
          ? "space-between"
          : "flex-start";
  if (props.wrap === true) style.flexWrap = "wrap";
  if (props.grow === true) style.flexGrow = 1;
  if (props.shrink === true) style.flexShrink = 1;
  if (props.grow !== true && props.shrink !== true) style.flexShrink = 0;
  if (props.border === true) {
    style.border = "0.5px solid var(--border_default, rgba(127,127,127,.25))";
  }
  if (typeof props.radius === "string") {
    style.borderRadius =
      props.radius === "full" ? "999px" : props.radius === "lg" ? "12px" : "8px";
  }
  if (typeof props.width === "string") style.width = props.width;
  const background = safeColor(props.background);
  if (background) style.background = background;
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

function svgDataUrl(source: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
}

function textSpan(
  propsRecord: Record<string, unknown>,
  children: ReactNode,
  text: ReactNode,
): ReactNode {
  const tone = typeof propsRecord.tone === "string" ? propsRecord.tone : "primary";
  const color = safeColor(propsRecord.tone);
  return (
    <span
      className="webui-extension-text"
      data-tone={tone}
      style={{
        fontSize:
          propsRecord.size === "lg"
            ? "15px"
            : propsRecord.size === "sm" || propsRecord.size === "s"
              ? "12px"
              : "13px",
        fontWeight:
          propsRecord.weight === "bold" ||
          propsRecord.weight === "semibold" ||
          propsRecord.weight === "medium" ||
          propsRecord.weight === "strong"
            ? 600
            : undefined,
        fontFamily: propsRecord.mono === true ? "ui-monospace, SFMono-Regular, Menlo, monospace" : undefined,
        fontVariantNumeric: propsRecord.tabular === true ? "tabular-nums" : undefined,
        whiteSpace: propsRecord.truncate === true ? "nowrap" : "pre-wrap",
        overflow: propsRecord.truncate === true ? "hidden" : undefined,
        textOverflow: propsRecord.truncate === true ? "ellipsis" : undefined,
        ...(color ? { color } : {}),
        ...(safeColor(propsRecord.background)
          ? { background: safeColor(propsRecord.background) }
          : {}),
      }}
    >
      {children ?? text}
    </span>
  );
}

function ExtensionInput(props: {
  readonly propsRecord: Record<string, unknown>;
  readonly onGesture: GestureHandler;
}): ReactNode {
  const { propsRecord, onGesture } = props;
  const inputHandle = handleOf(propsRecord.onInput);
  const submitHandle = handleOf(propsRecord.onSubmit);
  const propValue = typeof propsRecord.value === "string" ? propsRecord.value : "";
  const [value, setValue] = useState(propValue);
  useEffect(() => {
    setValue(propValue);
  }, [propValue]);
  const rows =
    typeof propsRecord.rows === "number" && Number.isFinite(propsRecord.rows)
      ? Math.max(1, Math.min(12, Math.floor(propsRecord.rows)))
      : 1;
  const disabled = !inputHandle && !submitHandle;
  const label = typeof propsRecord.label === "string" ? propsRecord.label : undefined;
  const placeholder =
    typeof propsRecord.placeholder === "string" ? propsRecord.placeholder : undefined;
  const submit = (): void => {
    if (!submitHandle) return;
    onGesture(submitHandle.plugin, submitHandle.handle, "press", value);
  };
  const changed = (next: string): void => {
    setValue(next);
    if (inputHandle) {
      onGesture(inputHandle.plugin, inputHandle.handle, "input", next);
    }
  };
  const keyDown = (event: ReactKeyboardEvent<HTMLElement>): void => {
    if (event.key !== "Enter") return;
    if (event.nativeEvent.isComposing) return;
    if (rows > 1 && !event.metaKey && !event.ctrlKey) return;
    if (!submitHandle) return;
    event.preventDefault();
    submit();
  };
  const inputId = useId();
  return (
    <div className="webui-extension-input" data-extension-input="true">
      {label ? (
        <label className="webui-extension-input-label" htmlFor={inputId}>
          {label}
        </label>
      ) : null}
      <div className="webui-extension-input-row">
        {rows > 1 ? (
          <WebuiTextarea
            id={inputId}
            controlSize="compact"
            rows={rows}
            value={value}
            placeholder={placeholder}
            aria-label={label ?? placeholder ?? "扩展输入"}
            disabled={disabled}
            onChange={(event) => changed(event.currentTarget.value)}
            onKeyDown={keyDown}
          />
        ) : (
          <WebuiTextInput
            id={inputId}
            controlSize="compact"
            value={value}
            placeholder={placeholder}
            aria-label={label ?? placeholder ?? "扩展输入"}
            disabled={disabled}
            onChange={(event) => changed(event.currentTarget.value)}
            onKeyDown={keyDown}
          />
        )}
        {typeof propsRecord.submitLabel === "string" && submitHandle ? (
          <WebuiButton
            variant="secondary"
            size="inline-dense"
            disabled={!submitHandle}
            onClick={submit}
          >
            {propsRecord.submitLabel}
          </WebuiButton>
        ) : null}
      </div>
    </div>
  );
}

function ExtensionSelect(props: {
  readonly propsRecord: Record<string, unknown>;
  readonly onGesture: GestureHandler;
}): ReactNode {
  const { propsRecord, onGesture } = props;
  const handle = handleOf(propsRecord.onSelect);
  const options = Array.isArray(propsRecord.options)
    ? (propsRecord.options as Array<{ value: string; label: string }>).filter(
        (option) =>
          option &&
          typeof option === "object" &&
          typeof option.value === "string" &&
          typeof option.label === "string",
      )
    : [];
  const label = typeof propsRecord.label === "string" ? propsRecord.label : undefined;
  const fieldId = useId();
  return (
    <div className="webui-extension-select" data-extension-select="true">
      {label ? (
        <span className="webui-extension-input-label" id={`${fieldId}-label`}>
          {label}
        </span>
      ) : null}
      <WebuiSelectMenu
        id={fieldId}
        labelId={`${fieldId}-label`}
        aria-label={label ?? "扩展选择"}
        options={options}
        value={typeof propsRecord.value === "string" ? propsRecord.value : options[0]?.value ?? ""}
        disabled={!handle}
        onChange={(value) => {
          if (handle) onGesture(handle.plugin, handle.handle, "select", value);
        }}
      />
    </div>
  );
}

function ExtensionSwitch(props: {
  readonly propsRecord: Record<string, unknown>;
  readonly onGesture: GestureHandler;
}): ReactNode {
  const { propsRecord, onGesture } = props;
  const handle = handleOf(propsRecord.onChange);
  const checked = propsRecord.checked === true;
  const label =
    typeof propsRecord.label === "string" && propsRecord.label.trim()
      ? propsRecord.label
      : "扩展开关";
  return (
    <span className="webui-extension-switch" data-extension-switch="true">
      <ToggleSwitch
        checked={checked}
        label={label}
        disabled={!handle}
        onChange={(next) => {
          if (handle) onGesture(handle.plugin, handle.handle, "change", next);
        }}
      />
      <span className="webui-extension-text">{label}</span>
    </span>
  );
}

function TreeNode(props: {
  readonly node: ExtensionTree;
  readonly pluginId: string;
  readonly onGesture: GestureHandler;
}): ReactNode {
  const { node, pluginId, onGesture } = props;
  if (typeof node === "string") return node;
  const element = node;
  const propsRecord = (element.props ?? {}) as Record<string, unknown>;
  const children = (element.children ?? []).map((child, index) => (
    <TreeNode
      key={typeof child === "string" ? `${index}:${child}` : (child.key ?? index)}
      node={child}
      pluginId={pluginId}
      onGesture={onGesture}
    />
  ));
  const gestureFor = (
    value: unknown,
    gesture: GestureKind,
    payload?: string | boolean,
  ): void => {
    const handle = handleOf(value);
    if (!handle) return;
    onGesture(handle.plugin || pluginId, handle.handle, gesture, payload);
  };
  switch (element.type) {
    case "Box":
      return (
        <div className="webui-extension-box" style={boxStyle(propsRecord)}>
          {children}
        </div>
      );
    case "Text": {
      const text =
        typeof propsRecord.text === "string"
          ? propsRecord.text
          : children.length > 0
            ? children
            : "";
      return textSpan(propsRecord, children, text);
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
        <span
          className="webui-extension-tag"
          data-tone={typeof propsRecord.tone === "string" ? propsRecord.tone : undefined}
        >
          {typeof propsRecord.label === "string" ? propsRecord.label : children}
        </span>
      );
    case "Button": {
      const handle = handleOf(propsRecord.onPress);
      const label = typeof propsRecord.label === "string" ? propsRecord.label : children;
      if (propsRecord.role === "dismiss") {
        return (
          <WebuiButton
            variant="plain"
            size="inline-tiny"
            className="webui-extension-button webui-extension-button--dismiss"
            aria-label={typeof propsRecord.label === "string" && propsRecord.label.trim() ? propsRecord.label : "关闭"}
            disabled={propsRecord.disabled === true || !handle}
            onClick={() => gestureFor(propsRecord.onPress, "press")}
          >
            ×
          </WebuiButton>
        );
      }
      return (
        <WebuiButton
          variant={propsRecord.variant === "plain" ? "plain" : "secondary"}
          size="inline-dense"
          className="webui-extension-button"
          disabled={propsRecord.disabled === true || !handle}
          onClick={() => gestureFor(propsRecord.onPress, "press")}
        >
          {label}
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
      const rawMax =
        typeof propsRecord.max === "number" && propsRecord.max > 0 ? propsRecord.max : 100;
      const percent = Math.max(0, Math.min(100, (rawValue / rawMax) * 100));
      return (
        <span className="webui-extension-progress">
          <FeedbackProgress
            label={typeof propsRecord.label === "string" ? propsRecord.label : "进度"}
            value={rawValue}
            max={rawMax}
            className="webui-extension-progress-track"
          />
          <span>
            {typeof propsRecord.valueText === "string"
              ? propsRecord.valueText
              : `${Math.round(percent)}%`}
          </span>
        </span>
      );
    }
    case "Link": {
      const href = typeof propsRecord.href === "string" ? propsRecord.href : "";
      const safe = /^https?:\/\//iu.test(href) ? href : undefined;
      const label =
        typeof propsRecord.label === "string" ? propsRecord.label : children;
      return safe ? (
        <a className="webui-extension-link" href={safe} target="_blank" rel="noreferrer noopener">
          {label}
        </a>
      ) : (
        <span className="webui-extension-text">{label}</span>
      );
    }
    case "Svg": {
      const source = typeof propsRecord.source === "string" ? propsRecord.source : "";
      const width = typeof propsRecord.width === "number" ? propsRecord.width : undefined;
      const height = typeof propsRecord.height === "number" ? propsRecord.height : undefined;
      const alt = typeof propsRecord.alt === "string" ? propsRecord.alt : "";
      return (
        <img
          className="webui-extension-svg"
          data-testid="extension-svg"
          src={svgDataUrl(source)}
          alt={alt}
          aria-hidden={alt ? undefined : true}
          draggable={false}
          style={{
            ...(width === undefined ? {} : { width: `${width}px` }),
            ...(height === undefined ? {} : { height: `${height}px` }),
          }}
        />
      );
    }
    case "Input":
      return <ExtensionInput propsRecord={propsRecord} onGesture={onGesture} />;
    case "Select":
      return <ExtensionSelect propsRecord={propsRecord} onGesture={onGesture} />;
    case "Switch":
      return <ExtensionSwitch propsRecord={propsRecord} onGesture={onGesture} />;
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
  const onGesture: GestureHandler = (pluginId, handle, gesture, value) => {
    void props.owner.press(props.sessionId!, pluginId, handle, {
      ...(value === undefined ? {} : { value }),
      gesture,
    });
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
          <TreeNode node={row.tree} pluginId={row.pluginId} onGesture={onGesture} />
        </div>
      ))}
    </section>
  );
}

/** One extension pane, rendered inside a workspace panel tab. */
export function ExtensionPaneView(props: {
  readonly owner: ExtensionOwner;
  readonly sessionId: string;
  readonly pluginId: string;
  readonly paneId: string;
}) {
  const snapshot = useExtensionOwner(props.owner, props.sessionId, false);
  const pane =
    snapshot.sessionId === props.sessionId
      ? snapshot.panes.find(
          (candidate) =>
            candidate.pluginId === props.pluginId && candidate.paneId === props.paneId,
        )
      : undefined;
  const onGesture: GestureHandler = (pluginId, handle, gesture, value) => {
    void props.owner.press(props.sessionId, pluginId, handle, {
      ...(value === undefined ? {} : { value }),
      gesture,
    });
  };
  if (!pane) {
    return (
      <FeedbackEmpty
        className="webui-extension-pane-empty"
        testId="extension-pane-empty"
        title="这个扩展还没有渲染该侧栏内容。"
      />
    );
  }
  return (
    <div
      className="webui-extension-pane-body"
      data-testid="extension-pane-tab"
      data-extension-pane={`${pane.pluginId}:${pane.paneId}`}
      data-extension-plugin={pane.pluginId}
      data-extension-pane-id={pane.paneId}
    >
      {snapshot.error && snapshot.sessionId === props.sessionId ? (
        <FeedbackError
          className="webui-extension-error"
          message={webuiExtensionErrorText(snapshot.error)}
          dataAttributes={{ "data-webui-extension-error": "true" }}
        />
      ) : null}
      <TreeNode node={pane.tree} pluginId={pane.pluginId} onGesture={onGesture} />
    </div>
  );
}
