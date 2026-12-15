import {
  AGENT_BUILTIN_SKILL_IDS,
  isAgentBuiltinToolEnabled,
  type AgentBuiltinSkillId,
  type ResolvedAgentCapabilities,
} from '@mavis/config';
import {
  availableBuiltinToolNamespaces,
  coordinatorHiddenNamespaces,
  skillForNamespace,
} from '@mavis/agent-tools';
import { isCanonicalSubagentRole } from '@mavis/agent-tools/desktop/subagent-roles';

import { CU_DESKTOP_SKILL_NAME } from '../cu/gate.js';

export interface FeatureOwnedSkillGates {
  cuModeActive: boolean;
  resumeCodexAvailable?: boolean;
  miniappAvailable?: boolean;
  pluginRecommendationAvailable?: boolean;
  desktopManageAvailable?: boolean;
  extensionToolsAvailable?: boolean;
  cronToolsAvailable?: boolean;
  memoryToolsAvailable?: boolean;
  canonicalRole?: string;
  builtinAgent?: boolean;
  coordinator?: boolean;
  disabledSkillNames?: readonly AgentBuiltinSkillId[];
}

/**
 * Namespaces a trusted coordinator owns no tool of: its Skill would only teach
 * tools the model cannot call. Read from the same rule the tool filter reads.
 */
const COORDINATOR_HIDDEN_NAMESPACES = new Set(coordinatorHiddenNamespaces());

export function resolveFeatureAwareBuiltinSkillNames(
  capabilities: ResolvedAgentCapabilities,
  gates: FeatureOwnedSkillGates,
): string[] {
  const configuredSkills = capabilities.skills ?? AGENT_BUILTIN_SKILL_IDS;
  const selected = new Set<string>(
    configuredSkills.filter((skillName) => isStandaloneSkillUsable(skillName, capabilities)),
  );

  // Product knowledge has no Tool or feature owner, so every surface and
  // Agent keeps it.
  selected.add('minimax-code-product');
  if (capabilities.features.mavis) {
    selected.add('mavis');
    selected.add('create-agent');
    selected.add('im-routing');
    selected.add('skill-management');
    selected.add('windows-tool-bootstrap');
  }
  if (gates.pluginRecommendationAvailable === true) {
    selected.add('plugin-management');
  }
  if (gates.extensionToolsAvailable === true && hasTools(capabilities, ['read', 'write', 'edit'])) {
    selected.add('extension-creator');
  }
  if (
    gates.miniappAvailable === true &&
    hasTools(capabilities, ['read', 'write', 'edit', 'bash'])
  ) {
    selected.add('miniapp-creator');
  }
  addNamespaceSkills(selected, capabilities, gates);
  const canonicalBuiltinReadonly =
    gates.builtinAgent === true &&
    gates.canonicalRole !== undefined &&
    isCanonicalSubagentRole(gates.canonicalRole) &&
    (gates.canonicalRole === 'explore' || gates.canonicalRole === 'verifier');
  if (gates.cuModeActive && !canonicalBuiltinReadonly) selected.add(CU_DESKTOP_SKILL_NAME);
  if (gates.resumeCodexAvailable === true && isAgentBuiltinToolEnabled(capabilities, 'bash')) {
    selected.add('resume-codex');
  }
  for (const skillName of gates.disabledSkillNames ?? []) selected.delete(skillName);
  return [...selected];
}

/**
 * One entry per namespace Skill: a Skill appears exactly while its namespace
 * has a tool this Turn can run, so the catalog, the `skill` tool and the tool
 * gate cannot drift apart.
 */
function addNamespaceSkills(
  selected: Set<string>,
  capabilities: ResolvedAgentCapabilities,
  gates: FeatureOwnedSkillGates,
): void {
  for (const namespace of availableBuiltinToolNamespaces({
    mavisEnabled: capabilities.features.mavis,
    desktopToolsAvailable: gates.desktopManageAvailable === true,
    cronToolsAvailable: gates.cronToolsAvailable === true,
    memoryToolsAvailable: gates.memoryToolsAvailable === true,
    coordinator: gates.coordinator === true,
    ...(gates.disabledSkillNames
      ? { disabledSkillNames: gates.disabledSkillNames }
      : {}),
  })) {
    if (COORDINATOR_HIDDEN_NAMESPACES.has(namespace) && gates.coordinator === true) {
      continue;
    }
    const skill = skillForNamespace(namespace);
    if (skill !== undefined) selected.add(skill);
  }
}

function isStandaloneSkillUsable(
  skillName: AgentBuiltinSkillId,
  capabilities: ResolvedAgentCapabilities,
): boolean {
  switch (skillName) {
    case 'code-review':
      return isAgentBuiltinToolEnabled(capabilities, 'read');
    case 'deep-research':
      return (
        hasTools(capabilities, ['read', 'write', 'todowrite']) &&
        (capabilities.features.webSearch ||
          isAgentBuiltinToolEnabled(capabilities, 'web_fetch') ||
          isAgentBuiltinToolEnabled(capabilities, 'bash'))
      );
    case 'deploy-website':
      return hasTools(capabilities, ['read', 'write', 'bash', 'website_deploy']);
    case 'edit-deployed-website':
      return hasTools(capabilities, ['read', 'edit', 'bash', 'website_deploy']);
    case 'docx':
    case 'pdf':
    case 'pptx':
    case 'xlsx':
      return hasTools(capabilities, ['read', 'write', 'bash']);
    case 'init':
    case 'plugin-creator':
    case 'skill-creator':
      return hasTools(capabilities, ['read', 'write', 'bash']);
    case 'lark-tools':
    case 'llm-call':
    case 'mcode-tools-master':
    case 'mavis-doctor':
      return isAgentBuiltinToolEnabled(capabilities, 'bash');
    case 'skill-refiner':
      return hasTools(capabilities, ['read', 'edit']);
    // The space_* tools are on demand and always registered; the Skill needs no built-in tool.
    case 'space':
      return true;
    case 'visual-page':
      return isAgentBuiltinToolEnabled(capabilities, 'write');
    case 'x-link-reader':
      return isAgentBuiltinToolEnabled(capabilities, 'web_fetch');
  }
  return false;
}

function hasTools(
  capabilities: ResolvedAgentCapabilities,
  toolNames: Parameters<typeof isAgentBuiltinToolEnabled>[1][],
): boolean {
  return toolNames.every((toolName) => isAgentBuiltinToolEnabled(capabilities, toolName));
}
