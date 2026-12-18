import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MiniAppAppsPage } from "../../src/client/features/miniapp/ui/MiniAppAppsPage.public.js";
import {
  webuiMiniAppCoverTone,
  webuiMiniAppCreationStatusLabel,
  webuiMiniAppFilterRows,
  webuiMiniAppStackOffset,
} from "../../src/client/features/miniapp/projection/miniapp-apps-view.js";
import { createWebuiMiniAppWorkflows } from "../../src/client/features/miniapp/application/miniapp-workflows.js";
import { webuiMiniAppRows } from "../../src/client/features/miniapp/projection/miniapp-view.js";
import { WebuiMiniAppWorkflowsProvider } from "../../src/client/features/miniapp/bindings/use-miniapp-workflows.js";
import { WebuiPortSlicesProvider } from "../../src/client/bindings/port-slices-context.js";
import { webuiMiniAppPublishUrl } from "../../src/shared/miniapp-links.js";
import type { WebuiPortSlices } from "../../src/client/application/port-slices.js";
import type { WebuiMiniAppCatalogueRow } from "../../src/shared/contracts/miniapp.js";

function row(
  pluginId: string,
  status: WebuiMiniAppCatalogueRow["runtime"]["status"] = "stopped",
  extra: Partial<WebuiMiniAppCatalogueRow> = {},
): WebuiMiniAppCatalogueRow {
  return {
    pluginId,
    displayName: `${pluginId} 应用`,
    description: `${pluginId} 的说明`,
    runtime: { kind: "process", status },
    detached: false,
    presentationRevision: 0,
    ...extra,
  };
}

function renderPage(
  workflows: ReturnType<typeof createWebuiMiniAppWorkflows>,
  props: Parameters<typeof MiniAppAppsPage>[0] = {},
  miniappSlice: Record<string, unknown> = {},
): string {
  const slices = { miniapp: miniappSlice } as unknown as WebuiPortSlices;
  return renderToStaticMarkup(
    createElement(
      WebuiPortSlicesProvider,
      {
        slices,
        children: createElement(
          WebuiMiniAppWorkflowsProvider,
          { workflows, children: createElement(MiniAppAppsPage, props) },
        ),
      },
    ),
  );
}

const command = async () => undefined as never;

describe("the unified apps page projections", () => {
  it("keeps a five-card fan around the selected card and wraps short lists whole", () => {
    expect(webuiMiniAppStackOffset(0, 0, 1)).toBe(0);
    expect([0, 1].map((index) => webuiMiniAppStackOffset(index, 0, 2))).toEqual([0, 1]);
    expect([0, 1, 2].map((index) => webuiMiniAppStackOffset(index, 0, 3))).toEqual([0, 1, -1]);
    expect([0, 1, 2, 3].map((index) => webuiMiniAppStackOffset(index, 0, 4))).toEqual([0, 1, 2, -1]);
    expect([0, 1, 2, 3, 4].map((index) => webuiMiniAppStackOffset(index, 0, 5))).toEqual([0, 1, 2, -2, -1]);
    expect([0, 1, 2, 3, 4, 5].map((index) => webuiMiniAppStackOffset(index, 0, 6))).toEqual([0, 1, 2, 3, -2, -1]);
    expect([0, 1, 2].map((index) => webuiMiniAppStackOffset(index, 1, 3))).toEqual([-1, 0, 1]);
  });

  it("filters by name, description and plugin id", () => {
    const rows = webuiMiniAppRows([
      row("alpha.app"),
      row("beta.app", "stopped", { description: "剪辑视频" }),
    ]);
    expect(webuiMiniAppFilterRows(rows, "alpha").map((item) => item.pluginId)).toEqual(["alpha.app"]);
    expect(webuiMiniAppFilterRows(rows, "剪辑").map((item) => item.pluginId)).toEqual(["beta.app"]);
    expect(webuiMiniAppFilterRows(rows, "  ")).toHaveLength(2);
  });

  it("names every creation status and derives a stable cover tone", () => {
    expect(webuiMiniAppCreationStatusLabel("building")).toBe("创建中");
    expect(webuiMiniAppCreationStatusLabel("waiting")).toBe("等待你的回答");
    expect(webuiMiniAppCreationStatusLabel("ready")).toBe("已完成");
    expect(webuiMiniAppCreationStatusLabel("failed")).toBe("失败");
    expect(webuiMiniAppCreationStatusLabel("interrupted")).toBe("已中断");
    expect(webuiMiniAppCoverTone("demo.miniapp")).toBe(webuiMiniAppCoverTone("demo.miniapp"));
    expect(webuiMiniAppCoverTone("demo.miniapp")).toBeGreaterThanOrEqual(0);
    expect(webuiMiniAppCoverTone("demo.miniapp")).toBeLessThan(6);
  });
});

