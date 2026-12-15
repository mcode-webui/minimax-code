/**
 * Render-tree contract for plugin extensions in the WebUI.
 *
 * The element names, node shape and limits follow the Desktop extension
 * contract (`@mavis/shared/plugin-extension`): a node is a string or
 * `{ type, key?, props, children? }`, callbacks are opaque `{ plugin, handle }`
 * handles, and the host validates the tree before it reaches a renderer.
 */

export const EXTENSION_BAND_SITE = "above-prompt" as const;
export const EXTENSION_BAND_LIST_SITE = "above-prompt-list" as const;
export const EXTENSION_PANE_SITE = "pane" as const;
export const EXTENSION_RENDER_EVENT = "ui.render" as const;

/**
 * Observe events an extension may subscribe to with `on(event, matcher?, hook)`.
 * The names and matcher fields follow the Desktop author contract
 * (`sdk/contracts/events.ts`); `tool.call`, `tool.result` and `session.measure`
 * are accepted at registration but only delivered once the runtime feeds those
 * signals.
 */
export const EXTENSION_OBSERVE_EVENT_TABLE = Object.freeze([
  { event: "session.start", matcherFields: [] as const },
  { event: "turn.start", matcherFields: [] as const },
  { event: "turn.complete", matcherFields: [] as const },
  { event: "tool.call", matcherFields: ["tool", "server"] as const },
  { event: "tool.result", matcherFields: ["tool", "server"] as const },
  { event: "session.measure", matcherFields: [] as const },
  { event: "ui.close", matcherFields: ["id"] as const },
  { event: "command.run", matcherFields: ["command"] as const },
]);
export type ExtensionObserveEventName =
  (typeof EXTENSION_OBSERVE_EVENT_TABLE)[number]["event"];

export function isExtensionObserveEvent(
  name: unknown,
): name is ExtensionObserveEventName {
  return EXTENSION_OBSERVE_EVENT_TABLE.some((entry) => entry.event === name);
}

/** Desktop's slash-command name rule and reserved built-in names. */
export const EXTENSION_COMMAND_NAME_MAX = 64;
export const EXTENSION_COMMAND_NAME_PATTERN = new RegExp(
  `^[A-Za-z0-9_-]{1,${EXTENSION_COMMAND_NAME_MAX}}$`,
  "u",
);
export const EXTENSION_COMMAND_DESCRIPTION_MAX = 200;
export const EXTENSION_COMMAND_ARGUMENT_HINT_MAX = 64;
export const EXTENSION_COMMAND_TEXT_MAX = 500;
export const EXTENSION_COMMAND_ARGS_MAX = 4096;
export const EXTENSION_COMMAND_DEADLINE_MS = 15_000;
export const EXTENSION_COMMAND_LIMIT_PER_SESSION = 32;
export const EXTENSION_COMMAND_REGISTER_CALLS_PER_ACTIVATION = 64;
export const EXTENSION_RESERVED_COMMAND_NAMES = new Set<string>([
  "advisor",
  "btw",
  "clear",
  "cloud",
  "compact",
  "fork",
  "goal",
  "mcp",
  "memory",
  "new",
  "new-bunny",
  "plan",
  "review",
  "sidechat",
  "turn-to-session",
]);

/** Case-folded command identity without a plugin/skill prefix, as Desktop matches it. */
export function extensionCommandNameKey(name: string): string {
  return name.slice(name.lastIndexOf(":") + 1).toLowerCase();
}

export const EXTENSION_BAND_ELEMENTS = [
  "Box",
  "Text",
  "Button",
  "Tag",
  "Spinner",
  "Progress",
  "Link",
  "Svg",
] as const;

export const EXTENSION_PANE_ELEMENTS = [
  ...EXTENSION_BAND_ELEMENTS,
  "Markdown",
  "Code",
  "Svg",
  "Input",
  "Select",
  "Switch",
] as const;

export const EXTENSION_ELEMENT_NAMES = EXTENSION_PANE_ELEMENTS;
export type ExtensionElementName = (typeof EXTENSION_ELEMENT_NAMES)[number];

export interface ExtensionHandle {
  readonly plugin: string;
  readonly handle: number;
}

export interface ExtensionDiagnostic {
  readonly level: "error" | "warning";
  readonly code: string;
  readonly message: string;
  readonly fix?: string;
  readonly file?: string;
  readonly line?: number;
  readonly column?: number;
}

export interface ExtensionElement {
  readonly type: ExtensionElementName;
  readonly key?: string;
  readonly props?: Readonly<Record<string, unknown>>;
  readonly children?: readonly ExtensionTree[];
}

export type ExtensionTree = string | ExtensionElement;

export const EXTENSION_TREE_LIMITS = Object.freeze({
  maxNodes: 1_000,
  maxDepth: 24,
  maxBytes: 200 * 1024,
  maxTextLength: 10_000,
});

/** Desktop caps for a drawing carried by an `Svg` element. */
export const EXTENSION_SVG_SOURCE_MAX = 131_072;
export const EXTENSION_SVG_SIZE_MAX = 4_096;

