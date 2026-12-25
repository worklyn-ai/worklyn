import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';

/**
 * Every org-owned query goes through a Scope so organization_id is always applied
 * (architecture §3: tenant context is enforced centrally, not remembered per query).
 */
export interface Scope {
  db: Kysely<Database>;
  orgId: string;
  actor: { type: 'user' | 'system'; id: string | null };
  /**
   * The projects this person can open (D217); null: all. Required, so that code acting for
   * someone can't forget it: use `scopeOf`, or null for Worklyn's own work.
   */
  projects: string[] | null;
}

export const newId = () => randomUUID();
export const nowIso = () => new Date().toISOString();

export async function audit(
  scope: Scope,
  action: string,
  subject: { type: string; id: string | null },
  data: Record<string, unknown> = {},
) {
  await scope.db
    .insertInto('audit_logs')
    .values({
      id: newId(),
      organization_id: scope.orgId,
      actor_type: scope.actor.type,
      actor_id: scope.actor.id,
      action,
      subject_type: subject.type,
      subject_id: subject.id,
      data: JSON.stringify(data),
      created_at: nowIso(),
    })
    .execute();
}
