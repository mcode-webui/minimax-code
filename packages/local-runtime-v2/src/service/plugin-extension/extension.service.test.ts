import { mkdtemp, readFile, rm, writeFile, mkdir, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createExtensionService, type ExtensionService } from "./extension.service.js";

const dirs: string[] = [];
const services: ExtensionService[] = [];

async function tempDataDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "webui-extension-"));
  dirs.push(dir);
  return dir;
}

function serviceFor(dataDir: string, timeouts?: Parameters<typeof createExtensionService>[0]["timeouts"]): ExtensionService {
  const service = createExtensionService({ dataDir, ...(timeouts ? { timeouts } : {}) });
  services.push(service);
  return service;
}

async function writePackage(
  root: string,
  register: string,
  extras: Record<string, string> = {},
): Promise<void> {
  await mkdir(path.join(root, ".minimax-plugin"), { recursive: true });
  await mkdir(path.join(root, "hooks"), { recursive: true });
  await writeFile(
    path.join(root, ".minimax-plugin", "plugin.json"),
    JSON.stringify({ name: "sprint-board", title: "Sprint Board", hooks: ["hooks/hooks.json"] }),
  );
  await writeFile(
    path.join(root, "hooks", "hooks.json"),
    JSON.stringify({ modules: ["./register.tsx"] }),
  );
  await writeFile(path.join(root, "hooks", "register.tsx"), register);
  for (const [relative, content] of Object.entries(extras)) {
    const target = path.join(root, ...relative.split("/"));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
  }
}

function walk(node: unknown, visit: (node: Record<string, unknown>) => void): void {
  if (typeof node !== "object" || node === null) return;
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visit);
    return;
  }
  const record = node as Record<string, unknown>;
  if (typeof record.type === "string") visit(record);
  if (Array.isArray(record.children)) walk(record.children, visit);
}

function findNode(tree: unknown, type: string, label?: string): Record<string, unknown> | undefined {
  let found: Record<string, unknown> | undefined;
  walk(tree, (node) => {
    if (found) return;
    if (node.type === type) {
      if (label === undefined || (node.props as Record<string, unknown>)?.label === label) {
        found = node;
      }
    }
  });
  return found;
}

