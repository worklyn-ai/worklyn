import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  Conversation,
  ConversationDetail,
  CreatedInvite,
  Goal,
  GoalPage,
  Project,
  ProjectKnowledge,
} from '@worklyn/shared';
import { LiveBus } from './live/bus.js';
import { handleChatSettled } from './services/chat.js';
import { extractStudy, knowledgeBlock, studyInstructions } from './services/project-study.js';
import { createTestApp, sessionCookie, setupOwnerSession, type TestApp } from './test-utils.js';

const BLOCK = (text: string) => `I read it all.\n\`\`\`worklyn-study\n${text}\n\`\`\`\nThat is it.`;

function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'worklyn-know-'));
  // Made before anyone reads it: git tells time in whole seconds.
  const env = { ...process.env, GIT_COMMITTER_DATE: '2026-01-01T10:00:00Z' };
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore', env });
  git('init', '--quiet', '-b', 'main');
  writeFileSync(join(dir, 'package.json'), '{}');
  writeFileSync(join(dir, 'styles.css'), ':root { --brand: #1f3bdb; }');
  writeFileSync(join(dir, 'orders.html'), '<h1>Orders</h1>');
  git('add', '-A');
  git('-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'init');
  return pathToFileURL(dir).href;
}

describe('knowing a project (D248)', () => {
  let t: TestApp;
  let owner: string;
  let shop: Project;

  const call = (method: string, url: string, payload?: object, cookie = owner) =>
    t.app.inject({
      method: method as 'GET',
      url,
      headers: { cookie },
      ...(payload && { payload }),
    });
  const ok = async <T>(method: string, url: string, payload?: object, cookie = owner) => {
    const res = await call(method, url, payload, cookie);
    expect(res.statusCode, `${url} ${res.body}`).toBeLessThan(300);
    return (res.body ? res.json() : null) as T;
  };
  const known = () => ok<ProjectKnowledge>('GET', `/api/projects/${shop.id}/knowledge`);
  /** The AI's answer to the last message of a chat. */
  async function answers(chatId: string, summary: string, status = 'succeeded') {
    const chat = await ok<ConversationDetail>('GET', `/api/conversations/${chatId}`);
    const taskId = chat.messages.at(-1)!.taskId!;
    await t.handle.db
      .updateTable('executions')
      .set({ status: status as 'succeeded', summary })
      .where('task_id', '=', taskId)
      .execute();
    await handleChatSettled(t.handle.db, new LiveBus(), taskId);
    return (await ok<ConversationDetail>('GET', `/api/conversations/${chatId}`)).messages.at(-1)!;
  }

  beforeEach(async () => {
    t = await createTestApp();
    owner = await setupOwnerSession(t.app);
    shop = await ok<Project>('POST', '/api/projects', { name: 'Shop', repoUrl: repo() });
  });
  afterEach(() => t.close());

  it('takes the block out of an answer, also with headings and code words in it', () => {
    expect(extractStudy(BLOCK('## Screens\nOrders uses `Table`.'))).toEqual({
      shown: 'I read it all.\n\n\n## Screens\nOrders uses `Table`.\n\n\nThat is it.',
      study: '## Screens\nOrders uses `Table`.',
    });
    expect(extractStudy('Which part do you mean?').study).toBeNull();
    expect(studyInstructions('Shop')).toContain('```worklyn-study');
  });

  it('an AI reads the project once, and every agent gets what it wrote', async () => {
    expect(await known()).toMatchObject({ study: null, reading: null, brand: null });
    expect(await knowledgeBlock(t.handle.db, shop.id)).toBe('');

    const chat = await ok<Conversation>('POST', `/api/projects/${shop.id}/study`);
    expect(chat).toMatchObject({ purpose: 'study', busy: true });
    expect((await known()).reading).toMatchObject({ conversationId: chat.id, busy: true });
    // One at a time.
    expect((await call('POST', `/api/projects/${shop.id}/study`)).statusCode).toBe(409);

    const said = await answers(chat.id, BLOCK('## What it is\nA shop for socks.'));
    expect(said.content).toContain('A shop for socks.');
    expect(said.content).not.toContain('```');
    const after = await known();
    expect(after.study).toMatchObject({ text: '## What it is\nA shop for socks.', behind: 0 });
    expect(after.reading).toMatchObject({ busy: false, error: null });
    expect(await knowledgeBlock(t.handle.db, shop.id)).toContain(
      '### What it is\nA shop for socks.',
    );

    // A question in that chat changes nothing; a correction does.
    await ok('POST', `/api/conversations/${chat.id}/messages`, { content: 'Why socks?' });
    await answers(chat.id, 'Because the README says so.');
    expect((await known()).study?.text).toContain('socks');
    await ok('POST', `/api/conversations/${chat.id}/messages`, { content: 'It is hats' });
    await answers(chat.id, BLOCK('A shop for hats.'));
    expect((await known()).study?.text).toBe('A shop for hats.');

    // By hand; empty forgets it.
    await ok('PUT', `/api/projects/${shop.id}/study`, { text: 'Hats and gloves.' });
    expect((await known()).study?.text).toBe('Hats and gloves.');
    await ok('PUT', `/api/projects/${shop.id}/study`, { text: ' ' });
    expect((await known()).study).toBeNull();
  });

  it('keeps what it knew when a later reading fails', async () => {
    const chat = await ok<Conversation>('POST', `/api/projects/${shop.id}/study`);
    await answers(chat.id, BLOCK('Socks.'));
    const again = await ok<Conversation>('POST', `/api/projects/${shop.id}/study`);
    await answers(again.id, '', 'failed');
    const { study, reading } = await known();
    expect(study?.text).toBe('Socks.');
    expect(reading).toMatchObject({ conversationId: again.id, busy: false });
    expect(reading?.error).toBeTruthy();
  });

  it('keeps a short brand guide that decides for new work', async () => {
    const brand = {
      colors: [{ name: 'Main', value: '#1F3BDB' }],
      font: 'Inter',
      corners: 'soft',
      rules: 'One main button per screen.',
    };
    const saved = await ok<Project>('PATCH', `/api/projects/${shop.id}`, { brand });
    expect(saved.brand?.colors[0]?.value).toBe('#1f3bdb');
    // Changing something else leaves it alone.
    await ok('PATCH', `/api/projects/${shop.id}`, { description: 'Socks' });
    const text = await knowledgeBlock(t.handle.db, shop.id);
    expect(text).toContain('## Brand guide');
    expect(text).toContain('Main #1f3bdb');
    expect(text).toContain('slightly rounded');
    expect(text).toContain('One main button per screen.');
    const bad = { brand: { colors: [{ name: 'Main', value: 'blue' }] } };
    expect((await call('PATCH', `/api/projects/${shop.id}`, bad)).statusCode).toBe(400);
    const empty = { brand: { colors: [], font: '', corners: null, rules: '' } };
    expect((await ok<Project>('PATCH', `/api/projects/${shop.id}`, empty)).brand).toBeNull();
  });

  it('finds the look in the files, without an AI', async () => {
    const { look } = await known();
    expect(look.files).toBe(3);
    expect(look.apps).toEqual([
      expect.objectContaining({
        colors: [{ name: 'brand', value: '#1f3bdb' }],
        screens: ['orders'],
      }),
    ]);
  });

  it('is for the team: Business people can’t start or change it, and chats can’t pose as it', async () => {
    const { token } = await ok<CreatedInvite>('POST', '/api/team/invites', { role: 'business' });
    const res = await t.app.inject({
      method: 'POST',
      url: `/api/invites/${token}/accept`,
      payload: { name: 'Mina', email: 'mina@example.com', password: 'correct horse battery' },
    });
    const mina = sessionCookie(res);
    const url = `/api/projects/${shop.id}`;
    expect((await call('GET', `${url}/knowledge`, undefined, mina)).statusCode).toBe(403);
    expect((await call('POST', `${url}/study`, {}, mina)).statusCode).toBe(403);
    expect((await call('PUT', `${url}/study`, { text: 'x' }, mina)).statusCode).toBe(403);
    const posing = { projectId: shop.id, purpose: 'study' };
    expect((await call('POST', '/api/conversations', posing)).statusCode).toBe(400);
  });

  it('pages goals, so older ones stay in reach', async () => {
    for (let i = 1; i <= 12; i++) {
      await ok<Goal>('POST', '/api/goals', { projectId: shop.id, title: `G${i}`, prompt: 'x' });
    }
    const first = await ok<GoalPage>('GET', '/api/goals/page?limit=10');
    const second = await ok<GoalPage>('GET', '/api/goals/page?limit=10&offset=10');
    expect([first.total, first.items.length, second.items.length]).toEqual([12, 10, 2]);
    expect(new Set([...first.items, ...second.items].map((g) => g.id)).size).toBe(12);
    const other = await ok<GoalPage>('GET', '/api/goals/page?projectId=nope');
    expect(other).toEqual({ items: [], total: 0 });
  });
});
