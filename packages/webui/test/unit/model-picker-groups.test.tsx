import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";

import { WebuiModelCatalogue } from "../../src/client/features/models/ui/ModelCatalogue.js";
import { WebuiModelEffortPanel } from "../../src/client/features/models/ui/ModelEffortPanel.js";
import { WebuiModelPicker } from "../../src/client/features/models/ui/ModelPicker.public.js";
import {
  groupModelsByProvider,
  groupModelsBySource,
  groupModelsForPicker,
  matchWebuiModelInSourceRows,
  modelKey,
  modelRowSelectable,
} from "../../src/client/features/models/projection/model-picker-rows.js";
import {
  preserveWebuiModelDraftForSourceSwitch,
} from "../../src/client/features/models/projection/model-draft.js";
import { webuiModelChipLabel } from "../../src/client/features/models/contracts/model-selection.js";
import {
  hasInvalidWebuiModelSource,
  webuiModelSourceCaption,
  webuiModelSourceOf,
} from "../../src/client/features/models/contracts/model-source.js";
import { webuiModelForActiveAccountDisplay } from "../../src/client/features/models/contracts/model-view.js";
import type { WebuiModelPickerEntry } from "../../src/client/features/models/contracts/model-view.js";

function entry(
  providerId: string,
  modelId: string,
  providerName?: string,
): WebuiModelPickerEntry {
  return {
    providerId,
    modelId,
    displayName: modelId,
    ...(providerName ? { providerName } : {}),
  };
}

