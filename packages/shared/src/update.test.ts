import { describe, expect, it } from 'vitest';
import { installKind, isNewerVersion, updateSteps } from './update.js';

describe('is a newer Worklyn out? (D188)', () => {
  it('compares x.y.z releases', () => {
    expect(isNewerVersion('0.1.2', '0.1.1')).toBe(true);
    expect(isNewerVersion('0.2.0', '0.1.9')).toBe(true);
    expect(isNewerVersion('1.0.0', '0.9.9')).toBe(true);
    expect(isNewerVersion('0.1.1', '0.1.1')).toBe(false);
    expect(isNewerVersion('0.1.0', '0.1.1')).toBe(false);
    expect(isNewerVersion('0.1.10', '0.1.9')).toBe(true);
  });

  it('counts a pre-release lower, and ignores what is not a version', () => {
    expect(isNewerVersion('0.1.1', '0.1.1-beta.1')).toBe(true);
    expect(isNewerVersion('0.1.1-beta.2', '0.1.1')).toBe(false);
    expect(isNewerVersion('latest', '0.1.1')).toBe(false);
    expect(isNewerVersion('', '0.1.1')).toBe(false);
  });

  it('gives the update command for how it was started', () => {
    expect(
      installKind(
        'C:\\Users\\a\\AppData\\Local\\npm-cache\\_npx\\1f2e\\node_modules\\worklyn\\dist\\index.js',
      ),
    ).toBe('npx');
    expect(installKind('/home/a/.npm/_npx/1f2e/node_modules/worklyn/dist/index.js')).toBe('npx');
    expect(installKind('/usr/lib/node_modules/worklyn/dist/index.js')).toBe('global');
    expect(installKind('D:\\code\\worklyn\\packages\\cli\\dist\\index.js')).toBe('source');
    expect(updateSteps('npx')).toBe('npx worklyn@latest stop, then npx worklyn@latest');
    expect(updateSteps('global')).toContain('npm install -g worklyn@latest');
    expect(updateSteps('source')).toContain('git pull');
    // The Windows app runs a file of its own: never tell its people to use git or npm.
    const inApp = 'C:\\Programs\\Worklyn\\resources\\app\\server\\worklyn.js';
    expect(installKind(inApp, { WORKLYN_DESKTOP: '1' })).toBe('app');
    expect(installKind(inApp, { WORKLYN_DESKTOP: 'store' })).toBe('store');
    expect(installKind('/opt/Worklyn/resources/app', { WORKLYN_DESKTOP: 'linux' })).toBe('linux');
    // In our Docker image, npm would only change a container that is thrown away (D238).
    expect(
      installKind('/usr/local/lib/node_modules/worklyn/dist/index.js', { WORKLYN_DOCKER: '1' }),
    ).toBe('docker');
    expect(updateSteps('docker')).toContain('docker compose pull');
    for (const kind of ['app', 'store', 'linux', 'docker'] as const)
      expect(updateSteps(kind)).not.toMatch(/npm|npx|git pull|pnpm/);
  });
});
