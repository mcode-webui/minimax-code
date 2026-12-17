# Addendum 8 — integration plan corrections from implementation

**Date:** 2026-12-17. **Scope:** normative plan corrections for the implemented branch after commit
`6d483e3b4b15c4c4ef5de7d0cdc0e63da9f94be9`. The fixed plan and addenda 1–7 remain unchanged; this
addendum supersedes only the clauses named below.

**Normative rule (以下条目以实现为准更新计划，后续评审按本补遗口径判定):** where the fixed plan
and this addendum disagree about counts, schedules or action names, the implemented tree recorded here
is authoritative. Later review must use these replacements instead of re-deriving the old figures.

**Plan and reference keys**

- **Plan:** `webui-desktop-plugin-miniapp-auth-gap-inventory-2026-12-14.md`, SHA-256
  `8e88f06416f75cb84a372ae9d4ef6008593fc1fc91ef4296ff97470407c2bde3`.
- **Addendum 7:** `miniapp-host-permission-environment-2026-12-15-addendum-7.md`.
- **Desktop evidence:** unpacked Desktop mapped by the `minimax-desktop` Skill:
  `/home/fectivnfy/my_data/project/my_project/minimax-webui`.

## 1. P2-4 — Connector OAuth polling schedule (PLAN CHANGED)

**Supersedes:** Plan §9 Phase 2 item 4 (`connector-workflows.ts` "状态轮询、退避 1/2/4/8/15s") and
any reading of that line as five attempts or a single fixed backoff series.

**Old basis:** the prose described an approximate 1/2/4/8/15 s backoff. **New basis:** the implemented
constant is the eight-entry schedule
`CONNECTOR_POLL_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 8_000, 8_000, 15_000, 15_000]` in
`packages/webui/src/client/features/connectors/application/connector-workflows.ts:86` (8 scheduled
attempts; `8 s` repeated three times and `15 s` repeated twice) and its comment names Desktop module
`81098`.

**Desktop alignment (verified with the Skill):** run `python3 -B scripts/desktop.py map` in the
Skill directory; the mapped root is
`/home/fectivnfy/my_data/project/my_project/minimax-webui`. Searching the unpacked renderer chunk
`app/out/_next/static/chunks/82739-11758db1ea90f6ef.js` for the array literal (module `81098`)
returns `a=[1e3,2e3,4e3,8e3,8e3,8e3,15e3,15e3]`, matching the WebUI constant. The schedule lands
on the same attempts, settling states and cancel behaviour; the unit coverage is
`packages/webui/test/unit/connector-workflows.test.ts`. No polling implementation change is required
by this correction. If Desktop changes the schedule, update the constant, this addendum's Desktop
comparison location and the workflow tests together.

## 2. P3-5 — plugin management action population and naming (PLAN CHANGED)

**Supersedes:** Plan §9 Phase 1 item 3, Phase 3 items 5–6, and §10.4 where they say the plugin
management actions grow `29→34` in Phase 1 and then `43` after Phase 3; and supersedes plan action
names `getSkillFile` and `recordPluginRecommendationDecline`.

**Old basis:** the plan counted 5 Phase 1 actions and 9 Phase 3 actions to reach 43. **New basis:**
`packages/webui/src/shared/plugin-management.ts` carries **51** actions, and
`packages/webui/docs/reference/plugin-action-inventory.md` already records the 51-row population
checked against the four carriers by `packages/webui/test/unit/plugin-action-inventory.test.ts`.

**The 51 actions (as carried by `WebuiPluginManagementAction`):**

`listApps`, `listMarketplacePlugins`, `getMarketplacePlugin`, `listInstalledPlugins`,
`previewGithubPlugin`, `importGithubPlugin`, `installPlugin`, `uninstallPlugin`,
`enablePlugin`, `disablePlugin`, `updatePlugin`, `submitPluginWish`,
`submitPluginFeedback`, `dismissPluginRecommendation`, `getPluginRecommendationSettings`,
`setPluginRecommendationSettings`, `refreshPlugins`, `listEnabledPlugins`,
`listPluginMarketplaces`, `addPluginMarketplace`, `refreshPluginMarketplaces`,
`setPluginMarketplaceAutoUpdate`, `removePluginMarketplace`, `listRuntimeSkills`,
`listManageableSkills`, `setSkillEnabled`, `deleteSkill`, `getSkill`, `listSkillFiles`,
`readSkillFile`, `listSkillHub`, `installSkill`, `createSkill`, `listMcpServers`,
`getMcpServer`, `createMcpServer`, `updateMcpServer`, `deleteMcpServer`,
`setMcpServerEnabled`, `testMcpServer`, `listMcpAuthStates`, `startMcpAuth`,
`completeMcpAuth`, `cancelMcpAuth`, `clearMcpAuth`, `listAgents`, `readAgentAvatar`,
`getAgent`, `createAgent`, `updateAgent`, `deleteAgent`.

