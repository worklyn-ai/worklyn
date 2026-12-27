import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ENGINE_ORDER, type EngineAccount, type EngineId } from '@worklyn/shared';
import { EngineWatch } from './engine-watch.js';
import type { EngineProbe, probeEngines } from './engines.js';

const account = (email: string): EngineAccount => ({
  method: 'subscription',
  email,
  organization: null,
  plan: null,
  defaultModel: null,
});

/** One AI in a file of its own; `answer` is what starting it says. */
function setup() {
  const file = join(mkdtempSync(join(tmpdir(), 'worklyn-watch-')), 'codex.mjs');
  const it = {
    file,
    answer: 'ok' as 'ok' | 'silent' | 'old',
    version: '1.0.0',
    models: ['m1'],
    account: account('dara@example.com') as EngineAccount | null,
    asked: [] as EngineId[][],
  };
  const probe = (async (_commands, ids) => {
    it.asked.push([...ids!]);
    const found: EngineProbe = { installed: [], streamsText: new Set(), tooOld: [] };
    const { existsSync } = await import('node:fs');
    if (!existsSync(file) || it.answer === 'silent') return found;
    if (it.answer === 'old') return { ...found, tooOld: ['codex'] };
    found.installed.push({ id: 'codex', version: it.version, models: it.models });
    found.streamsText.add('codex');
    return found;
  }) as typeof probeEngines;
  const watch = new EngineWatch(
    { codex: [process.execPath, file] },
    new Set<EngineId>(['codex']),
    async () => it.account,
    probe,
  );
  return { it, watch, install: (text: string) => writeFileSync(file, text) };
}

describe('coding AIs while Worklyn runs (D241)', () => {
  it('finds one that is installed later, updated or removed, and asks it only then', async () => {
    const { it: ai, watch, install } = setup();
    let now = 1_000_000_000;
    expect((await watch.look(now)).added).toEqual([]);
    expect(watch.has('codex')).toBe(false);
    // Nothing changed: nothing is started.
    await watch.look((now += 10_000));
    expect(ai.asked).toHaveLength(1);

    install('one');
    expect((await watch.look((now += 10_000))).added.map((e) => e.id)).toEqual(['codex']);
    expect(watch.installed[0]).toMatchObject({ version: '1.0.0', account: ai.account });
    expect(watch.streams('codex')).toBe(true);
    await watch.look((now += 10_000));
    expect(ai.asked).toHaveLength(2);

    ai.version = '1.1.0';
    install('one, updated');
    expect((await watch.look((now += 10_000))).added.map((e) => e.version)).toEqual(['1.1.0']);

    rmSync(ai.file);
    expect((await watch.look(now + 10_000)).removed.map((e) => e.id)).toEqual(['codex']);
    expect(watch.installed).toEqual([]);
  });

  it('keeps one that is there but does not answer for a moment, and asks again', async () => {
    const { it: ai, watch, install } = setup();
    install('one');
    await watch.look(1_000_000);
    ai.answer = 'silent';
    install('one, being updated');
    expect((await watch.look(1_010_000)).removed).toEqual([]);
    expect(watch.has('codex')).toBe(true);
    expect(watch.streams('codex')).toBe(true);
    ai.answer = 'ok';
    ai.version = '2.0.0';
    expect((await watch.look(1_020_000)).added).toEqual([]);
    expect((await watch.look(1_041_000)).added.map((e) => e.version)).toEqual(['2.0.0']);
  });

  it('says once that one is too old, and finds it after its update', async () => {
    const { it: ai, watch, install } = setup();
    ai.answer = 'old';
    install('old');
    expect((await watch.look(1_000_000)).tooOld).toEqual(['codex']);
    expect((await watch.look(1_400_000)).tooOld).toEqual([]);
    ai.answer = 'ok';
    install('newer');
    expect((await watch.look(1_410_000)).added).toHaveLength(1);
  });

  it('asks for the models again after a sign-in', async () => {
    const { it: ai, watch, install } = setup();
    ai.account = null;
    ai.models = [];
    install('one');
    await watch.look(1_000_000);
    expect(await watch.lookAtAccounts()).toBe(false);
    ai.account = account('dara@example.com');
    ai.models = ['m2'];
    expect(await watch.lookAtAccounts()).toBe(true);
    await watch.look(1_010_000);
    expect(watch.installed[0]).toMatchObject({ models: ['m2'], account: ai.account });
  });

  it('uses the same commands object, so the next run starts the newest', () => {
    const { watch } = setup();
    expect(Object.keys(watch.commands).sort()).toEqual([...ENGINE_ORDER].sort());
  });
});
