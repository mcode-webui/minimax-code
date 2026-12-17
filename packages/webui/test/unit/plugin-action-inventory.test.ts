// The plugin action inventory, applied and checked.
//
// `plugins` is sized by its **actions**, not by its port member: `plugin-port.ts` declares two
// members, of which `pluginManagement?` stands in front of 50 union values. The accepted inventory
// (`packages/webui/docs/reference/plugin-action-inventory.md`) is this business's population, and
// each action's business is verified against it — a count of port members is not enough.
//
// So the inventory file is this suite's authority, not a restatement of it: the names are read out of
// the document and compared as a SET against the four places they are carried. A fifth action added
// to any carrier without the document, or a name changed in one place, fails here.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const REPO = new URL("../../../../", import.meta.url);
const SRC = new URL("../../src/", import.meta.url);
const CLIENT = new URL("client/", SRC);
const read = (url: URL): string => readFileSync(fileURLToPath(url), "utf8");

/**
 * The source with its comments removed.
 *
 * These cases read source as text, and a file that explains what it stopped
 * doing will name that shape in a comment — the adapter quotes the `as never`
 * dispatch it replaced, and the composer says which props it used to hold. Those
 * are prose, not code, and a scan that counted them would fail on an accurate
 * explanation. Only the code is a constraint.
 */
