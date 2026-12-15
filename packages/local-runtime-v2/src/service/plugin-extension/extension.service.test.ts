import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createExtensionService } from "./extension.service.js";

const dirs: string[] = [];
async function tempDataDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "webui-extension-"));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function writePackage(root: string, register: string): Promise<void> {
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
}

describe("ExtensionService", () => {
  it("scaffolds a package, previews it, renders a band and responds to a button", async () => {
    const dataDir = await tempDataDir();
    const service = createExtensionService({ dataDir });
    const init = await service.init("session-1", { pluginId: "sprint-board", title: "Sprint Board" });
    expect(typeof init.packagePath).toBe("string");
    const packagePath = init.packagePath as string;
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
    const tree = row.tree as { children?: unknown[] };
    const button = (tree.children ?? []).find(
      (child): child is { props: { label: string; onPress: { handle: number; plugin: string } } } =>
        typeof child === "object" && child !== null && (child as { type?: unknown }).type === "Button",
    );
    expect(button?.props.label).toBe("Count 0");

    const pressed = await service.ui({
      action: "press",
      sessionId: "session-1",
      pluginId: "sprint-board",
      handle: button!.props.onPress.handle,
    });
    const nextButton = ((pressed.band!.rows[0]!.tree as { children?: unknown[] }).children ?? []).find(
      (child) => typeof child === "object" && child !== null && (child as { type?: unknown }).type === "Button",
    ) as { props: { label: string } };
    expect(nextButton.props.label).toBe("Count 1");

    const inspected = await service.inspect("session-1", { pluginId: "sprint-board" });
    expect(inspected).toMatchObject({
      pluginId: "sprint-board",
      preview: { stale: false, entries: ["above-prompt"] },
      runtime: { isolation: { kind: "vm-context" } },
    });

    const withdrawn = await service.withdraw("session-1", { pluginId: "sprint-board" });
    expect(withdrawn).toEqual({ withdrawn: true });
    expect((await service.ui({ action: "read", sessionId: "session-1" })).band).toBeNull();
  });

  it("opens and closes a side pane from a button", async () => {
    const dataDir = await tempDataDir();
    const service = createExtensionService({ dataDir });
    const root = path.join(dataDir, "pkg");
    await writePackage(
      root,
      `type On = (event: string, matcher: Record<string, unknown>, hook: (ctx: any) => unknown) => void;
export const register: (on: On) => void = (on) => {
  on("ui.render", { site: "above-prompt" }, (ctx) => ({
    type: "Button",
    props: { label: "Open board", onPress: () => ctx.ui.open({ id: "board", title: "Board" }) },
  }));
  on("ui.render", { site: "pane", id: "board" }, (ctx) => ({
    type: "Box",
    props: { direction: "column", gap: "s" },
    children: ["Board pane " + ctx.state.get("n")],
  }));
};
`,
    );
    expect(await service.preview("session-1", { pluginId: "sprint-board", sourcePath: root })).toMatchObject({
      status: "activated",
      entries: ["above-prompt", "pane:board"],
    });
    const view = await service.ui({ action: "read", sessionId: "session-1" });
    const tree = view.band!.rows[0]!.tree as { props: { onPress: { handle: number } } };
    const opened = await service.ui({
      action: "press",
      sessionId: "session-1",
      pluginId: "sprint-board",
      handle: tree.props.onPress.handle,
    });
    expect(opened.panes).toHaveLength(1);
    expect(opened.panes[0]).toMatchObject({ pluginId: "sprint-board", paneId: "board", title: "Board" });
    expect(JSON.stringify(opened.panes[0]!.tree)).toContain("Board pane");
    const closed = await service.ui({
      action: "closePane",
      sessionId: "session-1",
      pluginId: "sprint-board",
      paneId: "board",
    });
    expect(closed.panes).toEqual([]);
  });

  it("reports invalid packages and refuses unsupported test runs", async () => {
    const dataDir = await tempDataDir();
    const service = createExtensionService({ dataDir });
    const root = path.join(dataDir, "bad");
    await writePackage(root, `import x from "node:fs";\nexport const register = () => {};\n`);
    const preview = await service.preview("session-1", { pluginId: "sprint-board", sourcePath: root });
    expect(preview).toMatchObject({ status: "invalid" });
    expect(JSON.stringify(preview)).toContain("EXTENSION_IMPORT_FORBIDDEN");

    const testRoot = path.join(dataDir, "good");
    await writePackage(
      testRoot,
      `export const register = (on: (e: string, m: Record<string, unknown>, h: () => unknown) => void) => {
  on("ui.render", { site: "above-prompt" }, () => ({ type: "Text", props: {}, children: ["ok"] }));
};\n`,
    );
    const tested = await service.test("session-1", { pluginId: "sprint-board", sourcePath: testRoot });
    expect(tested).toMatchObject({ status: "invalid" });
    expect(JSON.stringify(tested)).toContain("EXTENSION_TEST_UNSUPPORTED");
  });

  it("refuses tree nodes outside the site element allow-list", async () => {
    const dataDir = await tempDataDir();
    const service = createExtensionService({ dataDir });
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
});
