import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { frontMatterValue, installedSkills } from './harness.js';

describe('plugin /commands (D175)', () => {
  afterEach(() => {
    delete process.env.CLAUDE_CONFIG_DIR;
  });

  it('reads front matter values: plain, quoted and folded', () => {
    const text = [
      '---',
      'name: plan-project',
      'description: >',
      '  Interviews you and',
      '  writes the proposal.',
      'title: "Quoted: yes"',
      '---',
      'Body',
    ].join('\n');
    expect(frontMatterValue(text, 'name')).toBe('plan-project');
    expect(frontMatterValue(text, 'description')).toBe('Interviews you and writes the proposal.');
    expect(frontMatterValue(text, 'title')).toBe('Quoted: yes');
    expect(frontMatterValue(text, 'missing')).toBeNull();
    expect(frontMatterValue('No front matter', 'name')).toBeNull();
  });

  it("lists each installed plugin's skills and commands, without running anything", async () => {
    const config = mkdtempSync(join(tmpdir(), 'worklyn-claude-'));
    const plugin = join(config, 'plugins', 'cache', 'kit-market', 'kit', '1.0.0');
    mkdirSync(join(plugin, 'skills', '01-plan'), { recursive: true });
    mkdirSync(join(plugin, 'skills', 'no-skill-file'), { recursive: true });
    mkdirSync(join(plugin, 'commands'), { recursive: true });
    writeFileSync(
      join(plugin, 'skills', '01-plan', 'SKILL.md'),
      '---\nname: 01-plan\ndescription: Plans the project with you.\n---\nSteps',
    );
    writeFileSync(join(plugin, 'commands', 'status.md'), '---\ndescription: Shows status\n---\n');
    writeFileSync(
      join(config, 'plugins', 'installed_plugins.json'),
      JSON.stringify({
        version: 2,
        plugins: {
          'kit@kit-market': [{ installPath: plugin }],
          // Registered but its folder is gone: skipped.
          'gone@kit-market': [{ installPath: join(config, 'missing') }],
        },
      }),
    );
    process.env.CLAUDE_CONFIG_DIR = config;
    expect(await installedSkills()).toEqual([
      { plugin: 'kit@kit-market', name: '01-plan', description: 'Plans the project with you.' },
      { plugin: 'kit@kit-market', name: 'status', description: 'Shows status' },
    ]);
  });

  it('reports nothing without a plugin registry', async () => {
    process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), 'worklyn-claude-'));
    expect(await installedSkills()).toEqual([]);
  });
});