export type ExtensionTreeValidation =
  | { readonly ok: true; readonly tree: ExtensionTree }
  | {
      readonly ok: false;
      readonly path: readonly (string | number)[];
      readonly message: string;
    };

const PROP_KEYS: Readonly<Record<ExtensionElementName, readonly string[]>> = {
  Box: [
    "padding",
    "gap",
    "direction",
    "align",
    "justify",
    "wrap",
    "grow",
    "border",
    "radius",
    "background",
    "hover",
    "scope",
    "width",
    "shrink",
    "scrollX",
    "paddingX",
    "paddingY",
  ],
  Text: [
    "text",
    "size",
    "weight",
    "tone",
    "background",
    "truncate",
    "mono",
    "tabular",
    "maxLines",
  ],
  Markdown: ["text", "dim"],
  Code: ["source", "language", "wrap"],
  Tag: ["label", "tone"],
  Button: [
    "label",
    "tone",
    "size",
    "disabled",
    "icon",
    "variant",
    "role",
    "onPress",
  ],
  Input: [
    "value",
    "placeholder",
    "label",
    "rows",
    "submitLabel",
    "onInput",
    "onSubmit",
  ],
  Select: ["value", "options", "label", "onSelect"],
  Switch: ["checked", "label", "onChange"],
  Spinner: ["label"],
  Progress: ["label", "value", "max", "valueText", "tone"],
  Link: ["href", "label", "size"],
  Svg: ["source", "alt", "width", "height"],
};

const CALLBACK_KEYS = new Set([
  "onPress",
  "onInput",
  "onSubmit",
  "onSelect",
  "onChange",
]);

const SCRIPT_OR_EVENT_MARKUP =
  /<\s*\/?\s*(?:script|foreignObject|iframe|object|embed|link|meta)\b|<!doctype|<!entity|\son[a-z]+\s*=|javascript:/iu;
