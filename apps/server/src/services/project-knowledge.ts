import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import type {
  AiChoice,
  AppLook,
  Conversation,
  DraftDevice,
  KitStartInput,
  ProjectKit,
  ProjectKnowledge,
} from '@worklyn/shared';
import { git, projectLook } from '@worklyn/worker';
import { HttpError, notFound } from '../http/errors.js';
import type { LiveBus } from '../live/bus.js';
import type { ServerRepos } from '../live/server-repos.js';
import { createConversation, sendMessage } from './chat.js';
import { audit, nowIso, type Scope } from './context.js';
import { withAssets } from './drawing-assets.js';
import { getProject } from './projects.js';

/* Starting the reading of a project, and what is known about it (D248). */

const ASK =
  'Read the whole project and write down what everyone who works on it should know: what it is, its screens, how they are built, its words and its rules.';

/** An AI reads the project, in a chat of the person who asked, so it can be followed and corrected. */
export async function startStudy(
  scope: Scope,
  bus: LiveBus,
  projectId: string,
  ai?: AiChoice,
): Promise<Conversation> {
  const project = await getProject(scope, projectId);
  if (project.referenceOnly) {
    throw new HttpError(409, 'invalid_state', 'This project is only read by other projects');
  }
  if ((await lastReading(scope.db, projectId))?.busy) {
    throw new HttpError(409, 'conflict', 'An AI is reading this project already');
  }
  const chat = await createConversation(scope, { projectId, taskId: null, purpose: 'study' });
  const sent = await sendMessage(scope, bus, chat.id, {
    content: ASK,
    mode: 'ask',
    role: 'manager',
    ...(ai?.engine && { ai }),
  });
  await audit(scope, 'project.study_started', { type: 'project', id: projectId });
  return sent.conversation;
}

/* ---------- The UI kit (D254) ---------- */

/** An AI draws an app's real elements, in a chat of the person who asked. */
export async function startKit(
  scope: Scope,
  bus: LiveBus,
  projectId: string,
  input: KitStartInput,
): Promise<Conversation> {
  const project = await getProject(scope, projectId);
  if (project.referenceOnly) {
    throw new HttpError(409, 'invalid_state', 'This project is only read by other projects');
  }
  const app = input.app ?? '';
  if ((await kitChats(scope.db, projectId)).some((c) => c.app === app && c.busy)) {
    throw new HttpError(409, 'conflict', 'An AI is making this kit already');
  }
  const pictures = input.attachmentIds ?? [];
  const chat = await createConversation(scope, { projectId, taskId: null, purpose: 'kit' });
  await scope.db
    .updateTable('conversations')
    .set({ kit_app: app, ...(app && { title: `The UI kit of ${app}`.slice(0, 120) }) })
    .where('id', '=', chat.id)
    .execute();
  const sent = await sendMessage(scope, bus, chat.id, {
    content: `Make the UI kit${app ? ` of ${app}` : ''}: the real buttons, inputs, tables and the rest, as they look today.${pictures.length ? ' The screenshots show the real app.' : ''}`,
    mode: 'ask',
    role: 'manager',
    attachmentIds: pictures,
    ...(input.ai?.engine && { ai: input.ai }),
  });
  await audit(scope, 'project.kit_started', { type: 'project', id: projectId });
  return sent.conversation;
}

async function kitOf(scope: Scope, projectId: string, id: string) {
  await getProject(scope, projectId);
  const kit = await scope.db
    .selectFrom('project_kits')
    .select(['id', 'app', 'title', 'html'])
    .where('id', '=', id)
    .where('project_id', '=', projectId)
    .where('organization_id', '=', scope.orgId)
    .executeTakeFirst();
  if (!kit) throw notFound('Kit');
  return kit;
}

/** The kit as it is shown, with the project's own logo and fonts. */
export async function openKit(scope: Scope, projectId: string, id: string) {
  const kit = await kitOf(scope, projectId, id);
  return { title: kit.title, html: await withAssets(scope.db, scope.orgId, kit.html) };
}

/** Someone compared it with the real app: from now on drafts are made from it. */
export async function approveKit(scope: Scope, projectId: string, id: string): Promise<void> {
  const kit = await kitOf(scope, projectId, id);
  await scope.db.transaction().execute(async (trx) => {
    await trx
      .deleteFrom('project_kits')
      .where('project_id', '=', projectId)
      .where('app', '=', kit.app)
      .where('approved_at', 'is not', null)
      .where('id', '!=', id)
      .execute();
    await trx
      .updateTable('project_kits')
      .set({ approved_at: nowIso(), approved_by: scope.actor.id })
      .where('id', '=', id)
      .execute();
  });
  await audit(scope, 'project.kit_approved', { type: 'project', id: projectId });
}

/** Drafts made from it keep its look; new ones are drawn from the files again. */
export async function removeKit(scope: Scope, projectId: string, id: string): Promise<void> {
  await kitOf(scope, projectId, id);
  await scope.db.deleteFrom('project_kits').where('id', '=', id).execute();
  await audit(scope, 'project.kit_removed', { type: 'project', id: projectId });
}

