import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  Conversation,
  ConversationDetail,
  Project,
  ProjectKit,
  ProjectKnowledge,
} from '@worklyn/shared';
import { LiveBus } from './live/bus.js';
import { handleChatSettled } from './services/chat.js';
import {
  approvedKits,
  extractKit,
  kitInstructions,
  kitName,
  kitNote,
  kitOfChat,
} from './services/project-kit.js';
import { projectFileReader } from './services/drawing-assets.js';
import { draftForChat } from './services/request-drafts.js';
import { ServerRepos } from './live/server-repos.js';
import { createTestApp, setupOwnerSession, type TestApp } from './test-utils.js';

const kitAnswer = (color: string, files = ['theme.css']) =>
  `Built with plain CSS.\n\`\`\`worklyn-kit ${JSON.stringify({ title: 'Shop', library: 'Plain CSS', device: 'web', files })}
<style>.k-button{color:${color}}</style>
<svg hidden><symbol id="i-a"><path/></symbol><symbol id="i-b"><path/></symbol></svg>
<main data-screen="Parts"><section data-part="Buttons"><button class="k-button">Save</button></section></main>
\`\`\``;
const draftAnswer = (
  more = '',
  body = '<button class="k-button wide"><svg><use href="#i-a"/></svg>Pay</button>',
) =>
  `Here.\n\`\`\`worklyn-draft {"title":"Pay","device":"web"${more}}\n<style>.wide{width:9px}</style>\n${body}\n\`\`\``;

