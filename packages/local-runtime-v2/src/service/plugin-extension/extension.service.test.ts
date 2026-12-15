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

function serviceFor(
  dataDir: string,
  timeouts?: Parameters<typeof createExtensionService>[0]["timeouts"],
  handlers?: Parameters<typeof createExtensionService>[0]["handlers"],
): ExtensionService {
  const service = createExtensionService({
    dataDir,
    ...(timeouts ? { timeouts } : {}),
    ...(handlers ? { handlers } : {}),
  });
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

  it("observes session/turn lifecycle events, reloads on turn end and reclaims on session deletion", async () => {
    const dataDir = await tempDataDir();
    const service = serviceFor(dataDir);
    const root = path.join(dataDir, "lifecycle");
    await writePackage(
      root,
      `import { defineState } from "@minimax/mcode-plugin-extension";
export const state = defineState({ started: { default: "no" }, lastTurn: { default: "none" } });
export const register = (on: any) => {
  on("session.start", (ctx: any) => { ctx.state.set("started", "yes"); });
  on("turn.start", (ctx: any, e: any) => { ctx.state.set("lastTurn", "start:" + e.turnId); });
  on("turn.complete", (ctx: any, e: any) => { ctx.state.set("lastTurn", "complete:" + e.status); });
  on("ui.render", { site: "above-prompt" }, (ctx: any) =>
    h("Text", {}, ctx.state.get("started") + "/" + ctx.state.get("lastTurn") + "/v1"));
};\n`,
    );
    expect(await service.preview("session-1", { pluginId: "sprint-board", sourcePath: root })).toMatchObject({
      status: "activated",
    });
    expect(JSON.stringify((await service.ui({ action: "read", sessionId: "session-1" })).band)).toContain(
      "yes/none/v1",
    );

    let subscribed: ((event: unknown) => void) | undefined;
    let unsubscribed = false;
    const stop = service.observeRuntimeEvents((listener) => {
      subscribed = listener;
      return () => {
        unsubscribed = true;
      };
    });
    expect(subscribed).toBeDefined();
    subscribed!({ type: "session.start", payload: { sessionId: "session-1", turnId: "turn-1" } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(JSON.stringify((await service.ui({ action: "read", sessionId: "session-1" })).band)).toContain(
      "start:turn-1",
    );

    await service.handleRuntimeEvent({
      type: "session.error",
      payload: { sessionId: "session-1", turnId: "turn-1" },
    });
    expect(JSON.stringify((await service.ui({ action: "read", sessionId: "session-1" })).band)).toContain(
      "yes/complete:error/v1",
    );
    await writeFile(
      path.join(root, "hooks", "register.tsx"),
      `import { defineState } from "@minimax/mcode-plugin-extension";
export const state = defineState({ started: { default: "no" }, lastTurn: { default: "none" } });
export const register = (on: any) => {
  on("turn.complete", (ctx: any, e: any) => { ctx.state.set("lastTurn", "complete:" + e.status); });
  on("ui.render", { site: "above-prompt" }, (ctx: any) =>
    h("Text", {}, "reloaded:" + ctx.state.get("lastTurn")));
};\n`,
    );
    await service.handleRuntimeEvent({
      type: "session.abort",
      payload: { sessionId: "session-1", turnId: "turn-1" },
    });
    expect(JSON.stringify((await service.ui({ action: "read", sessionId: "session-1" })).band)).toContain(
      "reloaded:none",
    );

    await service.handleRuntimeEvent({
      type: "session.deleted",
      payload: { sessionId: "session-1" },
    });
    await expect(
      readFile(path.join(dataDir, "plugin-extension-previews", "session-1.json"), "utf8"),
    ).rejects.toThrow();
    expect((await service.ui({ action: "read", sessionId: "session-1" })).band).toBeNull();
    // A late terminal event after deletion must not resurrect the preview.
    await service.handleRuntimeEvent({
      type: "session.finish",
      payload: { sessionId: "session-1", turnId: "turn-2" },
    });
    expect((await service.ui({ action: "read", sessionId: "session-1" })).band).toBeNull();

    stop();
    expect(unsubscribed).toBe(true);
  });

  it("supports slash commands, persistent store, above-prompt-list chaining and SDK host calls", async () => {
    const dataDir = await tempDataDir();
    const handlers = {
      sessionUsage: () => ({ startedAt: 10, context: { window: 100, tokens: 25, percent: 25 }, rateLimits: [] }),
      promptFill: (input: { readonly text: string; readonly mode: string }) => ({
        written: true,
        echoed: input.text,
        mode: input.mode,
      }),
      modelComplete: () => ({ isAnswered: true, text: "model answer" }),
      mcpCall: (input: { readonly server: string; readonly tool: string }) => ({
        content: [{ type: "text", text: `${input.server}:${input.tool}` }],
      }),
      agentSpawn: () => ({ agentId: "agent-1", model: "test-model" }),
      agentList: () => [{ id: "agent-1", description: "d", type: "worker", status: "running" }],
    };
    const service = serviceFor(dataDir, undefined, handlers);
    const root = path.join(dataDir, "sdk");
    await writePackage(
      root,
      `import { defineState } from "@minimax/mcode-plugin-extension";
export const state = defineState({ sdk: { default: "" } });
export const register = (on: any) => {
  on("session.start", async (ctx: any) => {
    const prior = Number((await ctx.store.get("count")) ?? 0);
    await ctx.store.set("count", prior + 1);
    const registered = await ctx.command.register({
      name: "tick",
      description: "Increment the counter",
      argumentHint: "[label]",
    });
    ctx.state.set("sdk", "registered:" + registered.command);
  });
  on("command.run", { command: "tick" }, async (ctx: any, e: any) => {
    const next = Number((await ctx.store.get("count")) ?? 0) + 1;
    await ctx.store.set("count", next);
    return { text: "tick " + next + " " + e.args };
  });
  on("ui.render", { site: "above-prompt" }, (ctx: any) =>
    h("Text", {}, ctx.state.get("sdk") + "/" + ctx.state.get("calls")));
};\n`,
    );
    expect(await service.preview("session-1", { pluginId: "sprint-board", sourcePath: root })).toMatchObject({
      status: "activated",
    });
    const view = await service.ui({ action: "read", sessionId: "session-1" });
    expect(view.commands).toEqual([
      {
        pluginId: "sprint-board",
        name: "tick",
        description: "Increment the counter",
        argumentHint: "[label]",
      },
    ]);
    expect(JSON.stringify(view.band)).toContain("registered:tick");
    const answered = await service.ui({
      action: "command",
      sessionId: "session-1",
      name: "tick",
      args: "now",
    });
    expect(answered.commandText).toBe("tick 2 now");
    await expect(
      service.ui({ action: "command", sessionId: "session-1", name: "missing" }),
    ).rejects.toMatchObject({ code: "COMMAND_UNKNOWN" });
    const stored = JSON.parse(
      await readFile(path.join(dataDir, "plugin-extension-stores", "session-1", "sprint-board.json"), "utf8"),
    ) as Record<string, number>;
    expect(stored.count).toBe(2);

    // A second package registers an above-prompt-list layer that reorders rows.
    const listRoot = path.join(dataDir, "list-layer");
    await writePackage(
      listRoot,
      `export const register = (on: any) => {
  on("ui.render", { site: "above-prompt" }, () => h("Text", {}, "List Layer"));
  on("ui.render", { site: "above-prompt-list" }, (ctx: any, e: any, next: any) =>
    next({ props: { rows: [...e.props.rows].reverse() } }));
};\n`,
    );
    await mkdir(path.join(listRoot, ".minimax-plugin"), { recursive: true });
    await writeFile(
      path.join(listRoot, ".minimax-plugin", "plugin.json"),
      JSON.stringify({ name: "list-layer", title: "List Layer", hooks: ["hooks/hooks.json"] }),
    );
    expect(await service.preview("session-1", { pluginId: "list-layer", sourcePath: listRoot })).toMatchObject({
      status: "activated",
    });
    const chained = await service.ui({ action: "read", sessionId: "session-1" });
    expect(chained.band?.rows.map((row) => row.pluginId)).toEqual(["list-layer", "sprint-board"]);
    expect(JSON.stringify(chained.band?.rows[1]!.tree)).toContain("registered:tick");

    // SDK host calls fan out through the validated host bridge.
    const callRoot = path.join(dataDir, "host-calls");
    await writePackage(
      callRoot,
      `import { defineState } from "@minimax/mcode-plugin-extension";
export const state = defineState({ calls: { default: "" } });
export const register = (on: any) => {
  on("ui.render", { site: "above-prompt" }, (ctx: any) =>
    h("Box", { direction: "row" }, [
      h("Text", {}, ctx.state.get("calls") || "idle"),
      h("Button", {
        label: "Call host",
        onPress: async () => {
          const usage = await ctx.session.usage();
          const fill = await ctx.prompt.fill({ text: "draft" });
          const model = await ctx.model.complete({ model: "m", prompt: "p" });
          const mcp = await ctx.mcp.call("notes", "sync", { a: 1 });
          const spawned = await ctx.agent.spawn({ prompt: "work" });
          const agents = await ctx.agent.list();
          ctx.state.set("calls", [
            usage.context.percent,
            fill.written,
            model.text,
            mcp.content[0].text,
            spawned.agentId,
            agents.length,
          ].join(","));
        },
      }),
    ]));
};\n`,
    );
    await mkdir(path.join(callRoot, ".minimax-plugin"), { recursive: true });
    await writeFile(
      path.join(callRoot, ".minimax-plugin", "plugin.json"),
      JSON.stringify({ name: "host-calls", title: "Host Calls", hooks: ["hooks/hooks.json"] }),
    );
    expect(await service.preview("session-1", { pluginId: "host-calls", sourcePath: callRoot })).toMatchObject({
      status: "activated",
    });
    const before = await service.ui({ action: "read", sessionId: "session-1" });
    const callRow = before.band?.rows.find((row) => row.pluginId === "host-calls");
    const callButton = findNode(callRow?.tree, "Button", "Call host");
    expect(callButton).toBeDefined();
    const callHandle = (callButton!.props as { onPress: { handle: number } }).onPress;
    const after = await service.ui({
      action: "press",
      sessionId: "session-1",
      pluginId: "host-calls",
      handle: callHandle.handle,
      renderSeq: callRow!.renderSeq,
    });
    const updatedRow = after.band?.rows.find((row) => row.pluginId === "host-calls");
    expect(JSON.stringify(updatedRow?.tree)).toContain("25,true,model answer,notes:sync,agent-1,1");
  });

  it("keeps renderSeq stable for unchanged drawings and rejects stale gestures", async () => {
    const dataDir = await tempDataDir();
    const service = serviceFor(dataDir);
    const root = path.join(dataDir, "gestures");
    await writePackage(
      root,
      `import { defineState } from "@minimax/mcode-plugin-extension";
export const state = defineState({ count: { default: 0 } });
export const register = (on: any) => {
  on("ui.render", { site: "above-prompt" }, (ctx: any) => {
    const count = Number(ctx.state.get("count") ?? 0);
    return h("Box", {}, [
      h("Text", {}, "Count " + count),
      h("Button", { label: "Inc", onPress: () => ctx.state.set("count", count + 1) }),
    ]);
  });
};\n`,
    );
    expect(await service.preview("session-1", { pluginId: "sprint-board", sourcePath: root })).toMatchObject({
      status: "activated",
    });
    const first = await service.ui({ action: "read", sessionId: "session-1" });
    const firstRow = first.band!.rows[0]!;
    expect(typeof firstRow.renderSeq).toBe("number");
    const second = await service.ui({ action: "read", sessionId: "session-1" });
    expect(second.band!.rows[0]!.renderSeq).toBe(firstRow.renderSeq);
    const button = findNode(firstRow.tree, "Button", "Inc");
    const handle = (button!.props as { onPress: { handle: number } }).onPress;
    const pressed = await service.ui({
      action: "press",
      sessionId: "session-1",
      pluginId: "sprint-board",
      handle: handle.handle,
      renderSeq: firstRow.renderSeq,
    });
    const changedRow = pressed.band!.rows[0]!;
    expect(changedRow.renderSeq).not.toBe(firstRow.renderSeq);
    expect(JSON.stringify(changedRow.tree)).toContain("Count 1");
    await expect(
      service.ui({
        action: "press",
        sessionId: "session-1",
        pluginId: "sprint-board",
        handle: handle.handle,
        renderSeq: firstRow.renderSeq,
      }),
    ).rejects.toMatchObject({ code: "EXTENSION_HANDLE_UNKNOWN" });
  });

  it("refuses SVG drawings that reference external resources", async () => {
    const dataDir = await tempDataDir();
    const service = serviceFor(dataDir);
    const root = path.join(dataDir, "svg");
    await writePackage(
      root,
      `export const register = (on: any) => {
  on("ui.render", { site: "above-prompt" }, () =>
    h("Svg", { source: '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://example.com/x.png" /></svg>', alt: "x" }));
};\n`,
    );
    expect(await service.preview("session-1", { pluginId: "sprint-board", sourcePath: root })).toMatchObject({
      status: "activated",
    });
    const view = await service.ui({ action: "read", sessionId: "session-1" });
    expect(view.band?.rows ?? []).toHaveLength(0);
    expect(JSON.stringify(view.diagnostics)).toContain("resource outside the drawing");
  });

  it("activates installed extension packages, lets a preview override them, and reconciles revision changes", async () => {
    const dataDir = await tempDataDir();
    const service = serviceFor(dataDir);
    const root = path.join(dataDir, "installed-ext");
    await writePackage(
      root,
      `export const register = (on: any) => {
  on("ui.render", { site: "above-prompt" }, () => h("Text", {}, "installed v1"));
};\n`,
    );
    await writeFile(
      path.join(root, ".minimax-plugin", "plugin.json"),
      JSON.stringify({ name: "installed-ext", title: "Installed Ext", hooks: ["hooks/hooks.json"] }),
    );
    let listed = [{ pluginId: "installed-ext", rootPath: root, contentDigest: "digest-1" }];
    let notify: (() => void) | undefined;
    const stopInstalled = service.observeInstalledPackages({
      list: () => listed,
      subscribe: (listener) => {
        notify = listener;
        return () => {
          notify = undefined;
        };
      },
    });
    const first = await service.ui({ action: "read", sessionId: "session-installed" });
    expect(JSON.stringify(first.band)).toContain("installed v1");
    expect((await service.withdraw("session-installed", { pluginId: "installed-ext" })).status).toBe("refused");

    // A preview of the same plugin takes over the session until withdrawn.
    const previewRoot = path.join(dataDir, "preview-ext");
    await writePackage(
      previewRoot,
      `export const register = (on: any) => {
  on("ui.render", { site: "above-prompt" }, () => h("Text", {}, "preview version"));
};\n`,
    );
    await writeFile(
      path.join(previewRoot, ".minimax-plugin", "plugin.json"),
      JSON.stringify({ name: "installed-ext", title: "Installed Ext", hooks: ["hooks/hooks.json"] }),
    );
    expect(
      await service.preview("session-installed", {
        pluginId: "installed-ext",
        sourcePath: previewRoot,
      }),
    ).toMatchObject({ status: "activated" });
    expect(
      JSON.stringify((await service.ui({ action: "read", sessionId: "session-installed" })).band),
    ).toContain("preview version");
    expect(await service.withdraw("session-installed", { pluginId: "installed-ext" })).toEqual({
      withdrawn: true,
    });
    expect(
      JSON.stringify((await service.ui({ action: "read", sessionId: "session-installed" })).band),
    ).toContain("installed v1");

    // A new installed revision is activated when the snapshot publishes it.
    await writeFile(
      path.join(root, "hooks", "register.tsx"),
      `export const register = (on: any) => {
  on("ui.render", { site: "above-prompt" }, () => h("Text", {}, "installed v2"));
};\n`,
    );
    listed = [{ pluginId: "installed-ext", rootPath: root, contentDigest: "digest-2" }];
    notify?.();
    let changed: string | undefined;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      changed = JSON.stringify(
        (await service.ui({ action: "read", sessionId: "session-installed" })).band,
      );
      if (changed.includes("installed v2")) break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(changed).toContain("installed v2");

    // Disabling/uninstalling removes the installed activation; deleted sessions stay deleted.
    listed = [];
    notify?.();
    let cleared: string | undefined;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      cleared = JSON.stringify(
        (await service.ui({ action: "read", sessionId: "session-installed" })).band,
      );
      if (cleared === "null" || cleared === undefined) break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(cleared).toBe("null");
    await service.deleteSession("session-installed");
    listed = [{ pluginId: "installed-ext", rootPath: root, contentDigest: "digest-2" }];
    notify?.();
    expect((await service.ui({ action: "read", sessionId: "session-installed" })).band).toBeNull();
    stopInstalled();
  });

  it("delivers settled turn tool signals and session.measure changes once per change", async () => {
    const dataDir = await tempDataDir();
    let contextTokens = 25;
    const service = serviceFor(dataDir, undefined, {
      turnSignals: () => ({
        usage: {
          startedAt: 10,
          context: { window: 100, tokens: contextTokens, percent: contextTokens },
          rateLimits: [],
        },
        toolCalls: [
          {
            toolCallId: "c1",
            toolName: "read",
            status: "ok",
            input: { path: "a.ts" },
            output: { text: "ok" },
          },
        ],
      }),
    });
    const root = path.join(dataDir, "signals");
    await writePackage(
      root,
      `import { defineState } from "@minimax/mcode-plugin-extension";
export const state = defineState({ seen: { default: "" } });
export const register = (on: any) => {
  on("tool.call", { tool: "read" }, (ctx: any, e: any) => {
    const count = Number(ctx.state.get("toolCalls") ?? 0) + 1;
    ctx.state.set("toolCalls", count);
    ctx.state.set("seen", "call:" + e.toolName + ":" + e.input.path);
  });
  on("tool.result", { server: "nope" }, () => {});
  on("tool.result", (ctx: any, e: any) => {
    ctx.state.set("result", e.status + ":" + e.output.text);
  });
  on("session.measure", (ctx: any, e: any) => {
    const measures = Number(ctx.state.get("measures") ?? 0) + 1;
    ctx.state.set("measures", measures);
    ctx.state.set("measure", String(e.context.percent));
  });
  on("ui.render", { site: "above-prompt" }, (ctx: any) =>
    h("Text", {}, [
      ctx.state.get("seen") ?? "",
      "|", ctx.state.get("result") ?? "",
      "|", ctx.state.get("measures") ?? 0,
      "|", ctx.state.get("measure") ?? "",
    ].join("")));
};\n`,
    );
    expect(await service.preview("session-1", { pluginId: "sprint-board", sourcePath: root })).toMatchObject({
      status: "activated",
    });
    await service.handleRuntimeEvent({
      type: "session.finish",
      payload: { sessionId: "session-1", turnId: "turn-1" },
    });
    const first = JSON.stringify((await service.ui({ action: "read", sessionId: "session-1" })).band);
    expect(first).toContain("call:read:a.ts");
    expect(first).toContain("ok:ok");
    expect(first).toContain("|1|25");
    // The same tool call and measurement are not delivered twice.
    await service.handleRuntimeEvent({
      type: "session.finish",
      payload: { sessionId: "session-1", turnId: "turn-2" },
    });
    const second = JSON.stringify((await service.ui({ action: "read", sessionId: "session-1" })).band);
    expect(second).toContain("|1|25");

    // A changed context measurement arrives once.
    contextTokens = 50;
    await service.handleRuntimeEvent({
      type: "session.finish",
      payload: { sessionId: "session-1", turnId: "turn-3" },
    });
    const third = JSON.stringify((await service.ui({ action: "read", sessionId: "session-1" })).band);
    expect(third).toContain("|2|50");
  });

  it("delivers live tool events before turn settlement and keeps the committed fallback idempotent", async () => {
    const dataDir = await tempDataDir();
    const service = serviceFor(dataDir, undefined, {
      turnSignals: () => ({
        usage: {
          startedAt: 10,
          context: { window: 100, tokens: 25, percent: 25 },
          rateLimits: [],
        },
        toolCalls: [
          {
            toolCallId: "c1",
            toolName: "mcp__notes__sync",
            server: "notes",
            status: "denied",
            input: { a: 1 },
            output: { error: "Permission denied" },
            startedAt: 10,
            durationMs: 25,
          },
        ],
      }),
    });
    const root = path.join(dataDir, "live-signals");
    await writePackage(
      root,
      `import { defineState } from "@minimax/mcode-plugin-extension";
export const state = defineState({ seen: { default: "" } });
export const register = (on: any) => {
  on("tool.call", (ctx: any, e: any) => {
    const n = Number(ctx.state.get("calls") ?? 0) + 1;
    ctx.state.set("calls", n);
    ctx.state.set("call", [n, e.toolName, e.server, e.input.a, e.startedAt].join(":"));
  });
  on("tool.result", (ctx: any, e: any) => {
    const n = Number(ctx.state.get("results") ?? 0) + 1;
    ctx.state.set("results", n);
    ctx.state.set("result", [n, e.status, e.durationMs, e.output.error].join(":"));
  });
  on("session.measure", (ctx: any, e: any) => {
    const n = Number(ctx.state.get("measures") ?? 0) + 1;
    ctx.state.set("measures", n);
    ctx.state.set("measure", n + ":" + e.context.percent);
  });
  on("ui.render", { site: "above-prompt" }, (ctx: any) =>
    h("Text", {}, [
      ctx.state.get("call") ?? "",
      "|", ctx.state.get("result") ?? "",
      "|", ctx.state.get("measure") ?? "",
    ].join("")));
};\n`,
    );
    expect(await service.preview("session-1", { pluginId: "sprint-board", sourcePath: root })).toMatchObject({
      status: "activated",
    });
    // Mid-turn, before any session.finish event.
    await service.deliverToolCall({
      sessionId: "session-1",
      turnId: "turn-live",
      toolCallId: "c1",
      toolName: "mcp__notes__sync",
      server: "notes",
      startedAt: 10,
      input: { a: 1 },
    });
    let band = JSON.stringify((await service.ui({ action: "read", sessionId: "session-1" })).band);
    expect(band).toContain("1:mcp__notes__sync:notes:1:10");
    await service.deliverToolResult({
      sessionId: "session-1",
      turnId: "turn-live",
      toolCallId: "c1",
      toolName: "mcp__notes__sync",
      server: "notes",
      status: "denied",
      durationMs: 25,
      output: { error: "Permission denied" },
    });
    band = JSON.stringify((await service.ui({ action: "read", sessionId: "session-1" })).band);
    expect(band).toContain("1:denied:25:Permission denied");
    // A second live delivery and the settlement fallback do not duplicate it.
    await service.deliverToolResult({
      sessionId: "session-1",
      turnId: "turn-live",
      toolCallId: "c1",
      toolName: "mcp__notes__sync",
      server: "notes",
      status: "denied",
      durationMs: 25,
      output: { error: "Permission denied" },
    });
    await service.handleRuntimeEvent({
      type: "session.finish",
      payload: { sessionId: "session-1", turnId: "turn-live" },
    });
    const after = await service.ui({ action: "read", sessionId: "session-1" });
    const text = JSON.stringify(after.band);
    expect(text).toContain("1:mcp__notes__sync:notes:1:10");
    expect(text).toContain("1:denied:25:Permission denied");
    expect(text).toContain("1:25");
  });

  it("routes a child agent completion to its spawner with answer and skips main-turn measurement", async () => {
    const dataDir = await tempDataDir();
    let measureReads = 0;
    const service = createExtensionService({
      dataDir,
      handlers: {
        sessionUsage: () => {
          measureReads += 1;
          return { startedAt: 1, context: { window: 100, tokens: 50, percent: 50 }, rateLimits: [] };
        },
      },
      resolveTurn: async (input) =>
        input.sessionId === "child"
          ? {
              sessionId: "parent",
              agentId: "child",
              spawner: {
                pluginId: "alpha",
                fields: { answer: "finished answer", reason: "answer" },
              },
            }
          : undefined,
    });
    services.push(service);
    for (const pluginId of ["alpha", "beta"]) {
      const root = path.join(dataDir, pluginId);
      await writePackage(
        root,
        `import { defineState } from "@minimax/mcode-plugin-extension";
export const state = defineState({ seen: { default: "" } });
export const register = (on: any) => {
  on("turn.complete", (ctx: any, e: any) => {
    ctx.state.set("seen", [e.agentId ?? "", e.status, e.answer ?? "", e.reason ?? ""].join("|"));
  });
  on("session.measure", (ctx: any, e: any) => {
    ctx.state.set("measure", String(e.context.percent));
  });
  on("ui.render", { site: "above-prompt" }, (ctx: any) =>
    h("Text", {}, (ctx.state.get("seen") ?? "") + "#" + (ctx.state.get("measure") ?? "")));
};\n`,
      );
      await writeFile(
        path.join(root, ".minimax-plugin", "plugin.json"),
        JSON.stringify({ name: pluginId, title: pluginId, hooks: ["hooks/hooks.json"] }),
      );
      expect(await service.preview("parent", { pluginId, sourcePath: root })).toMatchObject({
        status: "activated",
      });
    }
    await service.handleRuntimeEvent({
      type: "session.finish",
      payload: { sessionId: "child", turnId: "child-turn" },
    });
    const view = await service.ui({ action: "read", sessionId: "parent" });
    const rows = view.band?.rows ?? [];
    const alpha = rows.find((row) => row.pluginId === "alpha");
    const beta = rows.find((row) => row.pluginId === "beta");
    expect(JSON.stringify(alpha?.tree)).toContain("child|completed|finished answer|answer");
    expect(JSON.stringify(beta?.tree)).toContain("child|completed||#");
    expect(JSON.stringify(beta?.tree)).not.toContain("finished answer");
    expect(measureReads).toBe(0);
  });

  it("enforces manifest calls declarations", async () => {
    const dataDir = await tempDataDir();
    const service = serviceFor(dataDir, undefined, {
      promptFill: () => ({ written: true }),
      mcpCall: () => ({ content: [{ type: "text", text: "unexpected" }] }),
    });
    const root = path.join(dataDir, "declared-calls");
    await writePackage(
      root,
      `import { defineState } from "@minimax/mcode-plugin-extension";
export const state = defineState({ out: { default: "" } });
export const register = (on: any) => {
  on("ui.render", { site: "above-prompt" }, (ctx: any) =>
    h("Box", {}, [
      h("Text", {}, ctx.state.get("out") || "idle"),
      h("Button", {
        label: "Run",
        onPress: async () => {
          const fill = await ctx.prompt.fill({ text: "hi" });
          let mcp = "allowed";
          try {
            await ctx.mcp.call("notes", "sync", {});
          } catch (error) {
            mcp = error.code;
          }
          ctx.state.set("out", "fill:" + fill.written + "|mcp:" + mcp);
        },
      }),
    ]));
};\n`,
    );
    await writeFile(
      path.join(root, ".minimax-plugin", "plugin.json"),
      JSON.stringify({
        name: "sprint-board",
        title: "Sprint Board",
        hooks: ["hooks/hooks.json"],
        calls: ["prompt.fill"],
      }),
    );
    expect(await service.preview("session-1", { pluginId: "sprint-board", sourcePath: root })).toMatchObject({
      status: "activated",
    });
    const before = await service.ui({ action: "read", sessionId: "session-1" });
    const row = before.band!.rows[0]!;
    const button = findNode(row.tree, "Button", "Run");
    const handle = (button!.props as { onPress: { handle: number } }).onPress;
    const after = await service.ui({
      action: "press",
      sessionId: "session-1",
      pluginId: "sprint-board",
      handle: handle.handle,
      renderSeq: row.renderSeq,
    });
    expect(JSON.stringify(after.band)).toContain("fill:true|mcp:CALL_NOT_DECLARED");

    // An empty calls list declares that no host call is allowed.
    const emptyRoot = path.join(dataDir, "empty-calls");
    await writePackage(
      emptyRoot,
      `import { defineState } from "@minimax/mcode-plugin-extension";
export const state = defineState({ out: { default: "" } });
export const register = (on: any) => {
  on("ui.render", { site: "above-prompt" }, (ctx: any) =>
    h("Box", {}, [
      h("Text", {}, ctx.state.get("out") || "idle"),
      h("Button", {
        label: "Run",
        onPress: async () => {
          try {
            const fill = await ctx.prompt.fill({ text: "hi" });
            ctx.state.set("out", "fill:" + fill.written);
          } catch (error) {
            ctx.state.set("out", "fill:" + error.code);
          }
        },
      }),
    ]));
};\n`,
    );
    await writeFile(
      path.join(emptyRoot, ".minimax-plugin", "plugin.json"),
      JSON.stringify({
        name: "empty-calls",
        title: "Empty Calls",
        hooks: ["hooks/hooks.json"],
        calls: [],
      }),
    );
    expect(
      await service.preview("session-2", { pluginId: "empty-calls", sourcePath: emptyRoot }),
    ).toMatchObject({ status: "activated" });
    const emptyBefore = await service.ui({ action: "read", sessionId: "session-2" });
    const emptyRow = emptyBefore.band!.rows[0]!;
    const emptyButton = findNode(emptyRow.tree, "Button", "Run");
    const emptyAfter = await service.ui({
      action: "press",
      sessionId: "session-2",
      pluginId: "empty-calls",
      handle: (emptyButton!.props as { onPress: { handle: number } }).onPress.handle,
      renderSeq: emptyRow.renderSeq,
    });
    expect(JSON.stringify(emptyAfter.band)).toContain("fill:CALL_NOT_DECLARED");
  });

  it("renews a pending host-call deadline within the cap and retires at the cap", async () => {
    const dataDir = await tempDataDir();
    let readSignal: AbortSignal | undefined;
    let releaseRead: ((value: Record<string, unknown>) => void) | undefined;
    const readGate = new Promise<Record<string, unknown>>((resolve) => {
      releaseRead = resolve;
    });
    const service = serviceFor(
      dataDir,
      {
        loadMs: 500,
        invokeMs: 200,
        testMs: 500,
        graceMs: 50,
        hostCallExtensionMs: 250,
        hostCallRenewalMs: 60,
        hostCallMaxWaitMs: 700,
      },
      {
        promptRead: async (input) => {
          readSignal = input.signal;
          return await readGate;
        },
      },
    );
    const root = path.join(dataDir, "slow-host-call");
    await writePackage(
      root,
      `import { defineState } from "@minimax/mcode-plugin-extension";
export const state = defineState({ out: { default: "" } });
export const register = (on: any) => {
  on("ui.render", { site: "above-prompt" }, (ctx: any) =>
    h("Box", {}, [
      h("Text", {}, ctx.state.get("out") || "idle"),
      h("Button", {
        label: "Read",
        onPress: async () => {
          try {
            const draft = await ctx.prompt.read();
            ctx.state.set("out", "ok:" + draft.text);
          } catch (error) {
            ctx.state.set("out", "err:" + error.code);
          }
        },
      }),
    ]));
};\n`,
    );
    expect(
      await service.preview("session-1", { pluginId: "sprint-board", sourcePath: root }),
    ).toMatchObject({ status: "activated" });
    const before = await service.ui({ action: "read", sessionId: "session-1" });
    const row = before.band!.rows[0]!;
    const button = findNode(row.tree, "Button", "Read");
    const pressing = service.ui({
      action: "press",
      sessionId: "session-1",
      pluginId: "sprint-board",
      handle: (button!.props as { onPress: { handle: number } }).onPress.handle,
      renderSeq: row.renderSeq,
    });
    for (let attempt = 0; attempt < 100 && readSignal === undefined; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(readSignal).toBeDefined();
    // Longer than both the invocation budget (200 ms) and one host-call
    // extension (250 ms), but inside the 700 ms request cap.
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(readSignal?.aborted).toBe(false);
    releaseRead?.({ text: "late draft" });
    const after = await pressing;
    expect(JSON.stringify(after.band)).toContain("ok:late draft");

    const dataDirCap = await tempDataDir();
    let capSignal: AbortSignal | undefined;
    let capStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      capStarted = resolve;
    });
    const capService = serviceFor(
      dataDirCap,
      {
        loadMs: 500,
        invokeMs: 200,
        testMs: 500,
        graceMs: 50,
        hostCallExtensionMs: 250,
        hostCallRenewalMs: 60,
        hostCallMaxWaitMs: 650,
      },
      {
        promptRead: async (input) => {
          capSignal = input.signal;
          capStarted?.();
          return await new Promise<Record<string, unknown>>(() => undefined);
        },
      },
    );
    const capRoot = path.join(dataDirCap, "capped-host-call");
    await writePackage(
      capRoot,
      `import { defineState } from "@minimax/mcode-plugin-extension";
export const state = defineState({ out: { default: "" } });
export const register = (on: any) => {
  on("ui.render", { site: "above-prompt" }, (ctx: any) =>
    h("Box", {}, [
      h("Text", {}, ctx.state.get("out") || "idle"),
      h("Button", {
        label: "Read",
        onPress: async () => {
          try {
            await ctx.prompt.read();
          } catch (error) {
            ctx.state.set("out", "err:" + error.code);
          }
        },
      }),
    ]));
};\n`,
    );
    expect(
      await capService.preview("session-1", { pluginId: "sprint-board", sourcePath: capRoot }),
    ).toMatchObject({ status: "activated" });
    const capBefore = await capService.ui({ action: "read", sessionId: "session-1" });
    const capRow = capBefore.band!.rows[0]!;
    const capButton = findNode(capRow.tree, "Button", "Read");
    const capped = capService.ui({
      action: "press",
      sessionId: "session-1",
      pluginId: "sprint-board",
      handle: (capButton!.props as { onPress: { handle: number } }).onPress.handle,
      renderSeq: capRow.renderSeq,
    });
    await started;
    await expect(capped).rejects.toMatchObject({ code: "EXTENSION_TIMEOUT" });
    expect(capSignal?.aborted).toBe(true);
  });
});
