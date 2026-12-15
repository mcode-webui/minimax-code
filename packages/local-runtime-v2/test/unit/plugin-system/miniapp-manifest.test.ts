import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { readOptionalMiniAppContribution } from '../../../src/service/plugin-system/plugin/package/miniapp/reader.js';
import { hostWithholdsMiniApp } from '../../../src/service/plugin-system/plugin/package/miniapp/engines.js';

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function writeTree(root: string, files: Record<string, string>): Promise<void> {
  for (const [relativePath, content] of Object.entries(files)) {
    const target = join(root, relativePath);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
  }
}

/** The smallest package the reader accepts: a process runtime and its two payload roots. */
async function readManifest(miniapp: Record<string, unknown>) {
  const root = await mkdtemp(join(tmpdir(), 'miniapp manifest '));
  roots.push(root);
  await writeTree(root, {
    'package.json': JSON.stringify({
      name: 'miniapp-fixture',
      version: '0.0.0',
      mcode: { schemaVersion: 2, miniApp: './miniapp/miniapp.json' },
    }),
    'miniapp/miniapp.json': JSON.stringify({
      schemaVersion: 1,
      artifacts: { client: ['./miniapp/client'], node: ['./miniapp/node'] },
      runtime: { kind: 'process', entry: './miniapp/node/server.js' },
      surface: { path: '/dashboard' },
      ...miniapp,
    }),
    'miniapp/client/index.html': '<!doctype html>\n',
    'miniapp/node/server.js': 'export {};\n',
  });
  return readOptionalMiniAppContribution(root, []);
}

describe('Mini App manifest compatibility with the shipped generation', () => {
  it('reads a manifest written for the shipped client', async () => {
    const contribution = await readManifest({
      surface: { path: '/dashboard', window: { width: 800, height: 600, alwaysOnTop: true } },
      agentAccess: ['session.run', 'session.read'],
      agentConcurrency: 4,
    });

    expect(contribution).toMatchObject({
      surface: { path: '/dashboard', window: { width: 800, height: 600, alwaysOnTop: true } },
      agentAccess: ['agent.run', 'session.read'],
      agentConcurrency: 4,
    });
  });

  it.each([
    ['a desktop window declaration', { width: 800, height: 600, frame: false }],
    ['a resizable window declaration', { width: 800, height: 600, resizable: true }],
  ])('keeps a valid surface.window on the contribution: %s', async (_label, window) => {
    const contribution = await readManifest({ surface: { path: '/dashboard', window } });

    expect(contribution?.surface).toEqual({ path: '/dashboard', window });
  });

  it.each([
    ['transparent without a frameless declaration', { transparent: true }],
    ['a value of the wrong type', 'window'],
  ])('rejects an invalid surface.window: %s', async (_label, window) => {
    await expect(readManifest({ surface: { path: '/dashboard', window } })).rejects.toMatchObject({
      code: 'MINIAPP_SURFACE_INVALID',
    });
  });

  it('deduplicates agentAccess', async () => {
    const contribution = await readManifest({ agentAccess: ['session.run', 'session.run'] });

    expect(contribution?.agentAccess).toEqual(['agent.run']);
  });

  it('omits both agent keys when the manifest does not declare them', async () => {
    const contribution = await readManifest({});

    expect(contribution).not.toHaveProperty('agentAccess');
    expect(contribution).not.toHaveProperty('agentConcurrency');
  });

  it.each([[['session.observe']], [['session.run', 'session.stop']], ['session.run']])(
    'fails closed for agentAccess %j',
    async (agentAccess) => {
      await expect(readManifest({ agentAccess })).rejects.toMatchObject({
        code: 'MINIAPP_AGENT_ACCESS_INVALID',
      });
    },
  );

  it('accepts session.read as a declared Agent capability', async () => {
    const contribution = await readManifest({ agentAccess: ['session.read'] });

    expect(contribution?.agentAccess).toEqual(['session.read']);
  });

  it.each([[1], [32], [4]])(
    'accepts agentConcurrency %j without agentAccess, where it has no effect',
    async (agentConcurrency) => {
      const contribution = await readManifest({ agentConcurrency });

      expect(contribution?.agentConcurrency).toBe(agentConcurrency);
      expect(contribution).not.toHaveProperty('agentAccess');
    },
  );

  it.each([[0], [33], [4.5], ['4'], [null]])(
    'fails closed for agentConcurrency %j',
    async (agentConcurrency) => {
      await expect(readManifest({ agentConcurrency })).rejects.toMatchObject({
        code: 'MINIAPP_AGENT_CONCURRENCY_INVALID',
      });
    },
  );
});