/** The last chat for each app's kit. */
async function kitChats(
  db: Kysely<Database>,
  projectId: string,
): Promise<ProjectKnowledge['kitChats']> {
  const rows = await db
    .selectFrom('messages')
    .innerJoin('conversations', 'conversations.id', 'messages.conversation_id')
    .select(['conversations.id', 'conversations.kit_app', 'messages.status', 'messages.error'])
    .where('conversations.project_id', '=', projectId)
    .where('conversations.purpose', '=', 'kit')
    .where('messages.role', '=', 'assistant')
    .orderBy('messages.created_at', 'desc')
    .limit(50)
    .execute();
  const last = new Map<string, ProjectKnowledge['kitChats'][number]>();
  for (const r of rows) {
    const app = r.kit_app ?? '';
    if (last.has(app)) continue;
    last.set(app, {
      app,
      conversationId: r.id,
      busy: r.status === 'pending',
      error: r.status === 'failed' ? (r.error ?? 'It could not finish') : null,
    });
  }
  return [...last.values()];
}

/** The kits, and whether the design changed since; `dir` is null when it can't be read. */
async function kitsOf(
  db: Kysely<Database>,
  projectId: string,
  repo: { dir: string; branch: string; apps: AppLook[] } | null,
): Promise<ProjectKit[]> {
  const rows = await db
    .selectFrom('project_kits')
    .leftJoin('users', 'users.id', 'project_kits.approved_by')
    .select([
      'project_kits.id',
      'project_kits.app',
      'project_kits.title',
      'project_kits.library',
      'project_kits.device',
      'project_kits.files',
      'project_kits.pictures',
      'project_kits.conversation_id',
      'project_kits.created_at',
      'project_kits.approved_at',
      'users.name as approver',
    ])
    .where('project_kits.project_id', '=', projectId)
    .orderBy('project_kits.app')
    .orderBy('project_kits.created_at', 'desc')
    .execute();
  return Promise.all(
    rows.map(async (r) => {
      const look = repo?.apps.find((a) => a.path === r.app);
      const files = new Set([
        ...(JSON.parse(r.files) as string[]),
        ...(look?.styleFiles ?? []),
        ...(look?.frame ?? []),
      ]);
      const behind =
        repo && files.size
          ? await git(repo.dir, [
              'rev-list',
              '--count',
              `--since=${r.created_at}`,
              `origin/${repo.branch}`,
              '--',
              ...[...files].map((f) => `:(literal)${f}`),
            ]).then(Number, () => null)
          : null;
      return {
        id: r.id,
        app: r.app,
        title: r.title,
        library: r.library,
        device: r.device as DraftDevice,
        pictures: JSON.parse(r.pictures) as string[],
        conversationId: r.conversation_id,
        at: r.created_at,
        approved: r.approved_at ? { at: r.approved_at, by: r.approver } : null,
        behind,
      };
    }),
  );
}

async function lastReading(
  db: Kysely<Database>,
  projectId: string,
): Promise<ProjectKnowledge['reading']> {
  const row = await db
    .selectFrom('messages')
    .innerJoin('conversations', 'conversations.id', 'messages.conversation_id')
    .select(['conversations.id', 'messages.status', 'messages.error'])
    .where('conversations.project_id', '=', projectId)
    .where('conversations.purpose', '=', 'study')
    .where('messages.role', '=', 'assistant')
    .orderBy('messages.created_at', 'desc')
    .executeTakeFirst();
  return row
    ? {
        conversationId: row.id,
        busy: row.status === 'pending',
        error: row.status === 'failed' ? (row.error ?? 'It could not finish') : null,
      }
    : null;
}

export async function projectKnowledge(
  scope: Scope,
  repos: ServerRepos,
  projectId: string,
): Promise<ProjectKnowledge> {
  const project = await getProject(scope, projectId);
  const row = await scope.db
    .selectFrom('projects')
    .select(['study', 'study_at'])
    .where('id', '=', projectId)
    .executeTakeFirstOrThrow();
  let look: ProjectKnowledge['look'] = { files: 0, apps: [] };
  let behind: number | null = null;
  let dir: string | null = null;
  try {
    await repos.prepare(project, { maxAgeMs: 60_000 });
    dir = repos.repoDir(projectId);
    look = await projectLook(dir);
    if (row.study_at) {
      const range = ['--count', `--since=${row.study_at}`, `origin/${project.defaultBranch}`];
      behind = Number(await git(dir, ['rev-list', ...range]));
    }
  } catch {
    // The page already says when a repository can't be read.
  }
  return {
    look,
    brand: project.brand,
    study: row.study ? { text: row.study, at: row.study_at ?? '', behind } : null,
    reading: await lastReading(scope.db, projectId),
    kits: await kitsOf(
      scope.db,
      projectId,
      dir ? { dir, branch: project.defaultBranch, apps: look.apps } : null,
    ),
    kitChats: await kitChats(scope.db, projectId),
  };
}