describe("the Mini App publish link", () => {
  it("uses the agent site of the account's region, not one global URL", () => {
    expect(webuiMiniAppPublishUrl(undefined)).toBe(
      "https://agent.minimax.cn/docs/code/agents/miniapp-overview",
    );
    expect(webuiMiniAppPublishUrl("cn")).toBe(
      "https://agent.minimax.cn/docs/code/agents/miniapp-overview",
    );
    expect(webuiMiniAppPublishUrl("en")).toBe(
      "https://agent.minimax.io/docs/code/agents/miniapp-overview",
    );
  });
});

describe("the unified apps page", () => {
  it("defaults to the stack presentation with a prominent mode switch", async () => {
    const workflows = createWebuiMiniAppWorkflows({
      port: {
        listMiniApps: async () => ({ miniApps: [row("one"), row("two")] }),
        openMiniApp: async ({ pluginId }) => ({ pluginId, viewUrl: "http://127.0.0.1:49152" }),
        stopMiniApp: async () => ({ success: true as const }),
      },
    });
    await workflows.loadListing();
    const html = renderPage(workflows);
    expect(html).toContain('data-testid="miniapp-apps-page"');
    expect(html).toContain('data-mode="stack"');
    expect(html).toContain('data-testid="miniapp-mode-switch"');
    expect(html).toContain("堆叠");
    expect(html).toContain("网格");
    expect(html).toContain('data-testid="miniapp-stack-layout"');
    expect(html).toContain('data-testid="miniapp-stack-card-one"');
    expect(html).toContain('data-testid="miniapp-stack-card-two"');
    expect(html).toContain('data-testid="miniapp-stack-dock"');
    expect(html).toContain('data-testid="miniapp-launchpad-publish"');
    expect(html).not.toContain('data-testid="miniapp-grid-layout"');
  });

  it("shows the empty state without installed apps and still offers creation", async () => {
    const workflows = createWebuiMiniAppWorkflows({
      port: {
        listMiniApps: async () => ({ miniApps: [] }),
        openMiniApp: async ({ pluginId }) => ({ pluginId, viewUrl: "http://127.0.0.1:49152" }),
        stopMiniApp: async () => ({ success: true as const }),
      },
    });
    await workflows.loadListing();
    const html = renderPage(
      workflows,
      { initialMode: "grid" },
      {
        listMiniAppLaunchpad: async () => ({ creations: [] }),
        startMiniAppCreation: command,
        stopMiniAppCreation: command,
        removeMiniAppCreation: command,
      },
    );
    expect(html).toContain('data-testid="miniapp-grid-empty"');
    expect(html).toContain("暂无已安装的 Mini App");
    expect(html).toContain('data-testid="miniapp-create-composer"');
    expect(html).toContain('data-testid="miniapp-launchpad-requirements"');
    expect(html).toContain('data-testid="miniapp-launchpad-create"');
  });

  it("renders a three-column grid with real rows and all row lifecycle controls", async () => {
    const workflows = createWebuiMiniAppWorkflows({
      port: {
        listMiniApps: async () => ({
          miniApps: [
            row("one", "running"),
            { ...row("two", "stopped"), enabled: false },
            row("three", "failed", { runtime: { kind: "process", status: "failed", errorCode: "RUNNER_START_FAILED" } }),
          ],
        }),
        openMiniApp: async ({ pluginId }) => ({ pluginId, viewUrl: "http://127.0.0.1:49152" }),
        stopMiniApp: async () => ({ success: true as const }),
      },
    });
    await workflows.loadListing();
    const html = renderPage(
      workflows,
      { initialMode: "grid", selectedSessionId: "session-1" },
      {
        listMiniAppLaunchpad: async () => ({ creations: [] }),
        startMiniAppCreation: command,
        stopMiniAppCreation: command,
        removeMiniAppCreation: command,
      },
    );
    expect(html).toContain('data-testid="miniapp-grid-layout"');
    expect(html).toContain('data-testid="miniapp-app-one"');
    expect(html).toContain('data-testid="miniapp-app-status-one"');
    expect(html).toContain("运行中");
    expect(html).toContain('data-testid="miniapp-app-status-two"');
    expect(html).toContain("已停用");
    expect(html).toContain('data-testid="miniapp-app-status-three"');
    expect(html).toContain("启动失败（进程启动失败）");
    expect(html).toContain('aria-label="启用 one 应用"');
    expect(html).toContain('aria-label="one 应用的更多操作"');
    expect(html).toContain("我的应用");
    expect(html).toContain("想做一个什么应用？");
  });

  it("hides the creation composer when the host exposes no Launchpad cell", async () => {
    const workflows = createWebuiMiniAppWorkflows({
      port: {
        listMiniApps: async () => ({ miniApps: [row("one")] }),
        openMiniApp: async ({ pluginId }) => ({ pluginId, viewUrl: "http://127.0.0.1:49152" }),
        stopMiniApp: async () => ({ success: true as const }),
      },
    });
    await workflows.loadListing();
    const html = renderPage(workflows, { initialMode: "grid" });
    expect(html).toContain("当前运行时未提供创建应用能力");
    expect(html).not.toContain('data-testid="miniapp-launchpad-requirements"');
    expect(html).not.toContain('data-testid="miniapp-launchpad-create"');
    expect(html).not.toContain('data-testid="miniapp-records-toggle"');
  });
});