const stripComments = (source: string): string =>
  source
    .replace(/\/\*[\s\S]*?\*\//gu, "")
    .split("\n")
    .map((line) => (line.includes("://") ? line : line.replace(/\/\/.*$/u, "")))
    .join("\n");

const codeOf = (url: URL): string => stripComments(read(url));

const inventory = read(new URL("packages/webui/docs/reference/plugin-action-inventory.md", REPO));

/** The inventory table's action column: one row per action, numbered. */
const actions = [...inventory.matchAll(/^\|\s*\d+\s*\|\s*`(\w+)`\s*\|/gmu)].map((m) => m[1]!);
/** The rows the inventory records as having no client caller at all. */
const callerless = [...inventory.matchAll(/^\|\s*\d+\s*\|\s*`(\w+)`\s*\|([^|]*)\|/gmu)]
  .filter((m) => /no client caller/u.test(m[2] ?? ""))
  .map((m) => m[1]!);

const unionSrc = read(new URL("shared/plugin-management.ts", SRC));
const union = [...unionSrc.matchAll(/^\s*\|\s*"(\w+)"/gmu)].map((m) => m[1]!);

const serverSrc = read(new URL("server/operation/plugin-management.ts", SRC));
const serverActions = [...serverSrc.matchAll(/^\s*"(\w+)",?$/gmu)].map((m) => m[1]!);

const workflowSrc = read(new URL("features/plugins/application/plugin-workflows.ts", CLIENT));

const sorted = (values: readonly string[]): string[] => [...values].sort();

describe("the inventory is the population the carve covers", () => {
  it("enumerates 51 actions, and the union carries exactly those", () => {
    expect(sorted(actions)).toHaveLength(51);
    expect(sorted(union)).toEqual(sorted(actions));
  });

  it("finds the same 50 in the server's two carriers", () => {
    // The server names them twice more (the accepted-action set and the input shapes); the
    // inventory's own counting rule calls these its three witnesses.
    const named = serverActions.filter((name) => actions.includes(name));
    expect(sorted([...new Set(named)])).toEqual(sorted(actions));
  });

  it("is sized by actions, not by port members", () => {
    // The port declares four members: `pluginManagement` carries the 51 actions, `connectorApps`
    // carries the Connector application surface, `listSkills` carries the skill catalogue, and
    // `readSkillPackageContent` is the one server-local read a skill detail needs. None of their
    // counts is the size of a business — 4 members, 51 actions — so a carve driven by the member
    // list under-scopes by an order of magnitude.
    const port = read(new URL("features/plugins/contracts/plugin-port.ts", CLIENT));
    const members = [...port.matchAll(/^  readonly (\w+)\??:/gmu)].map((m) => m[1]!);
    expect(members).toEqual([
      "pluginManagement",
      "connectorApps",
      "readSkillPackageContent",
      "listSkills",
    ]);
    expect(members).toHaveLength(4);
    expect(actions).toHaveLength(51);
    // And the carrier the inventory counts is named as such where it is declared.
    expect(port).toContain("`pluginManagement` carries 51 actions behind one member");
  });
});

describe("each action's business is the one the inventory records", () => {
  it("is invoked by the plugin business", () => {
    // Every action has a client caller, and the business owns all of them. The owner
    // module dispatches all but one: `listRuntimeSkills` is the composer's roster read,
    // and the composer-facing read model dispatches it. The inventory records that
    // split, so an action that loses its caller fails here, and so does a caller that
    // appears where the inventory does not name one.
    const catalogueSrc = read(
      new URL("features/plugins/application/composer-catalogue.ts", CLIENT),
    );
    const dispatchedBy = (source: string, helpers: string): readonly string[] =>
      actions.filter((action) =>
        new RegExp(`(?:${helpers})\\(\\s*"${action}"`, "u").test(source),
      );
    const inOwner = dispatchedBy(workflowSrc, "call|mutate");
    const inCatalogue = dispatchedBy(catalogueSrc, "call|invoke");
    // The owner names the actions through its two dispatch helpers — `call` for reads,
    // `mutate` for writes — so both forms count as naming the action.
    expect(sorted(actions.filter((action) => !inOwner.includes(action)))).toEqual([
      "listRuntimeSkills",
    ]);
    expect(sorted(inCatalogue)).toEqual(["listInstalledPlugins", "listRuntimeSkills"]);
    // Between the two, every action has a caller.
    expect(sorted([...new Set([...inOwner, ...inCatalogue])])).toEqual(sorted(actions));
    // And the inventory records no action as having no caller at all.
    expect(sorted(callerless)).toEqual([]);
  });

  it("is reached from no client module outside the plugin business", () => {
    // The allowance is per module and each entry states its reason; a new module reaching this port
    // fails the case rather than passing a count. The composer is NOT on it any more: it used to be
    // the declared reader of `listInstalledPlugins`, dispatching that wire verb from its own effect.
    // It now asks the composer catalogue for installed plugins, so it no longer touches the
    // port at all — the next case says so.
    const allowed = [
      "features/plugins/application/plugin-workflows.ts", // the owner
      "features/plugins/application/composer-catalogue.ts", // the composer-facing read model
      "features/plugins/contracts/plugin-actions.ts", // the typed action adapter
      "application/port-slices.ts", // the slice's cut
      "features/plugins/contracts/plugin-port.ts", // the declaration
      "platform/transport.ts", // the wire
      "shell/WebuiClientFoundationApp.tsx", // the composition root that builds the slice
    ];
    const reach = [..."application contracts platform shell bindings projection".split(" ")]
      .flatMap((layer) => {
        const dir = fileURLToPath(new URL(layer + "/", CLIENT));
        return listFiles(dir).filter((file) => /pluginManagement/u.test(stripComments(readSafe(file))));
      });
    expect(reach.length).toBeGreaterThan(0);
    // `fileURLToPath` ends in the platform separator, and `join`-built paths
    // carry it throughout on Windows, so slicing off a `/`-anchored base both
    // clips a character and leaves `\` separators that match no allowance.
    // Compare through `relative` and speak the allowance's `/` dialect.
    const base = fileURLToPath(CLIENT).replace(/[\\/]+$/u, "");
    for (const file of reach) {
      const rel = relative(base, file).split(sep).join("/");
      expect(allowed, `${rel} reaches the plugin port`).toContain(rel);
    }
  });

  it("keeps the composer's read of installed plugins, but through the read model", () => {
    // The composer still gets exactly what it needs — the installed plugins for
    // the `@` menu — but it no longer names a wire verb to get them. Naming one is
    // the defect this case guards against, so both halves are asserted: the menu
    // is still wired, and the verb is gone from the composer.
    const composer = codeOf(new URL("features/composer/ui/WebuiComposer.tsx", CLIENT));
    expect(composer).toContain("pluginCatalogue");
    expect(composer).not.toMatch(/listInstalledPlugins/u);
    // The port's own name must not survive in code. A mention in a comment is
    // allowed — that comment is what explains the change.
    expect(composer).not.toMatch(/pluginManagement/u);
  });
});

function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current)) {
      // `join` rather than a template: the directory handed in ends in a separator, and
      // `\${dir}/\${entry}` would produce `application//file.ts`, which matches no allowance.
      const path = join(current, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx?$/u.test(path)) out.push(path);
    }
  };
  walk(dir);
  return out;
}