**Authorization and source of each increment**

| Increment | Count | Actions | Source |
| --- | ---: | --- | --- |
| Baseline before Phase 1 | 29 | Initial action union (27 actions in `0785a1612`) plus `listManageableSkills` (`a251b7c55`) and `readAgentAvatar` (`2dfe5d61f`) | Existing branch baseline |
| Phase 1 detail/skill reads | 4 | `getMarketplacePlugin`, `getSkill`, `listSkillFiles`, `readSkillFile` | Plan §9 Phase 1; commit `f22b3bc97` |
| Phase 3 lifecycle and marketplace sources | 8 | `updatePlugin`, `refreshPlugins`, `listEnabledPlugins`, `listPluginMarketplaces`, `addPluginMarketplace`, `refreshPluginMarketplaces`, `setPluginMarketplaceAutoUpdate`, `removePluginMarketplace` | Plan §9 Phase 3; commits `944c3875a`, `ab14d82e3` |
| Phase 3 recommendation decline | 1 | `dismissPluginRecommendation` | Plan §9 Phase 3 item 5 (renamed from `recordPluginRecommendationDecline`); commit `576e26c81` |
| Addendum 7 §13 feedback | 1 | `submitPluginFeedback` | Addendum 7 §13 ("Plugin issue feedback") explicitly authorizes this separate action; commit `df0882fd8` |
| Beyond the enumerated plan clauses | 8 | MCP auth `listMcpAuthStates`, `startMcpAuth`, `completeMcpAuth`, `cancelMcpAuth`, `clearMcpAuth`; `submitPluginWish`; `getPluginRecommendationSettings`, `setPluginRecommendationSettings` | Integration branch commits porting the existing runtime MCP-auth facade and `plugin_wish` feedback variant (`795c0a5f4`, `928c4d2fb`, `cf1eb87f8`, `3521d1812`); no new actions should be invented to return to 43 |

**Naming corrections:** the plan's `getSkillFile` is implemented as `readSkillFile` in
`shared/plugin-management.ts` and the inventory (Phase 1 commit `f22b3bc97`); the plan's
`recordPluginRecommendationDecline` is implemented as `dismissPluginRecommendation`
(commit `576e26c81`, inventory row 44). Review should use the implemented names.

**Acceptance:** the 51-action population stays as recorded by
`packages/webui/docs/reference/plugin-action-inventory.md` and the four-carrier test; future actions
need an explicit plan amendment plus the inventory and carrier updates.

## 3. P1-3 — count reconciliation for `readSkillPackageContent` (PLAN CLARIFIED)

**Supersedes:** the `29→34` count in Plan §9 Phase 1 item 3 and the corresponding `43` total where
they count `readSkillPackageContent` as a plugin-management action; **preserves** Plan §9 Phase 1
item 2's rule that `readSkillPackageContent` is implemented by
`packages/webui/src/server/operation/handlers/skill-package-content.ts` and does not enter the
management application.

**Unified statement:** the management action baseline is 29. Phase 1 adds **four** management actions
(`getMarketplacePlugin`, `getSkill`, `listSkillFiles`, `readSkillFile`), bringing the union to 33,
plus **one** separate `plugins` capability named `readSkillPackageContent` that is not a
`WebuiPluginManagementAction`. `readSkillPackageContent` has its own wire name and server handler,
is exposed as the `readSkillPackageContent?` member of the plugin port, and is never counted in the
51. With the later authorized and integration-branch actions above, the final population is 51
management actions plus that one non-action capability.

**Reason:** the old "5 actions in Phase 1" line included `readSkillPackageContent`, contradicting
P1-2; keeping it as a capability keeps the count arithmetic and the security/ownership boundary
consistent. Review must not request an extra action merely to reach 34 or 43.

## 4. Local Plugin lifecycle port registration (implementation note, no plan change)

Plan §9 Phase 3 item 1 and §10.4 require `plugin/local/{install-directory,local-plugin-install,local-plugin-lifecycle,plugin-links}.ts`.
The branch now carries all four modules: `local-plugin-install.ts` holds install capability and
linked-package validation, `local-plugin-lifecycle.ts` owns enabled/disabled, accept, link and
uninstall mutations, and `plugin-links.ts` owns the atomic `<dataDir>/v2/plugin-links.json` registry;
`install-directory.ts` remains the identity helpers. `PluginPackageStorage` scans owned and linked
roots with identity/ownership, `snapshot-inputs`/`snapshot-builder` retain linked ownership and
missing-source state, and the directory watcher follows linked roots. `PluginSystem.localInstaller`
exposes the lifecycle; local GitHub import installs through `acceptPreparedPackage`. This adds no
plugin-management action (the population stays 51). Coverage is registered in
`test/vitest-suites.json` as
`packages/local-runtime-v2/test/unit/plugin-system/local-plugin-lifecycle.test.ts`.
