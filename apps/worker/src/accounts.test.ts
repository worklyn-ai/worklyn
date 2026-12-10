import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readEngineAccount } from './accounts.js';

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'worklyn-accounts-'));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

async function put(path: string, content: unknown) {
  const full = join(home, path);
  await mkdir(join(full, '..'), { recursive: true });
  await writeFile(full, typeof content === 'string' ? content : JSON.stringify(content));
}

const jwt = (claims: object) =>
  `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;

describe('readEngineAccount (D97)', () => {
  it('Claude Code: email, organization, plan and default model, never a token', async () => {
    await put('.claude.json', {
      oauthAccount: { emailAddress: 'dev@example.test', organizationName: 'Acme' },
    });
    await put('.claude/.credentials.json', {
      claudeAiOauth: { accessToken: 'sk-ant-secret', subscriptionType: 'max' },
    });
    await put('.claude/settings.json', { model: 'opus' });
    const account = await readEngineAccount('claude', {}, home);
    expect(account).toEqual({
      method: 'subscription',
      email: 'dev@example.test',
      organization: 'Acme',
      plan: 'Max',
      defaultModel: 'opus',
    });
    expect(JSON.stringify(account)).not.toContain('secret');
  });

  it('Codex: the ChatGPT sign-in from its id token, and the model from config.toml', async () => {
    await put('.codex/auth.json', {
      tokens: {
        id_token: jwt({
          email: 'dev@example.test',
          'https://api.openai.com/auth': { chatgpt_plan_type: 'plus' },
        }),
        access_token: 'secret',
      },
    });
    await put('.codex/config.toml', 'model = "gpt-6.2-sol"\n\n[mcp_servers.x]\nmodel = "other"\n');
    expect(await readEngineAccount('codex', {}, home)).toEqual({
      method: 'subscription',
      email: 'dev@example.test',
      organization: null,
      plan: 'Plus',
      defaultModel: 'gpt-6.2-sol',
    });
  });

  it('Gemini CLI: the active Google account, with comments in settings.json', async () => {
    await put('.gemini/google_accounts.json', { active: 'dev@gmail.test', old: [] });
    await put(
      '.gemini/settings.json',
      '{\n  // mine\n  "security": { "auth": { "selectedType": "oauth-personal" } },\n  "model": { "name": "gemini-flash" }\n}',
    );
    expect(await readEngineAccount('gemini', {}, home)).toMatchObject({
      method: 'subscription',
      email: 'dev@gmail.test',
      defaultModel: 'gemini-flash',
    });
  });

  it('API keys and cloud providers say so without an email', async () => {
    expect(await readEngineAccount('claude', { ANTHROPIC_API_KEY: 'x' }, home)).toMatchObject({
      method: 'api-key',
      email: null,
    });
    expect(await readEngineAccount('gemini', { GEMINI_API_KEY: 'x' }, home)).toMatchObject({
      method: 'api-key',
    });
    expect(await readEngineAccount('claude', { CLAUDE_CODE_USE_BEDROCK: '1' }, home)).toMatchObject(
      { method: 'cloud', organization: 'Amazon Bedrock' },
    );
  });

  it('nothing known: null', async () => {
    expect(await readEngineAccount('codex', {}, home)).toBeNull();
    await put('.codex/auth.json', 'not json');
    expect(await readEngineAccount('codex', {}, home)).toBeNull();
  });
});
