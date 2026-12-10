import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import { chatChangesSchema, type ChatChanges } from '@worklyn/shared';

/**
 * Which runs may make changes in Flow and the connected services, where an owner allowed
 * changes (D168, D169): work tasks always, with every tool the service provides; chats unless
 * the workspace's "Changes from chat" is "suggest" (then they only read and propose a task).
 * The Manager's planning and automation checks only read.
 */
export function mayChangeServices(kind: string, chatChanges: ChatChanges = 'suggest'): boolean {
  if (kind === 'work') return true;
  return kind === 'chat' && chatChanges !== 'suggest';
}

/** The workspace's "Changes from chat" (D169). */
export async function chatChangesOf(db: Kysely<Database>, orgId: string): Promise<ChatChanges> {
  const org = await db
    .selectFrom('organizations')
    .select('chat_changes')
    .where('id', '=', orgId)
    .executeTakeFirst();
  const parsed = chatChangesSchema.safeParse(org?.chat_changes);
  return parsed.success ? parsed.data : 'auto';
}