describe('the UI kit (D254)', () => {
  let t: TestApp;
  let owner: string;
  let shop: Project;
  let dir: string;
  let read: ReturnType<typeof projectFileReader>;

  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...args], {
      cwd: dir,
      stdio: 'ignore',
    });
  const call = (method: string, url: string, payload?: object) =>
    t.app.inject({
      method: method as 'GET',
      url,
      headers: { cookie: owner },
      ...(payload && { payload }),
    });
  const ok = async <T>(method: string, url: string, payload?: object) => {
    const res = await call(method, url, payload);
    expect(res.statusCode, `${url} ${res.body}`).toBeLessThan(300);
    return (res.body ? res.json() : null) as T;
  };
  const kits = async () =>
    (await ok<ProjectKnowledge>('GET', `/api/projects/${shop.id}/knowledge`)).kits;
  async function lastTask(chatId: string) {
    const chat = await ok<ConversationDetail>('GET', `/api/conversations/${chatId}`);
    return chat.messages.at(-1)!.taskId!;
  }
  async function answers(chatId: string, summary: string, status = 'succeeded') {
    const taskId = await lastTask(chatId);
    await t.handle.db
      .updateTable('executions')
      .set({ status: status as 'succeeded', summary })
      .where('task_id', '=', taskId)
      .execute();
    await handleChatSettled(t.handle.db, new LiveBus(), taskId, read);
    return (await ok<ConversationDetail>('GET', `/api/conversations/${chatId}`)).messages.at(-1)!;
  }
  const start = (app = '') => ok<Conversation>('POST', `/api/projects/${shop.id}/kits`, { app });
  async function approved(color: string, app = ''): Promise<ProjectKit> {
    await answers((await start(app)).id, kitAnswer(color));
    const kit = (await kits()).find((k) => k.app === app && !k.approved)!;
    await ok('POST', `/api/projects/${shop.id}/kits/${kit.id}/approve`);
    return kit;
  }
  const html = async (id: string) =>
    (
      await t.handle.db
        .selectFrom('request_drafts')
        .select('html')
        .where('conversation_id', '=', id)
        .orderBy('version', 'desc')
        .executeTakeFirstOrThrow()
    ).html;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'worklyn-kit-'));
    git('init', '--quiet', '-b', 'main');
    writeFileSync(join(dir, 'package.json'), '{}');
    writeFileSync(join(dir, 'theme.css'), ':root { --brand: #1f3bdb; }');
    git('add', '-A');
    execFileSync(
      'git',
      ['-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'init'],
      { cwd: dir, env: { ...process.env, GIT_COMMITTER_DATE: '2026-01-01T10:00:00Z' } },
    );
    t = await createTestApp();
    owner = await setupOwnerSession(t.app);
    read = projectFileReader(
      t.handle.db,
      new ServerRepos(mkdtempSync(join(tmpdir(), 'worklyn-kit-data-'))),
    );
    shop = await ok<Project>('POST', '/api/projects', {
      name: 'Shop',
      repoUrl: pathToFileURL(dir).href,
    });
  });
  afterEach(() => t.close());

  it('takes the kit out of an answer, and says so when it can’t be used', () => {
    const { shown, kit } = extractKit(
      kitAnswer('red', ['a/b (x)/[id].tsx', '../secret', '--output=x', ':(glob)*', 'lib\\t.dart']),
    );
    expect(shown).toBe('Built with plain CSS.');
    expect(kit).toMatchObject({ title: 'Shop', files: ['a/b (x)/[id].tsx', 'lib/t.dart'] });
    const cut = extractKit(kitAnswer('red').replace(/\n```$/, ''));
    expect(cut).toEqual({ shown: 'Built with plain CSS.', kit: null, lost: true });
    expect(extractKit('This project has no screens.').lost).toBe(false);
  });

  it('names no library in particular, and one file for each app', () => {
    expect(kitInstructions('Shop', 'apps/phone')).toContain('`apps/phone`');
    expect(kitName('')).toBe('kit.html');
    expect(kitName('apps/phone')).toBe('kit-apps-phone.html');
    expect(kitNote([])).toBe('');
  });

  it('is used only once someone approved it, and stays in use while a new one is made', async () => {
    const chat = await start();
    expect(chat).toMatchObject({ purpose: 'kit', busy: true });
    // One at a time.
    expect((await call('POST', `/api/projects/${shop.id}/kits`, {})).statusCode).toBe(409);
    const said = await answers(chat.id, kitAnswer('red'));
    expect(said.content).toContain('Look and knowledge');
    expect(said.content).not.toContain('k-button');
    const [first] = await kits();
    expect(first).toMatchObject({ library: 'Plain CSS', approved: null, behind: 0 });
    expect(await approvedKits(t.handle.db, shop.id)).toEqual([]);

    const page = await call('GET', `/api/projects/${shop.id}/kits/${first!.id}`);
    expect(page.body).toContain('data-part="Buttons"');
    expect(page.headers['content-security-policy']).toContain('sandbox');

    await ok('POST', `/api/projects/${shop.id}/kits/${first!.id}/approve`);
    expect((await kits())[0]!.approved?.by).toBeTruthy();

    // A correction in the same chat waits beside it; the AI starts from the newest one.
    await ok('POST', `/api/conversations/${chat.id}/messages`, { content: 'It is blue' });
    expect((await kitOfChat(t.handle.db, await lastTask(chat.id))).files).toHaveLength(1);
    await answers(chat.id, kitAnswer('blue'));
    expect(await kits()).toHaveLength(2);
    expect((await approvedKits(t.handle.db, shop.id))[0]!.html).toContain('red');
    const next = (await kits()).find((k) => !k.approved)!;
    await ok('POST', `/api/projects/${shop.id}/kits/${next.id}/approve`);
    expect(await kits()).toHaveLength(1);
    expect((await approvedKits(t.handle.db, shop.id))[0]!.html).toContain('blue');

    await ok('DELETE', `/api/projects/${shop.id}/kits/${next.id}`);
    expect(await kits()).toEqual([]);
  });

  it('puts the kit’s own styles into each draft, and keeps them from the AI', async () => {
    await approved('red');
    const ask = await ok<Conversation>('POST', '/api/conversations', {
      projectId: shop.id,
      purpose: 'request',
    });
    const say = () =>
      ok('POST', `/api/conversations/${ask.id}/messages`, { content: 'A pay button' });
    await say();
    await answers(ask.id, draftAnswer(',"kit":"1-kit.html"'));
    expect(await html(ask.id)).toMatch(
      /\.wide[\s\S]*<style data-kit>[\s\S]*\.k-button\{color:red\}/,
    );
    // Of its icons, only those the draft shows.
    expect(await html(ask.id)).toContain('<symbol id="i-a">');
    expect(await html(ask.id)).not.toContain('i-b');

    // The next version is drawn without them, and gets the kit of that day.
    await say();
    const file = await draftForChat(t.handle.db, await lastTask(ask.id));
    expect(Buffer.from(file!.data, 'base64').toString()).not.toMatch(/color:red|<symbol|data-kit/);
    await approved('blue');
    await answers(ask.id, draftAnswer());
    expect(await html(ask.id)).toContain('color:blue');

    // A table of rights has nothing to do with it.
    await say();
    await answers(ask.id, draftAnswer('', '<table></table>'));
    expect(await html(ask.id)).not.toContain('data-kit');
  });

  it('lets a draft hide a part of the kit until it is needed', async () => {
    await approved('red');
    const ask = await ok<Conversation>('POST', '/api/conversations', {
      projectId: shop.id,
      purpose: 'request',
    });
    await ok('POST', `/api/conversations/${ask.id}/messages`, { content: 'A done label' });
    const own =
      '<style>/* {x} */.done,.a:has(:checked) .due{display:none;color:lime}.b{color:lime}@media(max-width:9px){.c{gap:1px;display:grid}}</style>';
    await answers(ask.id, draftAnswer('', `${own}<b class="k-button done">Done</b>`));
    const kit = /<style data-kit>([\s\S]*?)<\/style>/.exec(await html(ask.id))![1]!;
    expect(kit).toMatch(
      /color:red\}[\s\S]*\.done,\.a:has\(:checked\) \.due\{display:none\}@media\(max-width:9px\)\{\.c\{display:grid\}\}$/,
    );
    expect(kit).not.toContain('lime');
  });

  it('shows the project’s own logo and font, and no other file of it', async () => {
    writeFileSync(join(dir, 'logo.svg'), '<svg><circle r="7"/></svg>');
    writeFileSync(join(dir, 'round.woff2'), 'a font');
    writeFileSync(join(dir, '.env'), 'KEY=secret');
    git('add', '-A');
    git('commit', '--quiet', '-m', 'logo');
    const answer = kitAnswer('red')
      .replace('<style>', '<style>@font-face{font-family:R;src:url("file:round.woff2")}')
      .replace(
        '<main data-screen="Parts">',
        '<img src="file:logo.svg"><img src="file:.env"><img src="file:../x.svg"><img src="file:theme.css">$&',
      );
    await answers((await start()).id, answer);
    const [kit] = await kits();
    const { html: kept } = await t.handle.db
      .selectFrom('project_kits')
      .select('html')
      .executeTakeFirstOrThrow();
    expect(kept).toMatch(/<img src="asset:[\da-f]{24}"><img src="file:.env">/);
    const page = (await call('GET', `/api/projects/${shop.id}/kits/${kit!.id}`)).body;
    const data = (mime: string, text: string) =>
      `data:${mime};base64,${Buffer.from(text).toString('base64')}`;
    expect(page).toContain(data('image/svg+xml', '<svg><circle r="7"/></svg>'));
    expect(page).toContain(data('font/woff2', 'a font'));
    expect(page).not.toContain(Buffer.from('KEY=secret').toString('base64'));
    expect(await t.handle.db.selectFrom('drawing_assets').select('id').execute()).toHaveLength(2);
  });

  it('keeps the kits of a phone app and a website apart', async () => {
    await approved('red', 'web');
    await approved('blue', 'phone');
    const ask = await ok<Conversation>('POST', '/api/conversations', {
      projectId: shop.id,
      purpose: 'request',
    });
    await ok('POST', `/api/conversations/${ask.id}/messages`, { content: 'Pay' });
    await answers(ask.id, draftAnswer(',"kit":"kit-phone.html"'));
    expect(await html(ask.id)).toContain('color:blue');
    expect(kitNote(await approvedKits(t.handle.db, shop.id))).toContain('kit-web.html');
  });

  it('says when the design changed since, and not when something else did', async () => {
    writeFileSync(join(dir, 'readme.md'), 'words');
    git('add', '-A');
    git('commit', '--quiet', '-m', 'words');
    writeFileSync(join(dir, 'theme.css'), ':root { --brand: #00aa55; }');
    git('commit', '--quiet', '-am', 'green');
    const kit = await approved('red');
    await t.handle.db
      .updateTable('project_kits')
      .set({ created_at: '2026-02-01T10:00:00.000Z' })
      .where('id', '=', kit.id)
      .execute();
    expect((await kits())[0]!.behind).toBe(1);
  });
});