const EXTERNAL_REFERENCE_MARKUP =
  /(?:href|xlink:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/giu;
const EXTERNAL_CSS_REFERENCE = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/giu;

/**
 * A conservative gate in front of SVG rendering. The WebUI draws the markup
 * through an `<img>` data URL, which does not run scripts; this rejects the
 * shapes that should never reach an image sink in the first place.
 */
export function extensionSvgSourceProblem(source: string): string | undefined {
  if (typeof source !== "string" || source.trim() === "") return "SVG source is empty.";
  if (source.length > EXTENSION_SVG_SOURCE_MAX) {
    return `SVG source is longer than ${EXTENSION_SVG_SOURCE_MAX} characters.`;
  }
  if (!/^\s*(?:<\?xml[^>]*>\s*)?<svg[\s>]/iu.test(source)) {
    return "SVG source must start with an <svg> element.";
  }
  if (SCRIPT_OR_EVENT_MARKUP.test(source)) {
    return "SVG source contains active markup (script, foreignObject, event handler or external reference).";
  }
  for (const match of source.matchAll(EXTERNAL_REFERENCE_MARKUP)) {
    const target = (match[1] ?? match[2] ?? "").trim();
    if (
      target.startsWith("#") ||
      /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,/iu.test(target)
    ) {
      continue;
    }
    return "SVG source references a resource outside the drawing.";
  }
  for (const match of source.matchAll(EXTERNAL_CSS_REFERENCE)) {
    const target = (match[1] ?? match[2] ?? match[3] ?? "").trim();
    if (target.startsWith("#") || /^data:image\//iu.test(target)) continue;
    return "SVG source embeds a CSS resource outside the drawing.";
  }
  return undefined;
}

function isHandle(value: unknown): value is ExtensionHandle {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  return (
    keys.length === 2 &&
    keys.every((key) => key === "plugin" || key === "handle") &&
    typeof record.plugin === "string" &&
    record.plugin.length > 0 &&
    typeof record.handle === "number" &&
    Number.isInteger(record.handle) &&
    record.handle >= 0
  );
}

/** Validate a render tree, its props allow-list and its limits. */
export function validateExtensionTree(
  value: unknown,
  options: {
    readonly elements?: readonly ExtensionElementName[];
    readonly limits?: typeof EXTENSION_TREE_LIMITS;
  } = {},
): ExtensionTreeValidation {
  const limits = options.limits ?? EXTENSION_TREE_LIMITS;
  const allowed = new Set<ExtensionElementName>(
    options.elements ?? EXTENSION_ELEMENT_NAMES,
  );
  let nodes = 0;
  let bytes = 0;
  const fail = (
    path: readonly (string | number)[],
    message: string,
  ): ExtensionTreeValidation => ({ ok: false, path, message });

  const walk = (
    current: unknown,
    path: readonly (string | number)[],
    depth: number,
  ): ExtensionTreeValidation => {
    if (depth > limits.maxDepth) return fail(path, "Render tree is too deep.");
    nodes += 1;
    bytes += 32;
    if (nodes > limits.maxNodes) return fail(path, "Render tree has too many nodes.");
    if (bytes > limits.maxBytes) return fail(path, "Render tree is too large.");
    if (typeof current === "string") {
      if (current.length > limits.maxTextLength) {
        return fail(path, "Render tree text is too long.");
      }
      bytes += current.length;
      if (bytes > limits.maxBytes) return fail(path, "Render tree is too large.");
      return { ok: true, tree: current };
    }
    if (typeof current !== "object" || current === null || Array.isArray(current)) {
      return fail(path, "Expected a text or element node.");
    }
    const record = current as Record<string, unknown>;
    const type = record.type;
    if (typeof type !== "string" || !allowed.has(type as ExtensionElementName)) {
      return fail([...path, "type"], `Unknown or disallowed element type: ${String(type)}`);
    }
    const elementType = type as ExtensionElementName;
    const unknownKey = Object.keys(record).find(
      (key) => !["type", "key", "props", "children"].includes(key),
    );
    if (unknownKey) return fail([...path, unknownKey], "Unknown node field.");
    if (record.key !== undefined && typeof record.key !== "string") {
      return fail([...path, "key"], "key must be a string.");
    }
    if (record.props !== undefined) {
      if (
        typeof record.props !== "object" ||
        record.props === null ||
        Array.isArray(record.props)
      ) {
        return fail([...path, "props"], "props must be an object.");
      }
      const declared = new Set(PROP_KEYS[elementType]);
      for (const [key, prop] of Object.entries(record.props as Record<string, unknown>)) {
        if (!declared.has(key)) {
          return fail([...path, "props", key], `Unknown prop for ${elementType}.`);
        }
        if (prop === undefined) continue;
        if (typeof prop === "function") {
          return fail(
            [...path, "props", key],
            "Callbacks must be converted to handles before rendering.",
          );
        }
        if (CALLBACK_KEYS.has(key) && !isHandle(prop)) {
          return fail([...path, "props", key], `${key} must be a callback handle.`);
        }
        if (key === "options") {
          if (
            !Array.isArray(prop) ||
            prop.some(
              (option) =>
                typeof option !== "object" ||
                option === null ||
                typeof (option as { value?: unknown }).value !== "string" ||
                typeof (option as { label?: unknown }).label !== "string",
            )
          ) {
            return fail([...path, "props", key], "options must be { value, label } entries.");
          }
          if (prop.length > 500) {
            return fail([...path, "props", key], "options has too many entries.");
          }
        } else if (key === "hover" && elementType === "Box") {
          if (
            typeof prop !== "object" ||
            prop === null ||
            Array.isArray(prop)
          ) {
            return fail([...path, "props", key], "hover must be an object.");
          }
          const hover = prop as Record<string, unknown>;
          const keys = Object.keys(hover);
          const unknownHoverKey = keys.find(
            (entry) => entry !== "background" && entry !== "display",
          );
          if (unknownHoverKey) {
            return fail(
              [...path, "props", key, unknownHoverKey],
              `Unknown hover field: ${unknownHoverKey}`,
            );
          }
          const tones = new Set([
            "primary",
            "secondary",
            "tertiary",
            "accent",
            "danger",
            "success",
            "warning",
          ]);
          if (
            hover.background !== undefined &&
            (typeof hover.background !== "string" ||
              !tones.has(hover.background))
          ) {
            return fail(
              [...path, "props", key, "background"],
              "hover.background must be a tone token.",
            );
          }
          if (
            hover.display !== undefined &&
            hover.display !== "show" &&
            hover.display !== "hide"
          ) {
            return fail(
              [...path, "props", key, "display"],
              "hover.display must be show or hide.",
            );
          }
        } else if (key === "source" && elementType === "Svg") {
          if (typeof prop !== "string") {
            return fail([...path, "props", key], "Svg source must be a string.");
          }
          const problem = extensionSvgSourceProblem(prop);
          if (problem) return fail([...path, "props", key], problem);
        } else if (
          elementType === "Svg" &&
          (key === "width" || key === "height")
        ) {
          if (
            typeof prop !== "number" ||
            !Number.isFinite(prop) ||
            prop <= 0 ||
            prop > EXTENSION_SVG_SIZE_MAX
          ) {
            return fail(
              [...path, "props", key],
              `Svg ${key} must be a finite number above 0 and at most ${EXTENSION_SVG_SIZE_MAX}.`,
            );
          }
        } else if (
          typeof prop !== "string" &&
          typeof prop !== "number" &&
          typeof prop !== "boolean" &&
          !isHandle(prop)
        ) {
          return fail([...path, "props", key], "Unsupported prop value.");
        }
        if (typeof prop === "string" && prop.length > limits.maxTextLength) {
          return fail([...path, "props", key], "Prop text is too long.");
        }
      }
    }
    if (record.children !== undefined) {
      if (!Array.isArray(record.children)) {
        return fail([...path, "children"], "children must be an array.");
      }
      for (let index = 0; index < record.children.length; index += 1) {
        const child = record.children[index];
        const validated = walk(child, [...path, "children", index], depth + 1);
        if (!validated.ok) return validated;
        bytes += 16;
      }
    }
    return { ok: true, tree: record as unknown as ExtensionElement };
  };

  return walk(value, [], 0);
}
