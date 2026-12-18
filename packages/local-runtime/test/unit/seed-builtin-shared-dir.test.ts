import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { seedBuiltinSkills } from '../../src/skills/seed-builtin.js';

const roots: string[] = [];
function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'seed-shared-'));
  roots.push(dir);
  return dir;
}
function skill(dir: string, name: string, body: string): void {
  mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: d\n---\n${body}\n`);
}
afterEach(() => {
  for (const r of roots.splice(0)) {
    try { chmodSync(r, 0o755); } catch { /* ignore */ }
    rmSync(r, { recursive: true, force: true });
  }
});

describe('seedBuiltinSkills on a shared dest dir', () => {
  it('refreshes owned skills without deleting foreign skills or files', () => {
    const src = tmp();
    const dest = join(tmp(), '.builtin-skills');
    skill(dest, 'mavis', 'desktop');
    skill(dest, 'create-agent', 'desktop');
    writeFileSync(join(dest, 'agent.md'), 'user');
    skill(dest, 'cli-skill', 'stale');
    skill(src, 'cli-skill', 'v1');

    seedBuiltinSkills({ builtinSkillsDir: dest, sourceDirs: [src] });
    expect(readFileSync(join(dest, 'cli-skill', 'SKILL.md'), 'utf8')).toContain('v1');

    skill(src, 'cli-skill', 'v2');
    seedBuiltinSkills({ builtinSkillsDir: dest, sourceDirs: [src] });
    expect(readFileSync(join(dest, 'cli-skill', 'SKILL.md'), 'utf8')).toContain('v2');

    expect(existsSync(join(dest, 'mavis', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(dest, 'create-agent', 'SKILL.md'))).toBe(true);
    expect(readFileSync(join(dest, 'agent.md'), 'utf8')).toBe('user');
  });

  it('prunes an owned skill dir after it disappears from the bundled source', () => {
    const src = tmp();
    const dest = join(tmp(), '.builtin-skills');
    skill(src, 'kept-skill', 'v1');
    skill(src, 'removed-skill', 'v1');
    skill(dest, 'user-skill', 'mine');
    writeFileSync(join(dest, 'notes.txt'), 'user');

    seedBuiltinSkills({ builtinSkillsDir: dest, sourceDirs: [src] });
    expect(existsSync(join(dest, 'kept-skill', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(dest, 'removed-skill', 'SKILL.md'))).toBe(true);

    rmSync(join(src, 'removed-skill'), { recursive: true, force: true });
    seedBuiltinSkills({ builtinSkillsDir: dest, sourceDirs: [src] });

    expect(existsSync(join(dest, 'removed-skill'))).toBe(false);
    expect(existsSync(join(dest, 'kept-skill', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(dest, 'user-skill', 'SKILL.md'))).toBe(true);
    expect(readFileSync(join(dest, 'notes.txt'), 'utf8')).toBe('user');
    const manifest = JSON.parse(readFileSync(join(dest, '.seed-owned.json'), 'utf8')) as {
      skills: string[];
    };
    expect(manifest.skills).toEqual(['kept-skill']);
  });

  it('prunes the legacy im-routing install without touching foreign dirs', () => {
    const src = tmp();
    const dest = join(tmp(), '.builtin-skills');
    skill(src, 'kept-skill', 'v1');
    skill(dest, 'im-routing', 'legacy builtin');
    skill(dest, 'user-skill', 'mine');

    seedBuiltinSkills({ builtinSkillsDir: dest, sourceDirs: [src] });

    expect(existsSync(join(dest, 'im-routing'))).toBe(false);
    expect(existsSync(join(dest, 'kept-skill', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(dest, 'user-skill', 'SKILL.md'))).toBe(true);
  });

  it('keeps a disabled but still bundled skill dir', () => {
    const src = tmp();
    const dest = join(tmp(), '.builtin-skills');
    skill(src, 'kept-skill', 'v1');
    skill(src, 'disabled-skill', 'v1');

    seedBuiltinSkills({ builtinSkillsDir: dest, sourceDirs: [src] });
    expect(existsSync(join(dest, 'disabled-skill', 'SKILL.md'))).toBe(true);

    seedBuiltinSkills({
      builtinSkillsDir: dest,
      sourceDirs: [src],
      isSkillEnabled: (name) => name !== 'disabled-skill',
    });

    expect(existsSync(join(dest, 'disabled-skill', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(dest, 'kept-skill', 'SKILL.md'))).toBe(true);
  });

  it('ignores unsafe or unknown names in the ownership manifest', () => {
    const src = tmp();
    const root = tmp();
    const dest = join(root, '.builtin-skills');
    const outside = join(root, 'outside');
    skill(src, 'kept-skill', 'v1');
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, 'SKILL.md'), 'mine');
    mkdirSync(dest, { recursive: true });
    writeFileSync(
      join(dest, '.seed-owned.json'),
      JSON.stringify({ schemaVersion: 1, skills: ['../outside', 'user-skill'] }),
    );
    skill(dest, 'user-skill', 'mine');

    seedBuiltinSkills({ builtinSkillsDir: dest, sourceDirs: [src] });

    expect(existsSync(join(outside, 'SKILL.md'))).toBe(true);
    // The manifest is the ownership record: a name it lists is pruned when
    // absent from the bundled source, but path traversal can never escape.
    expect(existsSync(join(dest, 'user-skill'))).toBe(false);
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'does not throw when the dest dir is not writable (EACCES/EPERM)',
    () => {
      const src = tmp();
      const dest = join(tmp(), '.builtin-skills');
      skill(src, 'cli-skill', 'v1');
      skill(dest, 'mavis', 'desktop');
      skill(dest, 'cli-skill', 'old');
      chmodSync(dest, 0o555);
      expect(() => seedBuiltinSkills({ builtinSkillsDir: dest, sourceDirs: [src] })).not.toThrow();
      chmodSync(dest, 0o755);
      expect(existsSync(join(dest, 'mavis', 'SKILL.md'))).toBe(true);
    },
  );
});