describe("model picker — provider grouping", () => {
  it("groups by provider name in catalog order and keeps each group's order", () => {
    const groups = groupModelsByProvider([
      entry("minimax", "M3", "MiniMax"),
      entry("minimax", "M2.7", "MiniMax"),
      entry("deepseek", "v4", "DeepSeek"),
    ]);

    expect(groups.map((group) => group.label)).toEqual(["MiniMax", "DeepSeek"]);
    expect(groups[0]?.models.map((model) => model.modelId)).toEqual([
      "M3",
      "M2.7",
    ]);
    expect(groups[1]?.models.map((model) => model.modelId)).toEqual(["v4"]);
  });

  it("falls back to providerId when the catalog carries no provider name", () => {
    const groups = groupModelsByProvider([
      entry("minimax", "M3"),
      entry("minimax", "M2.7", "   "),
      entry("deepseek", "v4"),
    ]);

    expect(groups.map((group) => group.label)).toEqual(["minimax", "deepseek"]);
    expect(groups[0]?.models).toHaveLength(2);
  });

  it("returns no groups for an empty catalog", () => {
    expect(groupModelsByProvider([])).toEqual([]);
  });

  it("keys a group by its provider id, never by its label", () => {
    // Two providers are free to share a display name, and keying on it would
    // make the second one a duplicate-key render.
    const groups = groupModelsByProvider([
      entry("minimax", "M3", "Same Name"),
      entry("deepseek", "v4", "Same Name"),
    ]);

    expect(groups.map((group) => group.id)).toEqual(["minimax", "deepseek"]);
    expect(groups.map((group) => group.label)).toEqual(["Same Name", "Same Name"]);
  });

  it("keeps the trigger closed until the user opens it", () => {
    const html = renderToStaticMarkup(
      createElement(WebuiModelPicker, {
        models: [entry("minimax", "M3", "MiniMax")],
        selected: undefined,
        onSelect: () => undefined,
        onSettingChange: () => undefined,
      }),
    );

    expect(html).not.toContain('data-webui-model-menu="true"');
    expect(html).toContain("Model");
  });

  it("names the model and its level on the chip", () => {
    const html = renderToStaticMarkup(
      createElement(WebuiModelPicker, {
        models: [entry("minimax", "M3", "MiniMax")],
        selected: {
          ...entry("minimax", "M3", "MiniMax"),
          effortOptions: ["default", "low", "high", "max"],
          thinking: { effort: "high" },
        },
        onSelect: () => undefined,
        onSettingChange: () => undefined,
      }),
    );

    expect(html).toContain("M3");
    expect(html).toContain('data-testid="composer-model-trigger"');
    expect(html).toContain('data-testid="composer-effort-trigger"');
    expect(html).toContain("高");
  });

  it("renders a provider folder for each shared provider, with its count and sub-list", () => {
    const minimax = entry("minimax", "M3", "MiniMax");
    const groups = groupModelsByProvider([
      minimax,
      entry("minimax", "M2.7", "MiniMax"),
      entry("deepseek", "v4", "DeepSeek"),
    ]);
    const root = renderToStaticMarkup(
      createElement(WebuiModelCatalogue, {
        groups,
        selected: minimax,
        onSelect: () => undefined,
        folderProviderId: undefined,
        onFolderProviderIdChange: () => undefined,
        sourceOpen: false,
        onSourceOpenChange: () => undefined,
      }),
    );
    expect(root).toContain('data-webui-model-folder="minimax"');
    expect(root).toContain('data-webui-model-folder="deepseek"');
    expect(root).toContain("2 个模型");
    expect(root).toContain("1 个模型");
    expect(root).not.toContain('data-webui-model-list-row="deepseek/v4/"');
    const html = renderToStaticMarkup(
      createElement(WebuiModelCatalogue, {
        groups,
        selected: minimax,
        onSelect: () => undefined,
        folderProviderId: "deepseek",
        onFolderProviderIdChange: () => undefined,
        sourceOpen: false,
        onSourceOpenChange: () => undefined,
      }),
    );
    expect(html).toContain('data-webui-model-view="provider"');
    expect(html).toContain('data-webui-model-back="true"');
    expect(html).toContain("DeepSeek");
    expect(html).toContain("1 个模型");
    expect(html).toContain('data-webui-model-list-row="deepseek/v4/"');
  });

  it("renders the unavailable model source as a shared accessible live region", () => {
    const html = renderToStaticMarkup(
      createElement(WebuiModelEffortPanel, {
        model: entry("minimax", "M3", "MiniMax"),
        draft: {},
        onEffortChange: () => undefined,
        onResetEffort: () => undefined,
        unavailableMessage: "账号 B 需要重新授权",
      }),
    );
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('aria-atomic="true"');
    expect(html).toContain('data-webui-model-panel-unavailable="true"');
    expect(html).toContain("账号 B 需要重新授权");
  });

  it("marks the model in use with the tick, and only that one", () => {
    const minimax = entry("minimax", "M3", "MiniMax");
    const html = renderToStaticMarkup(
      createElement(WebuiModelCatalogue, {
        groups: groupModelsByProvider([
          minimax,
          entry("minimax", "M2.7", "MiniMax"),
        ]),
        selected: minimax,
        onSelect: () => undefined,
        folderProviderId: "minimax",
        onFolderProviderIdChange: () => undefined,
        sourceOpen: false,
        onSourceOpenChange: () => undefined,
      }),
    );

    expect(html.match(/webui-model-catalog-row-check/gu)).toHaveLength(1);
    // The row is the shared selectable-row: its selected state is `aria-pressed`.
    expect(html).toContain(`aria-pressed="true"`);
    expect(html).toContain(`data-webui-model-list-row="${modelKey(minimax)}"`);
  });
});

