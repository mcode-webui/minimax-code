/**
 * Render-tree contract for plugin extensions in the WebUI.
 *
 * The element names, node shape and limits follow the Desktop extension
 * contract (`@mavis/shared/plugin-extension`): a node is a string or
 * `{ type, key?, props, children? }`, callbacks are opaque `{ plugin, handle }`
 * handles, and the host validates the tree before it reaches a renderer.
 */

export const EXTENSION_BAND_SITE = "above-prompt" as const;
export const EXTENSION_PANE_SITE = "pane" as const;
export const EXTENSION_RENDER_EVENT = "ui.render" as const;

export const EXTENSION_BAND_ELEMENTS = [
  "Box",
  "Text",
  "Button",
  "Tag",
  "Spinner",
  "Progress",
  "Link",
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
    "width",
    "shrink",
    "scrollX",
    "paddingX",
    "paddingY",
  ],
  Text: [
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

function isHandle(value: unknown): value is ExtensionHandle {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.plugin === "string" &&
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
        if (typeof validated.tree === "string" || validated.tree) {
          bytes += 16;
        }
      }
    }
    return { ok: true, tree: record as unknown as ExtensionElement };
  };

  return walk(value, [], 0);
}
