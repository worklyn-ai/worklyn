/**
 * Who each coding AI on this machine is signed in as (D97), read from the AI's own config files
 * so its owner can see which account their work uses. Only labels leave this file: an email,
 * an organization, a plan and the default model. Tokens are never read into the result, and
 * anything missing or unreadable is simply left out.
 */
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { EngineAccount, EngineId } from '@worklyn/shared';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max = 200): string | null =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;

async function readJson(path: string): Promise<Obj | null> {
  try {
    const raw = await readFile(path, 'utf8');
    try {
      const parsed: unknown = JSON.parse(raw);
      return isObj(parsed) ? parsed : null;
    } catch {
      // Gemini CLI allows comments in settings.json.
      const parsed: unknown = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, ''));
      return isObj(parsed) ? parsed : null;
    }
  } catch {
    return null;
  }
}

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

/** "max" → "Max", "chatgpt_plus" → "Plus". */
function planName(raw: unknown): string | null {
  const t = text(raw, 60)
    ?.replace(/^(chatgpt|claude)[_-]?/i, '')
    .replace(/[_-]+/g, ' ');
  if (!t || /^(none|unknown)$/i.test(t)) return null;
  return t.replace(/\b\w/g, (c) => c.toUpperCase());
}

/** The claims of a JWT, without checking it: only for display. */
function jwtClaims(token: unknown): Obj | null {
  if (typeof token !== 'string') return null;
  const part = token.split('.')[1];
  if (!part) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return isObj(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const empty = (): EngineAccount => ({
  method: null,
  email: null,
  organization: null,
  plan: null,
  defaultModel: null,
});

async function claudeAccount(env: NodeJS.ProcessEnv, home: string): Promise<EngineAccount> {
  const account = empty();
  const dir = text(env.CLAUDE_CONFIG_DIR);
  const config = await readJson(dir ? join(dir, '.claude.json') : join(home, '.claude.json'));
  const settingsDir = dir ?? join(home, '.claude');
  const oauth = isObj(config?.oauthAccount) ? config.oauthAccount : null;
  if (env.CLAUDE_CODE_USE_BEDROCK || env.CLAUDE_CODE_USE_VERTEX) {
    account.method = 'cloud';
    account.organization = env.CLAUDE_CODE_USE_BEDROCK ? 'Amazon Bedrock' : 'Google Vertex AI';
  } else if (oauth) {
    account.method = 'subscription';
    account.email = text(oauth.emailAddress);
    account.organization = text(oauth.organizationName);
    // Only the plan's name is taken from the credentials file.
    const creds = await readJson(join(settingsDir, '.credentials.json'));
    const ai = isObj(creds?.claudeAiOauth) ? creds.claudeAiOauth : null;
    account.plan = planName(ai?.subscriptionType);
  } else if (env.ANTHROPIC_API_KEY) {
    account.method = 'api-key';
  }
  const settings = await readJson(join(settingsDir, 'settings.json'));
  account.defaultModel = text(env.ANTHROPIC_MODEL, 100) ?? text(settings?.model, 100);
  return account;
}

async function codexAccount(env: NodeJS.ProcessEnv, home: string): Promise<EngineAccount> {
  const account = empty();
  const dir = text(env.CODEX_HOME) ?? join(home, '.codex');
  const auth = await readJson(join(dir, 'auth.json'));
  const tokens = isObj(auth?.tokens) ? auth.tokens : null;
  const claims = jwtClaims(tokens?.id_token);
  if (claims) {
    account.method = 'subscription';
    account.email = text(claims.email);
    const openai = isObj(claims['https://api.openai.com/auth'])
      ? claims['https://api.openai.com/auth']
      : null;
    account.plan = planName(openai?.chatgpt_plan_type);
  } else if (text(auth?.OPENAI_API_KEY) || env.OPENAI_API_KEY) {
    account.method = 'api-key';
  }
  // `model = "…"` before the first [section] of config.toml.
  const toml = (await readText(join(dir, 'config.toml')))?.split(/^\s*\[/m)[0] ?? '';
  account.defaultModel = text(toml.match(/^\s*model\s*=\s*["']([^"']+)["']/m)?.[1], 100);
  return account;
}

async function geminiAccount(env: NodeJS.ProcessEnv, home: string): Promise<EngineAccount> {
  const account = empty();
  const dir = join(text(env.GEMINI_CLI_HOME) ?? home, '.gemini');
  const settings = await readJson(join(dir, 'settings.json'));
  const security = isObj(settings?.security) ? settings.security : null;
  const auth = isObj(security?.auth) ? security.auth : null;
  const selected = text(auth?.selectedType) ?? text(settings?.selectedAuthType);
  const google = await readJson(join(dir, 'google_accounts.json'));
  if (selected === 'vertex-ai' || env.GOOGLE_GENAI_USE_VERTEXAI === 'true') {
    account.method = 'cloud';
    account.organization = 'Google Vertex AI';
  } else if (selected === 'gemini-api-key' || (!selected && env.GEMINI_API_KEY)) {
    account.method = 'api-key';
  } else if (text(google?.active)) {
    account.method = 'subscription';
    account.email = text(google?.active);
  }
  const model = isObj(settings?.model) ? settings.model.name : settings?.model;
  account.defaultModel = text(env.GEMINI_MODEL, 100) ?? text(model, 100);
  return account;
}

/** Who the AI is signed in as on this machine, or null when nothing is known. */
export async function readEngineAccount(
  engine: EngineId,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): Promise<EngineAccount | null> {
  // OpenCode can be signed in to many providers at once; Antigravity and Copilot keep their
  // account in the system's keychain: nothing to show.
  if (engine === 'opencode' || engine === 'antigravity' || engine === 'copilot') return null;
  try {
    const account =
      engine === 'codex'
        ? await codexAccount(env, home)
        : engine === 'gemini'
          ? await geminiAccount(env, home)
          : await claudeAccount(env, home);
    return Object.values(account).some((v) => v !== null) ? account : null;
  } catch {
    return null;
  }
}