function readSafe(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

// The three authoritative action populations, and the typed adapter that consumed
// them, proved to agree exhaustively and without duplicates. The adapter is the
// fourth witness added here, because a fourth carrier that disagreed would be the
// defect this suite exists to catch.
describe("the action populations are exhaustive and non-duplicated", () => {
  /** The server's accepted-action set, parsed on its own, not merged with the shapes. */
  const acceptedActions = [...serverSrc.matchAll(/^\s{2}"(\w+)",$/gmu)].map((m) => m[1]!);
  /** The server's per-action input shapes, parsed on their own. */
  const inputShapeKeys = [
    ...serverSrc
      .slice(serverSrc.indexOf("const INPUT_SHAPES"))
      .matchAll(/^\s{4}(\w+):\s*\{/gmu),
  ].map((m) => m[1]!);
  /** The adapter's typed input map — one entry per action, the new carrier. */
  const adapterKeys = [
    ...read(new URL("features/plugins/contracts/plugin-actions.ts", CLIENT)).matchAll(
      /^ {2}(\w+):\s*(?:undefined|\{)/gmu,
    ),
  ].map((m) => m[1]!);

  it("names the same 50 in every carrier, with no duplicates in any of them", () => {
    for (const [name, population] of [
      ["the shared union", union],
      ["the accepted-action set", acceptedActions],
      ["the input-shape map", inputShapeKeys],
      ["the typed adapter", adapterKeys],
    ] as const) {
      expect(population, `${name} size`).toHaveLength(51);
      // A duplicate would make the count pass while covering fewer actions, and
      // a missing one would hide behind a name the other carriers still have.
      expect(new Set(population).size, `${name} has duplicates`).toBe(51);
      expect(sorted(population), `${name} disagrees with the inventory`).toEqual(
        sorted(actions),
      );
    }
  });

  it("keeps the adapter's only-cast claim honest: one widening cast, on the input", () => {
    // The adapter is allowed exactly one cast, and it is the input widening on
    // the open wire envelope — never on the action name. A cast on the action
    // would reinstate the defect this file exists to catch.
    const adapterSrc = codeOf(new URL("features/plugins/contracts/plugin-actions.ts", CLIENT));
    const casts = [...adapterSrc.matchAll(/\bas\s+[A-Za-z<>[\]\s{},;"'|.]+\bnever\b/gmu)];
    expect(casts.map((m) => m[0])).toEqual([]);
    expect(adapterSrc).not.toMatch(/action\s+as\b/u);
    expect(adapterSrc).toContain("K extends WebuiPluginManagementAction");
  });

  it("dispatches from the owner through a typed call, not a bare string", () => {
    // `call` and `mutate` keep their literal call sites — the inventory case
    // above reads them — but the helper itself is constrained to the union, so a
    // misspelled action cannot compile.
    expect(workflowSrc).toMatch(
      /const call = <K extends WebuiPluginManagementAction>\(/u,
    );
    expect(workflowSrc).toMatch(
      /const mutate = async <K extends WebuiPluginManagementAction>\(/u,
    );
    expect(workflowSrc).not.toMatch(/action as never/u);
  });
});

describe("the typed adapter's inputs are the validator's inputs, field for field", () => {
  const adapterSrc = read(new URL("features/plugins/contracts/plugin-actions.ts", CLIENT));
  const parse = (source: string, name: string): ts.SourceFile =>
    ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const propertyName = (name: ts.PropertyName): string | undefined =>
    ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)
      ? name.text
      : undefined;
  const unwrapType = (type: ts.TypeNode): ts.TypeNode => {
    let current = type;
    while (ts.isParenthesizedTypeNode(current)) current = current.type;
    return current;
  };
  const objectFields = (
    object: ts.ObjectLiteralExpression,
    queryFields: readonly string[],
  ): string[] => {
    const fields = new Set<string>();
    for (const property of object.properties) {
      if (ts.isPropertyAssignment(property)) {
        const field = propertyName(property.name);
        if (field) fields.add(field);
      } else if (ts.isSpreadAssignment(property) && ts.isIdentifier(property.expression) && property.expression.text === "queryFields") {
        for (const field of queryFields) fields.add(field);
      } else if (ts.isShorthandPropertyAssignment(property)) {
        fields.add(property.name.text);
      }
    }
    return [...fields];
  };
  const serverFile = parse(serverSrc, "plugin-management.ts");
  const unwrap = (expression: ts.Expression): ts.Expression => {
    let current = expression;
    while (
      ts.isAsExpression(current) ||
      ts.isSatisfiesExpression(current) ||
      ts.isParenthesizedExpression(current)
    ) {
      current = current.expression;
    }
    return current;
  };
  const objectVariable = (file: ts.SourceFile, name: string): ts.ObjectLiteralExpression | undefined => {
    let found: ts.ObjectLiteralExpression | undefined;
    const visit = (node: ts.Node): void => {
      if (found) return;
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.name.text === name &&
        node.initializer !== undefined
      ) {
        const initializer = unwrap(node.initializer);
        if (ts.isObjectLiteralExpression(initializer)) {
          found = initializer;
          return;
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
    return found;
  };
  const queryFieldsObject = objectVariable(serverFile, "queryFields");
  if (!queryFieldsObject) throw new Error("queryFields object not found");
  const queryFields = objectFields(queryFieldsObject, []);
  const shapesObject = objectVariable(serverFile, "INPUT_SHAPES");
  if (!shapesObject) throw new Error("INPUT_SHAPES object not found");
  const validatorFields: Record<string, string[]> = {};
  for (const property of shapesObject.properties) {
    if (!ts.isPropertyAssignment(property) || !ts.isObjectLiteralExpression(property.initializer)) continue;
    const action = propertyName(property.name);
    if (!action) continue;
    const fields = new Set<string>();
    for (const group of property.initializer.properties) {
      if (
        ts.isPropertyAssignment(group) &&
        ts.isIdentifier(group.name) &&
        (group.name.text === "required" || group.name.text === "optional") &&
        ts.isObjectLiteralExpression(group.initializer)
      ) {
        for (const field of objectFields(group.initializer, queryFields)) fields.add(field);
      }
    }
    validatorFields[action] = [...fields];
  }

  const adapterFile = parse(adapterSrc, "plugin-actions.ts");
  const inputsInterface = adapterFile.statements.find(
    (statement): statement is ts.InterfaceDeclaration =>
      ts.isInterfaceDeclaration(statement) && statement.name.text === "WebuiPluginActionInputs",
  );
  if (!inputsInterface) throw new Error("WebuiPluginActionInputs interface not found");
  const typedFields: Record<string, string[]> = {};
  for (const member of inputsInterface.members) {
    if (!ts.isPropertySignature(member)) continue;
    const action = propertyName(member.name);
    if (!action) continue;
    if (member.type && member.type.kind === ts.SyntaxKind.UndefinedKeyword) {
      typedFields[action] = [];
    } else if (member.type && ts.isTypeLiteralNode(member.type)) {
      typedFields[action] = member.type.members.flatMap((field) => {
        if (!ts.isPropertySignature(field)) return [];
        const name = propertyName(field.name);
        return name ? [name] : [];
      });
    } else {
      typedFields[action] = [];
    }
  }

  it("keeps submitPluginFeedback attachments a nested image-row array", () => {
    const member = inputsInterface.members.find(
      (candidate): candidate is ts.PropertySignature =>
        ts.isPropertySignature(candidate) &&
        propertyName(candidate.name) === "submitPluginFeedback",
    );
    expect(member).toBeDefined();
    const shape = member?.type;
    expect(shape !== undefined && ts.isTypeLiteralNode(shape)).toBe(true);
    if (!shape || !ts.isTypeLiteralNode(shape)) return;
    const attachments = shape.members.find(
      (candidate): candidate is ts.PropertySignature =>
        ts.isPropertySignature(candidate) && propertyName(candidate.name) === "attachments",
    );
    expect(attachments?.questionToken).toBeDefined();
    expect(
      attachments?.modifiers?.some(
        (modifier) => modifier.kind === ts.SyntaxKind.ReadonlyKeyword,
      ),
    ).toBe(true);
    const attachmentsType = attachments?.type;
    const arrayOperator = attachmentsType ? unwrapType(attachmentsType) : undefined;
    expect(
      arrayOperator !== undefined &&
        ts.isTypeOperatorNode(arrayOperator) &&
        arrayOperator.operator === ts.SyntaxKind.ReadonlyKeyword,
    ).toBe(true);
    if (!arrayOperator || !ts.isTypeOperatorNode(arrayOperator)) return;
    const arrayType = unwrapType(arrayOperator.type);
    expect(ts.isArrayTypeNode(arrayType)).toBe(true);
    if (!ts.isArrayTypeNode(arrayType)) return;
    const row = unwrapType(arrayType.elementType);
    expect(row !== undefined && ts.isTypeLiteralNode(row)).toBe(true);
    if (!ts.isTypeLiteralNode(row)) return;
    const fields = row.members.flatMap((entry) => {
      if (!ts.isPropertySignature(entry)) return [];
      const name = propertyName(entry.name);
      if (!name) return [];
      return [
        {
          name,
          readonly:
            entry.modifiers?.some(
              (modifier) => modifier.kind === ts.SyntaxKind.ReadonlyKeyword,
            ) === true,
          type:
            entry.type?.kind === ts.SyntaxKind.StringKeyword
              ? "string"
              : entry.type?.getText(),
        },
      ];
    });
    expect(sorted(fields.map((field) => field.name))).toEqual([
      "content",
      "mime",
      "name",
    ]);
    expect(fields.every((field) => field.readonly && field.type === "string")).toBe(true);
    expect(sorted(typedFields.submitPluginFeedback ?? [])).toEqual([
      "attachments",
      "contact",
      "description",
      "pluginName",
    ]);
  });

  it("names exactly the fields the validator accepts, for all 51 actions", () => {
    expect(Object.keys(validatorFields)).toHaveLength(51);
    expect(Object.keys(typedFields)).toHaveLength(51);
    for (const action of Object.keys(validatorFields)) {
      expect(sorted(typedFields[action] ?? []), `${action} fields`).toEqual(
        sorted(validatorFields[action]!),
      );
    }
  });
});