describe('Mini App manifest allowlist', () => {
  it('fails a manifest with an unknown top-level key, naming the field', async () => {
    await expect(readManifest({ detach: true })).rejects.toMatchObject({
      // A field this build cannot honour is not a schema-version problem: say which field.
      code: 'MINIAPP_MANIFEST_FIELD_UNSUPPORTED',
      message:
        'MINIAPP_MANIFEST_FIELD_UNSUPPORTED: Mini App manifest field(s) not supported by this MCode version: detach. Update MCode or remove the field.',
    });
  });

  it('still reports a non-1 schemaVersion as a schema error', async () => {
    await expect(readManifest({ schemaVersion: 2 })).rejects.toMatchObject({
      code: 'MINIAPP_MANIFEST_SCHEMA_INVALID',
      message: 'MINIAPP_MANIFEST_SCHEMA_INVALID: Mini App manifest must use strict schemaVersion 1',
    });
  });

  it('fails an unknown key beside surface.window', async () => {
    await expect(
      readManifest({ surface: { path: '/dashboard', window: {}, surfaceId: 'app' } }),
    ).rejects.toMatchObject({
      // The message is part of the behaviour: a relaxed predicate must not read as a pass.
      code: 'MINIAPP_SURFACE_INVALID',
      message: 'MINIAPP_SURFACE_INVALID: surface must contain only path and window',
    });
  });
});

