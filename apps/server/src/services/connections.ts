import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import {
  gitProviderSchema,
  type GitConnectionInput,
  type GitProvider,
  type MyConnections,
} from '@worklyn/shared';
import { HttpError } from '../http/errors.js';
import { audit, nowIso, type Scope } from './context.js';
import type { FlowOAuthCredential } from './flow-oauth.js';
import { GITHUB_WEB, verifyToken, type HostFetch } from './git-hosts.js';
import { githubNoReply } from './github.js';
import type { SecretBox } from './secrets.js';

/** Personal Flow and git connections (D66, D80). One of each per person. */

const providerOf = (raw: string | null): GitProvider =>
  gitProviderSchema.safeParse(raw ?? 'github').data ?? 'github';

export async function getMyConnections(
  scope: Scope,
  /** Your computers online now and their sign-ins (D113), from the worker hub. */
  computers: MyConnections['computers'] = [],
): Promise<MyConnections> {
  const me = scope.actor.id ?? '';
  const [rows, teamFlow, services, mine] = await Promise.all([
    scope.db
      .selectFrom('user_connections')
      .select(['kind', 'provider', 'url', 'account', 'last_error', 'last_sync_at'])
      .where('user_id', '=', me)
      .execute(),
    scope.db
      .selectFrom('integrations')
      .select('kind')
      .where('organization_id', '=', scope.orgId)
      .where('kind', '=', 'flow')
      .executeTakeFirst(),
    // Services that take a sign-in: you may use your own account for your work (D113).
    scope.db
      .selectFrom('connectors')
      .select(['id', 'catalog_id', 'name', 'auth'])
      .where('organization_id', '=', scope.orgId)
      .where('enabled', '=', 1)
      .where('auth', 'in', ['oauth', 'token'])
      .orderBy('name')
      .execute(),
    scope.db
      .selectFrom('connector_accounts')
      .select(['connector_id', 'account', 'last_error', 'updated_at'])
      .where('user_id', '=', me)
      .where('organization_id', '=', scope.orgId)
      .execute(),
  ]);
  const flow = rows.find((r) => r.kind === 'flow');
  const git = rows.find((r) => r.kind === 'github');
  const provider = git ? providerOf(git.provider) : null;
  return {
    flow: {
      connected: Boolean(flow),
      account: flow?.account ?? null,
      url: flow?.url ?? null,
      lastSyncAt: flow?.last_sync_at ?? null,
      lastError: flow?.last_error ?? null,
    },
    git: {
      connected: Boolean(git),
      provider,
      host: provider === 'local' ? null : (git?.url ?? (git ? GITHUB_WEB : null)),
      login: git?.account ?? null,
      lastError: git?.last_error ?? null,
    },
    computers,
    usesFlow: Boolean(teamFlow) || Boolean(flow),
    services: services.map((c) => {
      const own = mine.find((m) => m.connector_id === c.id);
      return {
        id: c.id,
        catalogId: c.catalog_id,
        name: c.name,
        auth: c.auth === 'oauth' ? ('oauth' as const) : ('token' as const),
        mine: own
          ? { account: own.account, lastError: own.last_error, updatedAt: own.updated_at }
          : null,
      };
    }),
  };
}

async function upsert(
  db: Kysely<Database>,
  row: {
    user_id: string;
    organization_id: string;
    kind: 'flow' | 'github';
    provider?: string | null;
    url: string | null;
    account: string | null;
    external_id: string | null;
    secret: string;
  },
) {
  const values = { provider: null, ...row, last_error: null, updated_at: nowIso() };
  await db
    .insertInto('user_connections')
    .values({ ...values, last_sync_at: null })
    .onConflict((oc) =>
      oc.columns(['user_id', 'kind']).doUpdateSet({
        provider: values.provider,
        url: values.url,
        account: values.account,
        external_id: values.external_id,
        secret: values.secret,
        last_error: null,
        updated_at: values.updated_at,
      }),
    )
    .execute();
}

/**
 * Connect a person's git account (D80): a token for GitHub, GitLab or Gitea/Forgejo (checked
 * with the host, stored encrypted), or "my computer's git" (pushes run on their own worker
 * with the git login already on that machine; no token here).
 */