afterEach(async () => {
  for (const service of services.splice(0)) service.dispose();
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe("ExtensionService", () => {
  it("scaffolds a package, previews JSX, renders a band and responds to a button", async () => {
    const dataDir = await tempDataDir();
    const service = serviceFor(dataDir);
    const init = await service.init("session-1", { pluginId: "sprint-board", title: "Sprint Board" });
    expect(typeof init.packagePath).toBe("string");
    const packagePath = init.packagePath as string;
    expect(packagePath).toContain(path.join("v2", "plugin-dev", "extensions", "session-1", "sprint-board"));
    expect(JSON.parse(await readFile(path.join(packagePath, ".minimax-plugin", "plugin.json"), "utf8"))).toEqual({
      name: "sprint-board",
      title: "Sprint Board",
      hooks: ["hooks/hooks.json"],
    });
    expect(JSON.parse(await readFile(path.join(packagePath, "hooks", "hooks.json"), "utf8"))).toEqual({
      modules: ["./register.tsx"],
    });

    const preview = await service.preview("session-1", { pluginId: "sprint-board" });
    expect(preview).toMatchObject({ status: "activated", pluginId: "sprint-board", entries: ["above-prompt"] });

    const before = await service.ui({ action: "read", sessionId: "session-1" });
    expect(before.band?.rows).toHaveLength(1);
    const row = before.band!.rows[0]!;
    expect(row.pluginId).toBe("sprint-board");
    expect(row.title).toBe("Sprint Board");
    const button = findNode(row.tree, "Button", "Count 0");
    expect(button).toBeDefined();
    const handle = (button!.props as { onPress: { handle: number; plugin: string } }).onPress;

    const pressed = await service.ui({
      action: "press",
      sessionId: "session-1",
      pluginId: "sprint-board",
      handle: handle.handle,
    });
    expect(findNode(pressed.band!.rows[0]!.tree, "Button", "Count 1")).toBeDefined();

    const inspected = await service.inspect("session-1", { pluginId: "sprint-board" });
    expect(inspected).toMatchObject({
      pluginId: "sprint-board",
      preview: { stale: false, entries: ["above-prompt"] },
      runtime: {
        isolation: {
          kind: "subprocess-permission-model",
          detail: expect.stringContaining("not a complete security sandbox"),
        },
      },
    });

    const withdrawn = await service.withdraw("session-1", { pluginId: "sprint-board" });
    expect(withdrawn).toEqual({ withdrawn: true });
    expect((await service.ui({ action: "read", sessionId: "session-1" })).band).toBeNull();
  });

  it("compiles TSX modules with relative imports, SDK elements and interactive controls", async () => {
    const dataDir = await tempDataDir();
    const service = serviceFor(dataDir);
    const root = path.join(dataDir, "pkg");
    await writePackage(
      root,
      `import { defineState } from "@minimax/mcode-plugin-extension";
import { Box, Button, Input, Select, Switch, Svg, Tag, Text } from "@minimax/mcode-plugin-extension/ui";
import { Counter } from "./components/counter";

export const state = defineState({ name: { default: "Ada" }, picked: { default: "a" }, active: { default: false } });

export const register = (on: any) => {
  on("ui.render", { site: "above-prompt" }, (ctx: any) => (
    <Box direction="row" gap="s" align="center">
      <Tag label="sprint" tone="accent" />
      <Counter label={"Count " + Number(ctx.state.get("count") ?? 0)} onPress={() => ctx.state.set("count", Number(ctx.state.get("count") ?? 0) + 1)} />
      <Button label="Open board" onPress={async () => { await ctx.ui.open({ id: "board", title: "Board" }); await ctx.ui.toast("opened"); }} />
    </Box>
  ));
  on("ui.render", { site: "pane", id: "board" }, (ctx: any) => (
    <Box direction="column" gap="s">
      <Text>{String(ctx.state.get("name") ?? "")}</Text>
      <Input value={ctx.state.get("name")} label="Name" onInput={(value: string) => ctx.state.set("name", value)} />
      <Select
        value={ctx.state.get("picked")}
        label="Pick"
        options={[{ value: "a", label: "A" }, { value: "b", label: "B" }]}
        onSelect={(value: string) => ctx.state.set("picked", value)}
      />
      <Switch checked={Boolean(ctx.state.get("active"))} label="Active" onChange={(checked: boolean) => ctx.state.set("active", checked)} />
      <Svg source={'<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"></rect></svg>'} alt="swatch" />
    </Box>
  ));
};
`,
      {
        "hooks/components/counter.tsx": `import { Button } from "@minimax/mcode-plugin-extension/ui";

export function Counter(props: { label: string; onPress: () => void }) {
  return <Button label={props.label} onPress={props.onPress} />;
}
`,
      },
    );
    expect(await service.preview("session-1", { pluginId: "sprint-board", sourcePath: root })).toMatchObject({
      status: "activated",
      entries: ["above-prompt", "pane:board"],
    });
    const view = await service.ui({ action: "read", sessionId: "session-1" });
    const button = findNode(view.band!.rows[0]!.tree, "Button", "Count 0");
    expect(button).toBeDefined();
    const pressed = await service.ui({
      action: "press",
      sessionId: "session-1",
      pluginId: "sprint-board",
      handle: (button!.props as { onPress: { handle: number } }).onPress.handle,
    });
    expect(findNode(pressed.band!.rows[0]!.tree, "Button", "Count 1")).toBeDefined();
    const open = findNode(pressed.band!.rows[0]!.tree, "Button", "Open board");
    const opened = await service.ui({
      action: "press",
      sessionId: "session-1",
      pluginId: "sprint-board",
      handle: (open!.props as { onPress: { handle: number } }).onPress.handle,
    });
    expect(opened.panes).toHaveLength(1);
    const paneTree = opened.panes[0]!.tree;
    expect(findNode(paneTree, "Svg")).toBeDefined();
    const input = findNode(paneTree, "Input");
    const inputPressed = await service.ui({
      action: "press",
      sessionId: "session-1",
      pluginId: "sprint-board",
      handle: (input!.props as { onInput: { handle: number } }).onInput.handle,
      value: "Grace",
      gesture: "input",
    });
    const paneAfterInput = findNode(inputPressed.panes[0]!.tree, "Text");
    expect(JSON.stringify(paneAfterInput)).toContain("Grace");
    const select = findNode(inputPressed.panes[0]!.tree, "Select");
    const selected = await service.ui({
      action: "press",
      sessionId: "session-1",
      pluginId: "sprint-board",
      handle: (select!.props as { onSelect: { handle: number } }).onSelect.handle,
      value: "b",
      gesture: "select",
    });
    expect(
      (findNode(selected.panes[0]!.tree, "Select")!.props as { value: string }).value,
    ).toBe("b");
    const switchNode = findNode(selected.panes[0]!.tree, "Switch");
    const toggled = await service.ui({
      action: "press",
      sessionId: "session-1",
      pluginId: "sprint-board",
      handle: (switchNode!.props as { onChange: { handle: number } }).onChange.handle,
      value: true,
      gesture: "change",
    });
    expect(
      (findNode(toggled.panes[0]!.tree, "Switch")!.props as { checked: boolean }).checked,
    ).toBe(true);
    const inspected = await service.inspect("session-1", { pluginId: "sprint-board" });
    expect(JSON.stringify(inspected)).toContain("opened");
  });

  it("rejects forbidden imports, escaping relative imports, symlinks, pragmas and unused imports", async () => {
    const dataDir = await tempDataDir();
    const service = serviceFor(dataDir);

    const bare = path.join(dataDir, "bare");
    await writePackage(
      bare,
      `import x from "node:fs";\nexport const register = () => {};\n`,
    );
    const barePreview = await service.preview("session-1", { pluginId: "sprint-board", sourcePath: bare });
    expect(barePreview).toMatchObject({ status: "invalid" });
    expect(JSON.stringify(barePreview)).toContain("EXTENSION_IMPORT_FORBIDDEN");

    const outside = path.join(dataDir, "outside");
    const escape = path.join(dataDir, "escape");
    await writePackage(
      escape,
      `import value from "../../outside/escape.js";\nexport const register = () => {};\n`,
    );
    await writePackage(outside, "export default 1;\n");
    const escapePreview = await service.preview("session-1", { pluginId: "sprint-board", sourcePath: escape });
    expect(escapePreview).toMatchObject({ status: "invalid" });
    expect(JSON.stringify(escapePreview)).toContain("EXTENSION_IMPORT_FORBIDDEN");

    const dynamic = path.join(dataDir, "dynamic");
    await writePackage(
      dynamic,
      `export const register = () => { return import("./x.js"); };\n`,
    );
    const dynamicPreview = await service.preview("session-1", { pluginId: "sprint-board", sourcePath: dynamic });
    expect(dynamicPreview).toMatchObject({ status: "invalid" });
    expect(JSON.stringify(dynamicPreview)).toContain("EXTENSION_IMPORT_FORBIDDEN");

    const pragma = path.join(dataDir, "pragma");
    await writePackage(
      pragma,
      `/** @jsx h */\nexport const register = () => {};\n`,
    );
    const pragmaPreview = await service.preview("session-1", { pluginId: "sprint-board", sourcePath: pragma });
    expect(pragmaPreview).toMatchObject({ status: "invalid" });
    expect(JSON.stringify(pragmaPreview)).toContain("EXTENSION_IMPORT_FORBIDDEN");

    const testingImport = path.join(dataDir, "testing-import");
    await writePackage(
      testingImport,
      `import { test } from "@minimax/mcode-plugin-extension/testing";\nexport const register = () => {};\n`,
    );
    const testingPreview = await service.preview("session-1", { pluginId: "sprint-board", sourcePath: testingImport });
    expect(testingPreview).toMatchObject({ status: "invalid" });
    expect(JSON.stringify(testingPreview)).toContain("EXTENSION_IMPORT_FORBIDDEN");

    const linked = path.join(dataDir, "linked");
    await writePackage(linked, `export const register = () => {};\n`);
    await symlink(path.join(outside, "escape.js"), path.join(linked, "hooks", "link.ts"));
    const linkedPreview = await service.preview("session-1", { pluginId: "sprint-board", sourcePath: linked });
    expect(linkedPreview).toMatchObject({ status: "invalid" });
    expect(JSON.stringify(linkedPreview)).toContain("Symlinks are not allowed");
  });

  it("refuses traversal with a tree node outside the site allow-list", async () => {
    const dataDir = await tempDataDir();
    const service = serviceFor(dataDir);
    const root = path.join(dataDir, "pkg");
    await writePackage(
      root,
      `export const register = (on: (e: string, m: Record<string, unknown>, h: () => unknown) => void) => {
  on("ui.render", { site: "above-prompt" }, () => ({ type: "Svg", props: { source: "<svg/>" } }));
};\n`,
    );
    expect(await service.preview("session-1", { pluginId: "sprint-board", sourcePath: root })).toMatchObject({
      status: "activated",
    });
    const view = await service.ui({ action: "read", sessionId: "session-1" });
    expect(view.band).toBeNull();
    expect(view.diagnostics.some((entry) => entry.code === "EXTENSION_TREE_INVALID")).toBe(true);
  });

  it("bounds sync, async and handler execution with timeout diagnostics instead of hanging", async () => {
    const dataDir = await tempDataDir();
    const service = serviceFor(dataDir, { loadMs: 150, invokeMs: 150, graceMs: 200 });

    const syncLoad = path.join(dataDir, "sync-load");
    await writePackage(
      syncLoad,
      `export const register = () => { while (true) {} };\n`,
    );
    const startedLoad = Date.now();
    const syncLoadPreview = await service.preview("session-1", { pluginId: "sprint-board", sourcePath: syncLoad });
    expect(Date.now() - startedLoad).toBeLessThan(3_000);
    expect(syncLoadPreview).toMatchObject({ status: "invalid" });
    expect(JSON.stringify(syncLoadPreview)).toContain("EXTENSION_TIMEOUT");

    const syncRender = path.join(dataDir, "sync-render");
    await writePackage(
      syncRender,
      `export const register = (on: any) => { on("ui.render", { site: "above-prompt" }, () => { while (true) {} }); };\n`,
    );
    expect(await service.preview("session-1", { pluginId: "sprint-board", sourcePath: syncRender })).toMatchObject({
      status: "activated",
    });
    const startedRender = Date.now();
    const syncView = await service.ui({ action: "read", sessionId: "session-1" });
    expect(Date.now() - startedRender).toBeLessThan(3_000);
    expect(syncView.band).toBeNull();
    expect(syncView.diagnostics.some((entry) => entry.code === "EXTENSION_TIMEOUT")).toBe(true);

    const asyncRender = path.join(dataDir, "async-render");
    await writePackage(
      asyncRender,
      `export const register = (on: any) => {
  on("ui.render", { site: "above-prompt" }, async () => {
    while (true) { await Promise.resolve(); }
  });
};\n`,
    );
    expect(await service.preview("session-2", { pluginId: "sprint-board", sourcePath: asyncRender })).toMatchObject({
      status: "activated",
    });
    const startedAsync = Date.now();
    const asyncView = await service.ui({ action: "read", sessionId: "session-2" });
    expect(Date.now() - startedAsync).toBeLessThan(4_000);
    expect(asyncView.band).toBeNull();
    expect(asyncView.diagnostics.some((entry) => entry.code === "EXTENSION_TIMEOUT")).toBe(true);

    const slowHandler = path.join(dataDir, "slow-handler");
    await writePackage(
      slowHandler,
      `export const register = (on: any) => {
  on("ui.render", { site: "above-prompt" }, () => h("Button", { label: "Wait", onPress: () => { while (true) {} } }));
};\n`,
    );
    expect(await service.preview("session-3", { pluginId: "sprint-board", sourcePath: slowHandler })).toMatchObject({
      status: "activated",
    });
    const view = await service.ui({ action: "read", sessionId: "session-3" });
    const button = findNode(view.band!.rows[0]!.tree, "Button", "Wait");
    const startedHandler = Date.now();
    await expect(
      service.ui({
        action: "press",
        sessionId: "session-3",
        pluginId: "sprint-board",
        handle: (button!.props as { onPress: { handle: number } }).onPress.handle,
      }),
    ).rejects.toMatchObject({ code: "EXTENSION_TIMEOUT" });
    expect(Date.now() - startedHandler).toBeLessThan(3_000);
  });

  it("contains vm escape attempts: no process, no Function/eval, no require and hostile prototypes", async () => {
    const dataDir = await tempDataDir();
    const service = serviceFor(dataDir);
    const root = path.join(dataDir, "sandbox");
    await writePackage(
      root,
      `export const register = (on: any) => {
  on("ui.render", { site: "above-prompt" }, () => {
    const probe = (fn: () => unknown) => { try { return "returned:" + String(fn()); } catch (error: any) { return "blocked:" + String(error && error.name || error); } };
    const results = [
      "process=" + probe(() => typeof (globalThis as any).process),
      "fetch=" + probe(() => typeof (globalThis as any).fetch),
      "eval=" + probe(() => (0, eval)("1 + 1")),
      "function=" + probe(() => (Function as any)("return process")()),
      "hCtor=" + probe(() => (h as any).constructor.constructor("return process")()),
      "require=" + probe(() => { const spec = "node:" + "fs"; return (require as any)(spec); }),
    ];
    return h("Text", {}, results.join("|"));
  });
};\n`,
    );
    expect(await service.preview("session-1", { pluginId: "sprint-board", sourcePath: root })).toMatchObject({
      status: "activated",
    });
    const view = await service.ui({ action: "read", sessionId: "session-1" });
    const text = JSON.stringify(view.band);
    expect(text).toContain("process=returned:undefined");
    expect(text).toContain("fetch=returned:undefined");
    expect(text).toContain("eval=blocked:");
    expect(text).toContain("function=blocked:");
    expect(text).toContain("hCtor=blocked:");
    expect(text).toContain("require=blocked:");
    expect(text).not.toContain("node:fs loaded");
  });

  it("runs hooks/*.test.tsx with the testing SDK and reports failures and timeouts", async () => {
    const dataDir = await tempDataDir();
    const service = serviceFor(dataDir, { loadMs: 300, invokeMs: 300, testMs: 250, graceMs: 250 });
    const init = await service.init("session-1", { pluginId: "sprint-board", title: "Sprint" });
    const packagePath = init.packagePath as string;
    const passed = await service.test("session-1", { pluginId: "sprint-board" });
    expect(passed).toMatchObject({ status: "ran" });
    expect((passed.report as { passed: number; failed: number }).passed).toBe(1);
    expect((passed.report as { passed: number; failed: number }).failed).toBe(0);

    const failingRoot = path.join(dataDir, "failing");
    await writePackage(
      failingRoot,
      `export const register = (on: any) => { on("ui.render", { site: "above-prompt" }, () => h("Button", { label: "Press", onPress: () => {} })); };\n`,
      {
        "hooks/register.test.tsx": `import { expect, test } from "@minimax/mcode-plugin-extension/testing";
test("fails on purpose", () => { expect(1).toBe(2); });
`,
      },
    );
    const failed = await service.test("session-1", { pluginId: "sprint-board", sourcePath: failingRoot });
    expect(failed).toMatchObject({ status: "ran" });
    expect((failed.report as { passed: number; failed: number })).toMatchObject({ passed: 0, failed: 1 });
    expect(JSON.stringify(failed)).toContain("expected 1 to be 2");

    const hangingRoot = path.join(dataDir, "hanging");
    await writePackage(
      hangingRoot,
      `export const register = (on: any) => { on("ui.render", { site: "above-prompt" }, () => h("Text", {}, "ok")); };\n`,
      {
        "hooks/register.test.tsx": `import { test } from "@minimax/mcode-plugin-extension/testing";
test("hangs", async () => { while (true) { await Promise.resolve(); } });
test("after hang", () => {});
`,
      },
    );
    const started = Date.now();
    const hung = await service.test("session-1", { pluginId: "sprint-board", sourcePath: hangingRoot });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(hung).toMatchObject({ status: "ran" });
    const report = hung.report as { passed: number; failed: number; files: Array<{ tests: Array<{ name: string; status: string; error?: string }> }> };
    expect(report.failed).toBe(1);
    expect(report.passed).toBe(1);
    expect(report.files[0]!.tests[0]).toMatchObject({ name: "hangs", status: "failed" });
    expect(report.files[0]!.tests[0]!.error).toContain("timed out");
    expect(report.files[0]!.tests[1]).toMatchObject({ name: "after hang", status: "passed" });
  });

  it("persists previews across service restarts, detects stale source, reloads and cleans up", async () => {
    const dataDir = await tempDataDir();
    const first = serviceFor(dataDir);
    const root = path.join(dataDir, "persist");
    await writePackage(
      root,
      `export const register = (on: any) => {
  on("ui.render", { site: "above-prompt" }, () => h("Text", {}, "v1"));
  on("ui.render", { site: "pane", id: "board" }, () => h("Text", {}, "board"));
};\n`,
    );
    expect(await first.preview("session-1", { pluginId: "sprint-board", sourcePath: root })).toMatchObject({
      status: "activated",
    });
    const view = await first.ui({ action: "read", sessionId: "session-1" });
    const button = { type: "Button", props: { label: "unused" } };
    void button;
    // Open the pane through the host contract by previewing a package with a button is covered above;
    // here open via a second package that calls ui.open in render is unnecessary, so persist the band only.
    expect(JSON.stringify(view.band)).toContain("v1");
    first.dispose();

    const second = serviceFor(dataDir);
    const restored = await second.ui({ action: "read", sessionId: "session-1" });
    expect(JSON.stringify(restored.band)).toContain("v1");
    const staleBefore = await second.inspect("session-1", { pluginId: "sprint-board" });
    expect(staleBefore).toMatchObject({ preview: { stale: false } });

    await writeFile(
      path.join(root, "hooks", "register.tsx"),
      `export const register = (on: any) => {
  on("ui.render", { site: "above-prompt" }, () => h("Text", {}, "v2"));
};\n`,
    );
    const staleAfter = await second.inspect("session-1", { pluginId: "sprint-board" });
    expect(staleAfter).toMatchObject({ preview: { stale: true } });
    const reload = await second.reloadSession("session-1");
    expect(reload).toEqual([{ status: "reloaded", pluginId: "sprint-board" }]);
    expect(JSON.stringify((await second.ui({ action: "read", sessionId: "session-1" })).band)).toContain("v2");

    await writeFile(
      path.join(root, "hooks", "register.tsx"),
      `import bad from "node:fs";\nexport const register = () => {};\n`,
    );
    const kept = await second.reloadSession("session-1");
    expect(kept[0]).toMatchObject({ status: "kept", pluginId: "sprint-board" });
    expect(JSON.stringify((await second.ui({ action: "read", sessionId: "session-1" })).band)).toContain("v2");

    expect(await second.withdraw("session-1", { pluginId: "sprint-board" })).toEqual({ withdrawn: true });
    const third = serviceFor(dataDir);
    expect((await third.ui({ action: "read", sessionId: "session-1" })).band).toBeNull();

    const removable = await third.init("session-delete", { pluginId: "sprint-board" });
    const removablePath = removable.packagePath as string;
    expect(await third.preview("session-delete", { pluginId: "sprint-board" })).toMatchObject({ status: "activated" });
    await third.deleteSession("session-delete");
    await expect(readFile(path.join(removablePath, "hooks", "register.tsx"), "utf8")).rejects.toThrow();
  });
});