describe('Mini App manifest permissions of the shipped generation', () => {
  it('reads deviceAccess, toolAccess and engines', async () => {
    const contribution = await readManifest({
      deviceAccess: ['microphone'],
      toolAccess: ['call'],
      engines: { mcode: '>=3.1.6' },
    });

    expect(contribution).toMatchObject({
      deviceAccess: ['microphone'],
      toolAccess: ['call'],
      engines: { mcode: '>=3.1.6' },
    });
  });

  it('deduplicates a repeated device item', async () => {
    const contribution = await readManifest({ deviceAccess: ['microphone', 'microphone'] });
    expect(contribution?.deviceAccess).toEqual(['microphone']);
  });

  it('omits all three keys when the manifest does not declare them', async () => {
    const contribution = await readManifest({});
    expect(contribution).not.toHaveProperty('deviceAccess');
    expect(contribution).not.toHaveProperty('toolAccess');
    expect(contribution).not.toHaveProperty('engines');
  });

  it('accepts camera and notifications as device items', async () => {
    const contribution = await readManifest({
      deviceAccess: ['microphone', 'camera', 'notifications'],
    });
    expect(contribution?.deviceAccess).toEqual(['microphone', 'camera', 'notifications']);
  });

  it('rejects a device item the client cannot grant', async () => {
    await expect(readManifest({ deviceAccess: ['clipboard'] })).rejects.toMatchObject({
      code: 'MINIAPP_DEVICE_ACCESS_INVALID',
      message:
        'MINIAPP_DEVICE_ACCESS_INVALID: deviceAccess may only contain microphone, camera, notifications',
    });
  });

  it('rejects a tool ability other than call', async () => {
    await expect(readManifest({ toolAccess: ['list'] })).rejects.toMatchObject({
      code: 'MINIAPP_TOOL_ACCESS_INVALID',
      message: 'MINIAPP_TOOL_ACCESS_INVALID: toolAccess may only contain call',
    });
  });

  it('rejects an engines requirement it cannot compare', async () => {
    await expect(readManifest({ engines: { mcode: '^3.1.0' } })).rejects.toMatchObject({
      code: 'MINIAPP_ENGINES_INVALID',
      message: 'MINIAPP_ENGINES_INVALID: engines.mcode must be ">=MAJOR.MINOR.PATCH"',
    });
  });

  it('reads the grouped permissions declaration and translates legacy fields', async () => {
    const grouped = await readManifest({
      permissions: {
        agent: ['run'],
        session: ['read'],
        tool: ['call'],
        device: ['microphone', 'camera', 'notifications'],
        host: ['navigation.read'],
        connector: ['github', 'linear'],
      },
    });
    expect(grouped).toMatchObject({
      agentAccess: ['agent.run', 'session.read'],
      toolAccess: ['call'],
      deviceAccess: ['microphone', 'camera', 'notifications'],
      hostAccess: ['navigation.read'],
      hostConnectorAccess: { providers: ['github', 'linear'] },
    });
  });

  it('rejects permissions mixed with a legacy access field', async () => {
    await expect(
      readManifest({ permissions: { agent: ['run'] }, agentAccess: ['session.run'] }),
    ).rejects.toMatchObject({ code: 'MINIAPP_PERMISSIONS_INVALID' });
  });

  it.each([
    ['an unknown group', { unknown: ['run'] }],
    ['an unknown agent item', { agent: ['execute'] }],
    ['a duplicate item', { device: ['microphone', 'microphone'] }],
    ['a non-array group value', { tool: 'call' }],
  ])('rejects permissions with %s', async (_label, permissions) => {
    await expect(readManifest({ permissions })).rejects.toMatchObject({
      code: 'MINIAPP_PERMISSIONS_INVALID',
    });
  });

  it('reads valid fileHandlers and rejects an unsafe one', async () => {
    const contribution = await readManifest({
      fileHandlers: [{ id: 'model', path: '/viewer', extensions: ['.stl', '.glb'] }],
    });
    expect(contribution?.fileHandlers).toEqual([
      { id: 'model', path: '/viewer', extensions: ['.stl', '.glb'] },
    ]);
    await expect(
      readManifest({
        fileHandlers: [{ id: 'model', path: '//elsewhere.example', extensions: ['.stl'] }],
      }),
    ).rejects.toMatchObject({ code: 'MINIAPP_ROUTE_PATH_INVALID' });
  });
});

describe('the Host releases a Mini App requires', () => {
  // `engines.mcode` is the package's statement about which build it needs. Only a
  // parsable Host release is ever compared: a dev build without a version, or no
  // requirement at all, must never withhold an app.
  it.each([
    ['an older patch of the same line', '3.1.5', '>=3.1.6', true],
    ['the exact release it asked for', '3.1.6', '>=3.1.6', false],
    ['a newer minor', '3.2.0', '>=3.1.6', false],
    ['a newer major', '4.0.0', '>=3.1.6', false],
    ['an older minor regardless of patch', '3.0.9', '>=3.1.6', true],
    ['an older major regardless of minor', '2.9.9', '>=3.1.6', true],
    // A pre-release counts as the release it precedes.
    ['a pre-release of the required release', '3.1.6-beta.1', '>=3.1.6', false],
    ['a pre-release below it', '3.1.6-rc.1', '>=3.1.7', true],
  ] as const)('decides %s', (_label, hostVersion, requirement, withholds) => {
    expect(hostWithholdsMiniApp(hostVersion, requirement)).toBe(withholds);
  });

  it.each([
    ['the package declares no requirement', '3.1.6', undefined],
    ['the Host reports no version', undefined, '>=3.1.6'],
    ['the Host version is not a release', 'dev', '>=3.1.6'],
  ] as const)('never withholds when %s', (_label, hostVersion, requirement) => {
    expect(hostWithholdsMiniApp(hostVersion, requirement)).toBe(false);
  });
});