export async function saveGitConnection(
  scope: Scope,
  secrets: SecretBox,
  input: GitConnectionInput,
  fetchFn?: HostFetch,
): Promise<MyConnections> {
  if (input.provider === 'local') {
    await upsert(scope.db, {
      user_id: scope.actor.id!,
      organization_id: scope.orgId,
      kind: 'github',
      provider: 'local',
      url: null,
      account: null,
      external_id: null,
      secret: secrets.seal(''),
    });
    await audit(
      scope,
      'account.git_connected',
      { type: 'user', id: scope.actor.id },
      {
        provider: 'local',
      },
    );
    return getMyConnections(scope);
  }
  const host = input.url ?? GITHUB_WEB;
  let user: { login: string; id: string };
  try {
    user = await verifyToken(input.provider, host, input.token, fetchFn);
  } catch (err) {
    throw new HttpError(400, 'git_rejected', err instanceof Error ? err.message : String(err), [
      { path: 'token', message: 'Check the token and try again' },
    ]);
  }
  await upsert(scope.db, {
    user_id: scope.actor.id!,
    organization_id: scope.orgId,
    kind: 'github',
    provider: input.provider,
    url: host,
    account: user.login,
    external_id: user.id,
    secret: secrets.seal(input.token),
  });
  await audit(
    scope,
    'account.git_connected',
    { type: 'user', id: scope.actor.id },
    {
      provider: input.provider,
      host,
      login: user.login,
    },
  );
  return getMyConnections(scope);
}

export async function saveFlowConnection(
  db: Kysely<Database>,
  secrets: SecretBox,
  input: {
    orgId: string;
    userId: string;
    url: string;
    account: string;
    credential: FlowOAuthCredential;
  },
) {
  await upsert(db, {
    user_id: input.userId,
    organization_id: input.orgId,
    kind: 'flow',
    url: input.url,
    account: input.account,
    external_id: null,
    secret: secrets.seal(JSON.stringify(input.credential)),
  });
}

export async function removeConnection(scope: Scope, kind: 'flow' | 'github') {
  await scope.db
    .deleteFrom('user_connections')
    .where('user_id', '=', scope.actor.id ?? '')
    .where('kind', '=', kind)
    .execute();
  await audit(scope, `account.${kind === 'github' ? 'git' : kind}_disconnected`, {
    type: 'user',
    id: scope.actor.id,
  });
}

/** A person's git account (D80): provider, host and token (null for "my computer's git"). */
export interface GitAccess {
  provider: GitProvider;
  host: string | null;
  login: string | null;
  token: string | null;
}

export async function gitAccessFor(
  db: Kysely<Database>,
  secrets: SecretBox,
  userId: string | null,
): Promise<GitAccess | null> {
  if (!userId) return null;
  const row = await db
    .selectFrom('user_connections')
    .select(['provider', 'url', 'secret', 'account'])
    .where('user_id', '=', userId)
    .where('kind', '=', 'github')
    .executeTakeFirst();
  if (!row) return null;
  const provider = providerOf(row.provider);
  if (provider === 'local') return { provider, host: null, login: null, token: null };
  return {
    provider,
    host: row.url ?? GITHUB_WEB,
    login: row.account,
    token: secrets.open(row.secret),
  };
}

/** Name and email for a "Co-authored-by" trailer: GitHub no-reply when on github.com. */
export async function coAuthorFor(
  db: Kysely<Database>,
  userId: string | null,
): Promise<{ name: string; email: string } | null> {
  if (!userId) return null;
  const user = await db
    .selectFrom('users')
    .leftJoin('user_connections', (join) =>
      join
        .onRef('user_connections.user_id', '=', 'users.id')
        .on('user_connections.kind', '=', 'github'),
    )
    .select([
      'users.name',
      'users.email',
      'user_connections.provider',
      'user_connections.url',
      'user_connections.account',
      'user_connections.external_id',
    ])
    .where('users.id', '=', userId)
    .executeTakeFirst();
  if (!user) return null;
  const onGithubCom =
    providerOf(user.provider) === 'github' && (!user.url || user.url === GITHUB_WEB);
  const email =
    onGithubCom && user.account && user.external_id
      ? githubNoReply(user.account, user.external_id)
      : user.email;
  return { name: user.name, email };
}