describe("model picker — source families", () => {
  const pinned = (
    modelId: string,
    accountRef: string,
    accountLabel: string,
    extra: Record<string, unknown> = {},
  ): WebuiModelPickerEntry => ({
    providerId: "minimax",
    providerName: "MiniMax",
    modelId,
    displayName: modelId,
    variant: "",
    modelSource: { kind: "pinned", accountRef },
    accountLabel,
    resolvedAccountRef: accountRef,
    ...extra,
  });
  const follow = (modelId: string): WebuiModelPickerEntry => ({
    providerId: "minimax",
    providerName: "MiniMax",
    modelId,
    displayName: modelId,
    variant: "",
    modelSource: { kind: "follow-active" },
  });
  const local = (modelId: string, providerId = "custom_provider:acme", providerName = "Acme"): WebuiModelPickerEntry => ({
    providerId,
    providerName,
    modelId,
    displayName: modelId,
    variant: "",
    modelSource: { kind: "provider-owned" },
  });

  it("shows brand marks only on providers, never individual models", () => {
    const groups = groupModelsBySource([
      follow("M3.1-Flash"),
      { ...follow("opaque-id"), displayName: "DeepSeek-Flash-1214" },
      local("gpt-5", "custom_provider:openai-codex", "OpenAI Codex"),
      local("deepseek/deepseek-v4", "custom_provider:go", "OpenCode Go"),
      local("unknown"),
    ]);
    const render = (folderProviderId?: string) => renderToStaticMarkup(
      createElement(WebuiModelCatalogue, {
        groups,
        selected: undefined,
        onSelect: () => undefined,
        folderProviderId,
        onFolderProviderIdChange: () => undefined,
        sourceOpen: false,
        onSourceOpenChange: () => undefined,
      }),
    );
    const root = render();
    expect(root).not.toContain('data-model-brand="minimax"');
    expect(root).not.toContain('data-model-brand="deepseek"');
    expect(root).toContain('data-model-brand="openai"');
    expect(root).toContain('data-model-brand="opencode"');
    expect(root).toContain('data-model-brand="monogram" aria-hidden="true">A</span>');
    const folder = render("custom_provider:go");
    expect(folder).toContain('data-model-brand="opencode"');
    expect(folder).not.toContain('data-model-brand="deepseek"');
  });

  it("groups follow-active first, each pinned account next, then local providers", () => {
    const groups = groupModelsBySource(
      [
        pinned("X", "acct-b", "账号 B"),
        follow("X"),
        pinned("X", "acct-a", "账号 A"),
        local("X"),
        local("Y", "minimax_api", "自有 Key"),
      ],
      {
        activeAccountRef: "acct-a",
        activeAccountLabel: "账号 A",
        selected: follow("X"),
        includeFollowActiveAction: true,
      },
    );
    expect(groups.map((group) => [group.id, group.kind])).toEqual([
      ["follow-active", "follow-active"],
      ["official:acct-b", "official"],
      ["official:acct-a", "official"],
      ["local:custom_provider:acme", "local"],
      ["local:minimax_api", "local"],
    ]);
    expect(groups[0]?.subtitle).toBe("当前 · 账号 A");
    expect(groups[0]?.models).toHaveLength(1);
    expect(groups[0]?.models[0]?.modelSource).toEqual({ kind: "follow-active" });
    expect(groups[0]?.models[0]?.followActiveUnderlyingName).toBe("X");
    expect(groups[1]?.label).toBe("账号 B");
    expect(groups[2]?.label).toBe("账号 A");
    expect(groups[2]?.subtitle).toBe("官方账号 · 当前账号");
    expect(groups[3]?.subtitle).toBe("本地配置");
    expect(groups[4]?.label).toBe("自有 Key");
  });

  it("keeps same-named rows across accounts and local channels distinguishable", () => {
    const rowA = pinned("X", "acct-a", "账号 A");
    const rowB = pinned("X", "acct-b", "账号 B");
    const rowLocal = local("X");
    const rowFollow = follow("X");
    const keys = [rowA, rowB, rowLocal, rowFollow].map(modelKey);
    expect(new Set(keys).size).toBe(4);
    expect(modelKey(rowA)).not.toBe(modelKey(entry("minimax", "X")));
    // Legacy rows keep the historic provider/model/variant form.
    expect(modelKey(entry("minimax", "X"))).toBe("minimax/X/");
  });

  it("restores follow-active while keeping the current model identity", () => {
    const selected = pinned("X", "acct-b", "账号 B");
    const groups = groupModelsForPicker([selected, local("Y")], {
      activeAccountRef: "acct-a",
      activeAccountLabel: "账号 A",
      selected,
      includeFollowActiveAction: true,
    });
    const action = groups[0]?.models[0];
    expect(groups[0]?.kind).toBe("follow-active");
    expect(action?.providerId).toBe("minimax");
    expect(action?.modelId).toBe("X");
    expect(action?.variant).toBe("");
    expect(action?.modelSource).toEqual({ kind: "follow-active" });
    expect(action?.accountLabel).toBe("账号 A");
    expect(action?.resolvedAccountRef).toBe("acct-a");
  });

  it("omits the follow action when the catalogue has no official rows", () => {
    const groups = groupModelsForPicker([local("X")], {
      selected: local("X"),
      activeAccountRef: "acct-a",
      includeFollowActiveAction: true,
    });
    expect(groups.map((group) => group.kind)).toEqual(["local"]);
  });

  it("marks unavailable or damaged rows unselectable and renders their state", () => {
    const unavailable = pinned("X", "acct-a", "账号 A", { available: false });
    const damaged: WebuiModelPickerEntry = {
      providerId: "minimax",
      modelId: "broken",
      displayName: "坏来源",
      modelSource: { kind: "pinned" },
    };
    expect(modelRowSelectable(unavailable)).toBe(false);
    expect(hasInvalidWebuiModelSource(damaged)).toBe(true);
    expect(modelRowSelectable(damaged)).toBe(false);
    const groups = groupModelsBySource([unavailable, damaged]);
    expect(groups.length).toBeGreaterThan(0);
    const html = renderToStaticMarkup(
      createElement(WebuiModelCatalogue, {
        groups: groupModelsByProvider([unavailable, damaged]),
        selected: undefined,
        onSelect: () => undefined,
        folderProviderId: "minimax",
        onFolderProviderIdChange: () => undefined,
        sourceOpen: false,
        onSourceOpenChange: () => undefined,
      }),
    );
    expect(html).toContain("当前不可用");
    expect(html).toContain("来源无效");
    expect(html).toContain('data-webui-model-row-available="false"');
    expect(html.match(/disabled=""/gu) ?? html.match(/disabled/gu)).toBeTruthy();
  });

  it("labels chips by payment source and captions by resolved account or channel", () => {
    expect(webuiModelChipLabel(pinned("X", "acct-b", "账号 B"))).toBe("X · 账号 B");
    expect(webuiModelChipLabel(local("X", "minimax_api", "MiniMax API Key"))).toBe(
      "X · 自有 API Key",
    );
    expect(webuiModelChipLabel(local("X"))).toBe("X · Acme");
    expect(webuiModelChipLabel(follow("X"))).toBe("X");
    expect(webuiModelSourceOf({ providerId: "minimax" })).toEqual({ kind: "follow-active" });
    expect(webuiModelSourceOf({ providerId: "minimax_api" })).toEqual({ kind: "provider-owned" });
    expect(webuiModelSourceCaption(pinned("X", "acct-b", "账号 B"))).toBe("官方账号 · 账号 B");
    expect(webuiModelSourceCaption(local("X", "minimax_api"))).toBe(
      "本地配置 · 自有 API Key",
    );
    expect(webuiModelSourceCaption(follow("X"))).toBe("跟随当前账号");
  });

  it("identifies official candidates as login-state listings, not proven entitlements", () => {
    const groups = groupModelsBySource([pinned("X", "acct-a", "账号 A")], {
      activeAccountRef: "acct-a",
      activeAccountLabel: "账号 A",
      selected: undefined,
    });
    const html = renderToStaticMarkup(
      createElement(WebuiModelCatalogue, {
        groups,
        selected: undefined,
        onSelect: () => undefined,
        folderProviderId: undefined,
        onFolderProviderIdChange: () => undefined,
        sourceOpen: false,
        onSourceOpenChange: () => undefined,
      }),
    );
    expect(html).toContain('data-webui-model-candidate-note="true"');
    expect(html).toContain("仅按登录状态列出");
    expect(html).toContain("不代表已确认套餐权益");
    const localOnly = renderToStaticMarkup(
      createElement(WebuiModelCatalogue, {
        groups: groupModelsBySource([local("X")]),
        selected: undefined,
        onSelect: () => undefined,
        folderProviderId: undefined,
        onFolderProviderIdChange: () => undefined,
        sourceOpen: false,
        onSourceOpenChange: () => undefined,
      }),
    );
    expect(localOnly).not.toContain('data-webui-model-candidate-note="true"');
  });

  it("keeps pinned account identity across avatar switches and refreshes follow-active", () => {
    const pinnedB = pinned("X", "acct-b", "账号 B");
    const afterSwitch = webuiModelForActiveAccountDisplay(
      pinnedB,
      "acct-a",
      "账号 A",
    );
    expect(afterSwitch.accountLabel).toBe("账号 B");
    expect(afterSwitch.resolvedAccountRef).toBe("acct-b");
    expect(webuiModelChipLabel(afterSwitch)).toBe("X · 账号 B");

    const followRow = follow("X");
    const displayedFollow = webuiModelForActiveAccountDisplay(
      followRow,
      "acct-a",
      "账号 A",
    );
    expect(displayedFollow.accountLabel).toBe("账号 A");
    expect(displayedFollow.resolvedAccountRef).toBe("acct-a");
    expect(webuiModelChipLabel(displayedFollow)).toBe("X · 账号 A");
    const afterSwitchAgain = webuiModelForActiveAccountDisplay(
      displayedFollow,
      "acct-b",
      "账号 B",
    );
    expect(afterSwitchAgain.accountLabel).toBe("账号 B");
    expect(webuiModelChipLabel(afterSwitchAgain)).toBe("X · 账号 B");
  });

  it("matches a source switch only to the same selectable provider/model/variant", () => {
    const selected = {
      ...pinned("X", "acct-a", "账号 A"),
      variant: "thinking",
    };
    const same = {
      ...pinned("X", "acct-b", "账号 B"),
      variant: "thinking",
    };
    const otherVariant = {
      ...pinned("X", "acct-b", "账号 B"),
      variant: "",
    };
    const otherModel = {
      ...pinned("Y", "acct-b", "账号 B"),
      variant: "thinking",
    };
    const unavailable = {
      ...same,
      available: false,
    };
    expect(matchWebuiModelInSourceRows(selected, [otherVariant, otherModel, same])).toBe(same);
    expect(matchWebuiModelInSourceRows(selected, [otherVariant, otherModel, unavailable])).toBeUndefined();
    expect(matchWebuiModelInSourceRows(undefined, [same])).toBeUndefined();
  });

  it("preserves thinking, context and variant when a source switch carries the same model", () => {
    const selected = {
      ...pinned("X", "acct-b", "账号 B"),
      variant: "thinking",
      contextLimit: 1_000_000,
      thinking: { effort: "high" },
    };
    expect(preserveWebuiModelDraftForSourceSwitch(selected, {})).toEqual({
      variant: "thinking",
      thinkingEffort: "high",
      contextLimit: 1_000_000,
    });
    expect(
      preserveWebuiModelDraftForSourceSwitch(selected, {
        thinkingEffort: null,
      }),
    ).toEqual({
      variant: "thinking",
      thinkingEffort: null,
      contextLimit: 1_000_000,
    });
  });

  it("renders exactly one effort sublevel line: model name or Ultra warning", () => {
    const model = {
      ...entry("minimax", "M3", "MiniMax"),
      effortOptions: ["default", "low", "ultra"],
      thinking: { effort: "low" },
    };
    const render = (draft: { readonly thinkingEffort?: string | null }) =>
      renderToStaticMarkup(
        createElement(WebuiModelEffortPanel, {
          model,
          draft,
          onEffortChange: () => undefined,
          onResetEffort: () => undefined,
        }),
      );
    const normal = render({});
    expect(normal).toContain("webui-model-effort-model");
    expect(normal).not.toContain("webui-model-effort-warning");
    expect(normal).not.toContain("使用额度消耗更快");

    const ultra = render({ thinkingEffort: "ultra" });
    expect(ultra).toContain("webui-model-effort-warning");
    expect(ultra).toContain("使用额度消耗更快");
    expect(ultra).not.toContain("webui-model-effort-model");
    expect(ultra).not.toContain(">M3<");
  });
});
