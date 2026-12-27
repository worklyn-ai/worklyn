import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import type { AiChoice, Conversation, ProjectKnowledge } from '@worklyn/shared';
import { git, projectLook } from '@worklyn/worker';
import { HttpError } from '../http/errors.js';
import type { LiveBus } from '../live/bus.js';
import type { ServerRepos } from '../live/server-repos.js';
import { createConversation, sendMessage } from './chat.js';
import { audit, type Scope } from './context.js';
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
  try {
    await repos.prepare(project, { maxAgeMs: 60_000 });
    const dir = repos.repoDir(projectId);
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
  };
}
