import { assertOpen } from './access.js';
import { HttpError } from '../http/errors.js';
import type { Scope } from './context.js';

/**
 * Work starts only in projects meant for it (D164). A reference-only project (added only for
 * other projects' agents to read, like a legacy app) gets no tasks, chats, goals or automations
 * of its own; the person can make it a normal project first.
 */
export async function assertWorkProject(scope: Scope, projectId: string): Promise<void> {
  assertOpen(scope, projectId);
  const row = await scope.db
    .selectFrom('projects')
    .select(['reference_only', 'name'])
    .where('organization_id', '=', scope.orgId)
    .where('id', '=', projectId)
    .executeTakeFirst();
  if (row && Number(row.reference_only) === 1) {
    throw new HttpError(
      409,
      'reference_only',
      `"${row.name}" is only read by other projects. To work on it, use it as a normal project first (Projects → Reference projects).`,
      [{ path: 'projectId', message: 'Read-only reference project' }],
    );
  }
}
