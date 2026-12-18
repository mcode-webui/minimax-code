import { resolveAgentCapabilities } from '@mavis/config';
import { describe, expect, it } from 'vitest';

import { resolveFeatureAwareBuiltinSkillNames } from '../../src/agent/feature-owned-skills.js';
import {
  clearLocalBuiltinSkillCacheForTest,
  listLocalBuiltinSkills,
  readLocalBuiltinSkill,
  readLocalBuiltinSkillFile,
} from '../../src/skills/builtin.js';

const mavis = resolveAgentCapabilities({
  features: { mavis: true, delegation: false },
});
const noMavis = resolveAgentCapabilities({
  features: { mavis: false, delegation: false },
});

describe('feature-owned builtin skills', () => {
  it('offers namespace skills only while their own tools are available', () => {
    const active = resolveFeatureAwareBuiltinSkillNames(mavis, {
      cuModeActive: false,
      cronToolsAvailable: true,
    });
    expect(active).toEqual(
      expect.arrayContaining([
        'agent-manage',
        'session-manage',
        'session-dispatch',
        'mcp-manage',
        'cron-manage',
        'mavis',
        'create-agent',
        'skill-management',
        'space',
        'windows-tool-bootstrap',
        'minimax-code-product',
      ]),
    );
    expect(active).not.toContain('memory-manage');
    expect(active).not.toContain('plugin-management');
    expect(active).not.toContain('sidebar-project');
    expect(active).not.toContain('app-manage');

    const withoutCron = resolveFeatureAwareBuiltinSkillNames(mavis, {
      cuModeActive: false,
      cronToolsAvailable: false,
    });
    expect(withoutCron).not.toContain('cron-manage');
  });

  it('drops the mavis-owned skills when the mavis feature is off', () => {
    const names = resolveFeatureAwareBuiltinSkillNames(noMavis, {
      cuModeActive: false,
      cronToolsAvailable: true,
    });
    expect(names).not.toContain('agent-manage');
    expect(names).not.toContain('session-manage');
    expect(names).not.toContain('session-dispatch');
    expect(names).not.toContain('mcp-manage');
    expect(names).not.toContain('cron-manage');
    expect(names).not.toContain('skill-management');
    expect(names).not.toContain('windows-tool-bootstrap');
  });

  it('offers the memory and plugin recommendation skills from their own gates', () => {
    const names = resolveFeatureAwareBuiltinSkillNames(mavis, {
      cuModeActive: false,
      memoryToolsAvailable: true,
      pluginRecommendationAvailable: true,
    });
    expect(names).toContain('memory-manage');
    expect(names).toContain('plugin-management');
  });

  it('offers the desktop namespace skills only while the desktop adapters are registered', () => {
    const active = resolveFeatureAwareBuiltinSkillNames(mavis, {
      cuModeActive: false,
      cronToolsAvailable: true,
      desktopManageAvailable: true,
    });
    expect(active).toEqual(
      expect.arrayContaining([
        'sidebar-project',
        'sidebar-section',
        'sidebar-view',
        'panel-manage',
        'app-manage',
      ]),
    );
  });

  it('offers extension-creator only when the extension tool adapter is present and read/write/edit are available', () => {
    const active = resolveFeatureAwareBuiltinSkillNames(mavis, {
      cuModeActive: false,
      extensionToolsAvailable: true,
    });
    expect(active).toContain('extension-creator');
    const off = resolveFeatureAwareBuiltinSkillNames(mavis, {
      cuModeActive: false,
      extensionToolsAvailable: false,
    });
    expect(off).not.toContain('extension-creator');
    const noTools = resolveFeatureAwareBuiltinSkillNames(
      resolveAgentCapabilities({ tools: ['read'], features: { mavis: false, delegation: false } }),
      { cuModeActive: false, extensionToolsAvailable: true },
    );
    expect(noTools).not.toContain('extension-creator');
  });

  it('removes a disabled builtin skill even when its capability is active', () => {
    const names = resolveFeatureAwareBuiltinSkillNames(mavis, {
      cuModeActive: false,
      cronToolsAvailable: true,
      disabledSkillNames: ['cron-manage'],
    });
    expect(names).not.toContain('cron-manage');
  });

  it('distributes truthful session and IM routing guidance', async () => {
    clearLocalBuiltinSkillCacheForTest();
    const session = await readLocalBuiltinSkill('session-manage');
    expect(session?.content).toContain('session_open');
    expect(session?.content).toContain('session_fork');
    expect(session?.content).not.toContain('not exposed as a conversation tool');
    const im = await readLocalBuiltinSkill('im-routing');
    expect(im?.content).toContain('if it is absent');
    expect(im?.content).toContain('not a route');
    expect(im?.content).toContain('rebinding a channel');
    expect(im?.content).toContain('channel-routes.yaml');
    const mavisSkill = await readLocalBuiltinSkill('mavis');
    const mavisIm = await readLocalBuiltinSkillFile('mavis', 'references/im.md');
    for (const content of [im?.content, mavisSkill?.content, mavisIm]) {
      expect(content).toContain('not a route rules editor');
      expect(content).toContain('channel-routes.yaml');
    }
  });

  it('tells the model to stop when the panel refuses an inactive session', async () => {
    clearLocalBuiltinSkillCacheForTest();
    const panel = await readLocalBuiltinSkill('panel-manage');
    expect(panel?.content).toContain('SESSION_NOT_ACTIVE');
    expect(panel?.content).toContain('stop immediately');
    expect(panel?.content).toContain('app bundle/asar');
    expect(panel?.content).toContain('no agent tool to close');
  });

  it('ships a readable SKILL.md for every newly offered owned skill', async () => {
    clearLocalBuiltinSkillCacheForTest();
    const listed = new Set((await listLocalBuiltinSkills()).map((skill) => skill.name));
    for (const name of [
      'agent-manage',
      'session-manage',
      'session-dispatch',
      'mcp-manage',
      'cron-manage',
      'memory-manage',
      'skill-management',
      'windows-tool-bootstrap',
      'plugin-management',
      'sidebar-project',
      'sidebar-section',
      'sidebar-view',
      'panel-manage',
      'app-manage',
      'space',
      'im-routing',
      'minimax-code-product',
      'extension-creator',
    ]) {
      expect(listed.has(name)).toBe(true);
      const skill = await readLocalBuiltinSkill(name);
      expect(skill?.content).toContain(`name: ${name}`);
      expect(skill?.description.length).toBeGreaterThan(20);
    }
  });
});
