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
  });

  it('states this host has no IM route management and forbids probing while separating account binding from route rules', async () => {
    clearLocalBuiltinSkillCacheForTest();
    const im = await readLocalBuiltinSkill('im-routing');
    const mavisSkill = await readLocalBuiltinSkill('mavis');
    const mavisIm = await readLocalBuiltinSkillFile('mavis', 'references/im.md');
    expect(im?.content).toBeTruthy();
    expect(mavisSkill?.content).toBeTruthy();
    expect(mavisIm).toBeTruthy();

    for (const raw of [im!.content, mavisSkill!.content, mavisIm!]) {
      const content = raw.replace(/\s+/g, ' ');

      // 路由规则是按条件选 Agent 的规则；账号绑定只是把账号绑到某个 Agent，做不了条件路由。
      expect(content).toContain('conditional routing');
      expect(content).toContain('Account binding is different from route rules');
      expect(content).toContain('any host or interface (Desktop and WebUI included)');
      expect(content).toContain('it is not a route rules editor');
      expect(content).toContain('cannot route conditionally by chat, sender, or priority');

      // 任何宿主（含 Desktop 与 WebUI）上的绑定操作都只是绑定，不是路由规则。
      for (const operation of ['connect', 'disconnect', 'unbind', 'reconnect', 'rebind']) {
        expect(content).toContain(operation);
      }

      // 无 mavis im 时不得把绑定操作当作路由规则的替代路径、推荐路径、内置路径或 workaround。
      expect(content).toContain('this host cannot edit route rules');
      expect(content).toContain(
        'alternative to editing route rules, a recommended path, a built-in path, or a workaround',
      );

      // 绑定不会改写路由规则文件，也不会改变规则归属。
      expect(content).toContain('channel-routes.yaml');
      expect(content).toContain('ownership');

      // 只有用户明确要求改绑 Agent 时才给绑定步骤，并点明这是绑定而非路由。
      expect(content).toContain('explicitly asks to change which Agent');

      // 开宗明义写死本发行版不提供 mavis CLI / im 子命令 / 路由规则 agent 工具。
      expect(content).toContain('do not ship a `mavis` CLI');
      expect(content).toContain('no `im` subcommand');
      expect(content).toContain('expose no agent tool for route rules');
      expect(content).toContain('has no `im` group');

      // 禁止探测：不跑 bash 探测、不搜 PATH / npm 全局 / 安装目录，直接报告不可用并停止。
      expect(content).toContain('Do not probe');
      expect(content).toContain('do not search PATH, npm global bins, or installation directories');
      expect(content).toContain('report that IM route rule editing is unavailable and stop');
      expect(content).not.toContain('command -v');
      expect(content).not.toContain('Check that the command is present');
      expect(content).not.toContain('which mavis');

      // 遇到路由规则请求时的收口行为模板：一次能力判断，不探测，不改文件，结束回合。
      expect(content).toContain('handled in one pass without probing');
      expect(content).toContain('give one capability judgment');
      expect(content).toContain('do not hand-edit `channel-routes.yaml`, and end the turn');
      expect(content).toContain('Do not propose installing a CLI or using another host');
      expect(content).toContain('Do not hand-edit `channel-routes.yaml` or change routing another way');

      // 不再要求出现可执行的 mavis im 示例；文档里不得有诱导逐条执行的命令样例。
      expect(content).not.toMatch(/mavis im (route|status|defaults)/);
      expect(content).not.toContain('mavis im route add');

      // 能力事实写死：禁止任何形式的自查（文档、配置、源码、端口/API、安装目录、命令存在性）。
      expect(content).toContain('must not be self-verified in any form');
      expect(content).toContain('do not test whether any command exists');
      expect(content).toContain('read reference or product documentation');
      expect(content).toContain('search or read configuration files');
      expect(content).toContain('search or read repository source code');
      expect(content).toContain('do not probe local ports, processes, sockets, or HTTP APIs');
      expect(content).toContain('do not fetch external or official documentation');
      expect(content).toContain('Do not run any shell command or use read, glob, grep, or another skill');

      // 文档中不得出现会诱导模型去自查的具体文件名/命令/路径。
      for (const forbidden of [
        'route-api.ts',
        'channel-route.ts',
        'channel-route-resolver.ts',
        'curl',
        'command -v',
        'web_fetch',
        '~/.minimax/bin',
        'mcode --help',
        'mcode --version',
        'ls ~/.minimax/bin',
      ]) {
        expect(content).not.toContain(forbidden);
      }

      // 唯一允许的例外：用户直接问规则条数/内容时可读一次 channel-routes.yaml，且不得反推编辑入口。
      expect(content).toContain('Only one exception is allowed');
      expect(content).toContain('you may read `channel-routes.yaml` once to answer');
      expect(content).toContain('Never use that read result to infer whether an editing entry point exists');

      // 收口模板：首个工具调用只能是加载 im-routing 本身，之后不得再调用任何工具。
      expect(content).toContain('the first tool call may only be loading the `im-routing` skill itself');
      expect(content).toContain('call no other tool (including read, glob, grep, bash, a web-fetch tool, or another skill)');
      expect(content).toContain('output one fixed-structure answer, and end the turn');

      // 不得主动提出换宿主/换环境/装 CLI/mcode；只有用户明确问别的宿主时才回答并等确认。
      expect(content).toContain('Do not propose switching hosts, switching environments, installing a CLI, or installing `mcode`');
      expect(content).toContain('Only when the user explicitly asks how another host does this may you answer');
      expect(content).toContain('waiting for the user to confirm');

      // 旧口径把约束只绑在 WebUI 界面上，导致模型改推 Desktop 的绑定操作。
      expect(content).not.toContain('WebUI IM connection binding');
      expect(content).not.toContain('WebUI distribution provides only');
    }

    // 收口模板必须在 im-routing/SKILL.md 靠前位置（先于账号绑定说明）。
    const imNormalized = im!.content.replace(/\s+/g, ' ');
    expect(imNormalized.indexOf('Closing template for a route-rule request')).toBeGreaterThan(-1);
    expect(imNormalized.indexOf('Closing template for a route-rule request')).toBeLessThan(
      imNormalized.indexOf('Account binding is different from route rules'),
    );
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
