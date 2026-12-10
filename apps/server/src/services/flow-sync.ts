import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import type { FlowClient, FlowClientFactory } from './flow-client.js';
import { nowIso } from './context.js';
import { FlowOAuth, readCredential } from './flow-oauth.js';
import type { SecretBox } from './secrets.js';
import { silentLogger, type Logger } from '@worklyn/shared/log';

/** Worklyn task status → Flow's five base statuses (D18). */
export const FLOW_STATUS: Record<
  string,
  'request' | 'progress' | 'feedback' | 'complete' | 'hold'
> = {
  pending: 'request',
  ready: 'request',
  running: 'progress',
  review: 'feedback',
  merge_conflict: 'feedback',
  accepted: 'complete',
  merged: 'complete',
  failed: 'hold',
  cancelled: 'hold',
};

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
const errText = (err: unknown) => clip(err instanceof Error ? err.message : String(err), 300);

/** Pull ids out of Flow's create response; shapes vary, so search defensively. */
function createdIds(
  result: Record<string, unknown>,
): { tempId?: string; title?: string; taskId?: string; postId?: string }[] {
  const list = (result.created ?? result.tasks ?? result.results ?? []) as Record<
    string,
    unknown
  >[];
  if (!Array.isArray(list)) return [];
  const str = (v: unknown) => (v === undefined || v === null ? undefined : String(v));
  return list.map((c) => ({
    tempId: str(c.tempId),
    title: str(c.title),
    taskId: str(c.taskId ?? c.task_srno ?? c.id),
    postId: str(c.postId ?? c.commt_srno ?? c.post_srno),
  }));
}

/** A Flow connection to sync with: the workspace's, or one person's own (D66). */
interface FlowAccount {
  /** Stored on tasks it creates: a user id, or null for the workspace. */
  via: string | null;
  url: string;
  sealed: string;
  save: (sealed: string) => Promise<void>;
  /** Record the outcome of a pass: null = synced fine, otherwise the error. */
  done: (error: string | null) => Promise<void>;
}

/**
 * One-way Worklyn → Flow sync as a reconciler (D51): compares each work task with what
 * Flow last received and fixes the difference. Idempotent and self-healing; failures are
 * recorded and retried on the next pass and never block agents (REQ-F23).
 */
export class FlowSync {
  private running = false;
  private again = false;
  private timer: NodeJS.Timeout | undefined;
  private debounce: NodeJS.Timeout | undefined;

  constructor(
    private readonly db: Kysely<Database>,
    private readonly secrets: SecretBox,
    private readonly connect: FlowClientFactory,
    private readonly intervalMs = 15_000,
    private readonly oauth: FlowOAuth = new FlowOAuth(),
    private readonly log: Logger = silentLogger,
  ) {}

  /** Last error per account, so a failing sync is reported once, not every pass. */
  private readonly lastErrors = new Map<string, string | null>();

  private noteOutcome(via: string | null, error: string | null) {
    const key = via ?? 'workspace';
    const before = this.lastErrors.get(key) ?? null;
    this.lastErrors.set(key, error);
    const whose = via ? 'a teammate2019s Flow' : 'the workspace Flow';
    if (error && error !== before) this.log.warn(`Sync with ${whose} failed`, { reason: error });
    else if (!error && before) this.log.success(`Sync with ${whose} works again`);
  }

  /** An access token for an account; saves a refreshed sign-in (D61). */
  private async tokenFor(account: FlowAccount, force = false): Promise<string> {
    const { token, updated } = await this.oauth.accessToken(
      readCredential(this.secrets.open(account.sealed)),
      { force },
    );
    if (updated) await account.save(this.secrets.seal(JSON.stringify(updated)));
    return token;
  }

  start() {
    this.timer = setInterval(() => void this.syncAll(), this.intervalMs);
  }

  stop() {
    clearInterval(this.timer);
    clearTimeout(this.debounce);
  }

  /** Coalesce bursts of changes into one pass shortly after. */
  poke() {
    clearTimeout(this.debounce);
    this.debounce = setTimeout(() => void this.syncAll(), 300);
  }

  async syncAll(): Promise<void> {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    try {
      do {
        this.again = false;
        // Organizations with a workspace connection or anyone's personal one (D66).
        const workspace = await this.db
          .selectFrom('integrations')
          .select('organization_id')
          .where('kind', '=', 'flow')
          .execute();
        const personal = await this.db
          .selectFrom('user_connections')
          .select('organization_id')
          .where('kind', '=', 'flow')
          .execute();
        const orgs = new Set([...workspace, ...personal].map((r) => r.organization_id));
        for (const orgId of orgs) await this.syncOrg(orgId);
      } while (this.again);
    } finally {
      this.running = false;
    }
  }

  /**
   * A live Flow connection for an agent working for `userId` (D75): their own account, else
   * the workspace's (the same choice Flow sync makes). Null when neither is connected.
   */
  async clientFor(
    orgId: string,
    userId: string | null,
    /** Refresh the sign-in first: Flow refused the last token (D86). */
    options: { refresh?: boolean } = {},
  ): Promise<FlowClient | null> {
    const accounts = await this.accountsFor(orgId);
    const account = (userId ? accounts.get(userId) : undefined) ?? accounts.get('workspace');
    if (!account) return null;
    return this.connect(account.url, await this.tokenFor(account, options.refresh));
  }

  /** Whether an agent working for `userId` can use Flow (D75). */
  async hasFlow(orgId: string, userId: string | null): Promise<boolean> {
    const accounts = await this.accountsFor(orgId);
    return Boolean((userId && accounts.has(userId)) || accounts.has('workspace'));
  }

  /** The workspace connection (key "workspace") and each person's own (key = user id). */
  private async accountsFor(orgId: string): Promise<Map<string, FlowAccount>> {
    const accounts = new Map<string, FlowAccount>();
    const ws = await this.db
      .selectFrom('integrations')
      .select(['url', 'secret'])
      .where('organization_id', '=', orgId)
      .where('kind', '=', 'flow')
      .executeTakeFirst();
    if (ws) {
      const where = { org: orgId };
      accounts.set('workspace', {
        via: null,
        url: ws.url,
        sealed: ws.secret,
        save: async (sealed) => {
          await this.db
            .updateTable('integrations')
            .set({ secret: sealed, updated_at: nowIso() })
            .where('organization_id', '=', where.org)
            .where('kind', '=', 'flow')
            .execute();
        },
        done: async (error) => {
          await this.db
            .updateTable('integrations')
            .set(
              error === null ? { last_sync_at: nowIso(), last_error: null } : { last_error: error },
            )
            .where('organization_id', '=', where.org)
            .where('kind', '=', 'flow')
            .execute();
        },
      });
    }
    const people = await this.db
      .selectFrom('user_connections')
      .select(['user_id', 'url', 'secret'])
      .where('organization_id', '=', orgId)
      .where('kind', '=', 'flow')
      .execute();
    for (const p of people) {
      if (!p.url) continue;
      const userId = p.user_id;
      accounts.set(userId, {
        via: userId,
        url: p.url,
        sealed: p.secret,
        save: async (sealed) => {
          await this.db
            .updateTable('user_connections')
            .set({ secret: sealed, updated_at: nowIso() })
            .where('user_id', '=', userId)
            .where('kind', '=', 'flow')
            .execute();
        },
        done: async (error) => {
          await this.db
            .updateTable('user_connections')
            .set(
              error === null ? { last_sync_at: nowIso(), last_error: null } : { last_error: error },
            )
            .where('user_id', '=', userId)
            .where('kind', '=', 'flow')
            .execute();
        },
      });
    }
    return accounts;
  }

  private async syncOrg(orgId: string) {
    const accounts = await this.accountsFor(orgId);
    if (accounts.size === 0) return;
    const tasks = await this.db
      .selectFrom('tasks')
      .innerJoin('projects', 'projects.id', 'tasks.project_id')
      .leftJoin('goals', 'goals.id', 'tasks.goal_id')
      .select([
        'tasks.id',
        'tasks.title',
        'tasks.description',
        'tasks.status',
        'tasks.role',
        'tasks.task_key',
        'tasks.flow_task_id',
        'tasks.flow_post_id',
        'tasks.flow_status',
        'tasks.flow_commented_attempt',
        'tasks.flow_via',
        'tasks.flow_error',
        'tasks.created_by',
        'projects.flow_project_id',
        'goals.title as goal_title',
        'goals.created_by as goal_creator',
      ])
      // The latest attempt, so a result already commented on isn't looked at again.
      .select((eb) =>
        eb
          .selectFrom('executions')
          .select((e) => e.fn.max('executions.attempt').as('attempt'))
          .whereRef('executions.task_id', '=', 'tasks.id')
          .as('latest_attempt'),
      )
      .where('tasks.organization_id', '=', orgId)
      .where('tasks.kind', '=', 'work')
      .where('projects.flow_project_id', 'is not', null)
      .execute();

    const dirty = tasks.filter(
      (t) =>
        !t.flow_task_id ||
        t.flow_status !== FLOW_STATUS[t.status] ||
        (t.status === 'review' &&
          t.flow_post_id &&
          (t.flow_commented_attempt ?? 0) < Number(t.latest_attempt ?? 0)),
    );
    if (dirty.length === 0) return;

    // Each task syncs with the Flow account of whoever asked for it (the goal's creator),
    // falling back to the workspace connection; once created, it stays with that account.
    const groups = new Map<string, typeof dirty>();
    for (const t of dirty) {
      const owner = t.goal_creator ?? t.created_by;
      const key = t.flow_task_id
        ? (t.flow_via ?? 'workspace')
        : owner && accounts.has(owner)
          ? owner
          : 'workspace';
      if (!accounts.has(key)) {
        const why = 'The Flow account that created this task is no longer connected';
        if (t.flow_task_id && t.flow_error !== why) {
          await this.db
            .updateTable('tasks')
            .set({ flow_error: why })
            .where('id', '=', t.id)
            .execute();
        }
        continue;
      }
      const list = groups.get(key) ?? [];
      list.push(t);
      groups.set(key, list);
    }
    for (const [key, list] of groups) await this.syncWith(accounts.get(key)!, list);
  }

  private async syncWith(
    account: FlowAccount,
    dirty: {
      id: string;
      title: string;
      description: string;
      role: string;
      task_key: string | null;
      goal_title: string | null;
      flow_task_id: string | null;
      flow_project_id: string | null;
    }[],
  ) {
    const record = account.done;
    account = {
      ...account,
      done: async (error) => {
        this.noteOutcome(account.via, error);
        await record(error);
      },
    };
    this.log.debug(`Syncing ${dirty.length} task(s)`);
    let client: FlowClient;
    try {
      client = await this.connect(account.url, await this.tokenFor(account));
    } catch (err) {
      await account.done(`Could not connect to Flow: ${errText(err)}`);
      return;
    }
    try {
      // 1) Create missing tasks, per Flow project, in batches of up to 50.
      const toCreate = dirty.filter((t) => !t.flow_task_id);
      const byProject = new Map<string, typeof toCreate>();
      for (const t of toCreate) {
        const list = byProject.get(t.flow_project_id!) ?? [];
        list.push(t);
        byProject.set(t.flow_project_id!, list);
      }
      for (const [projectId, list] of byProject) {
        for (let i = 0; i < list.length; i += 50)
          await this.create(client, projectId, list.slice(i, i + 50), account.via);
      }

      // 2) Mirror status changes and 3) post result comments.
      const fresh = await this.db
        .selectFrom('tasks')
        .innerJoin('projects', 'projects.id', 'tasks.project_id')
        .select([
          'tasks.id',
          'tasks.status',
          'tasks.flow_task_id',
          'tasks.flow_post_id',
          'tasks.flow_status',
          'tasks.flow_commented_attempt',
          'projects.flow_project_id',
        ])
        .where(
          'tasks.id',
          'in',
          dirty.map((t) => t.id),
        )
        .execute();
      for (const t of fresh) {
        if (!t.flow_task_id || !t.flow_project_id) continue;
        const want = FLOW_STATUS[t.status];
        if (want && t.flow_status !== want) {
          try {
            await client.call('flow_update_task', {
              projectId: t.flow_project_id,
              taskId: t.flow_task_id,
              status: want,
            });
            await this.db
              .updateTable('tasks')
              .set({ flow_status: want, flow_error: null })
              .where('id', '=', t.id)
              .execute();
          } catch (err) {
            await this.db
              .updateTable('tasks')
              .set({ flow_error: errText(err) })
              .where('id', '=', t.id)
              .execute();
          }
        }
        if (t.status === 'review' && t.flow_post_id)
          await this.commentResult(
            client,
            t.id,
            t.flow_project_id,
            t.flow_post_id,
            t.flow_commented_attempt,
          );
      }

      await account.done(null);
    } catch (err) {
      await account.done(errText(err));
    } finally {
      await client.close().catch(() => undefined);
    }
  }

  /** Flow's create is two-step (preview → confirm). The human already approved the plan. */
  private async create(
    client: FlowClient,
    projectId: string,
    list: {
      id: string;
      title: string;
      description: string;
      role: string;
      task_key: string | null;
      goal_title: string | null;
    }[],
    via: string | null,
  ) {
    const args = {
      projectId,
      tasks: list.map((t) => ({
        tempId: t.id,
        title: clip(t.title, 200),
        contents: clip(
          `${t.description}\n\n— Worklyn ${t.role} agent${t.goal_title ? ` · goal: ${t.goal_title}` : ''}`.replace(
            /<(\w)/g,
            '‹$1',
          ),
          10_000,
        ),
        workers: [{ workerId: 'me' }],
      })),
    };
    try {
      const preview = await client.call('flow_create_tasks', args);
      const token = preview.confirmToken;
      const applied =
        preview.applied === true
          ? preview
          : await client.call('flow_create_tasks', { ...args, confirmToken: token });
      const created = createdIds(applied);
      for (const t of list) {
        const hit =
          created.find((c) => c.tempId === t.id) ??
          created.find((c) => c.title === clip(t.title, 200));
        if (hit?.taskId) {
          await this.db
            .updateTable('tasks')
            .set({
              flow_task_id: hit.taskId,
              flow_post_id: hit.postId ?? null,
              flow_status: 'request',
              flow_error: null,
              flow_via: via,
            })
            .where('id', '=', t.id)
            .execute();
        } else {
          await this.db
            .updateTable('tasks')
            .set({ flow_error: 'Flow did not return a task id' })
            .where('id', '=', t.id)
            .execute();
        }
      }
    } catch (err) {
      const message = errText(err);
      await this.db
        .updateTable('tasks')
        .set({ flow_error: message })
        .where(
          'id',
          'in',
          list.map((t) => t.id),
        )
        .execute();
    }
  }

  /** One comment per attempt that reaches review: the agent's summary and changed files. */
  private async commentResult(
    client: FlowClient,
    taskId: string,
    projectId: string,
    postId: string,
    commented: number | null,
  ) {
    const e = await this.db
      .selectFrom('executions')
      .select(['attempt', 'summary', 'changes'])
      .where('task_id', '=', taskId)
      .orderBy('attempt', 'desc')
      .executeTakeFirst();
    if (!e || (commented ?? 0) >= e.attempt) return;
    const files = (
      JSON.parse(e.changes) as { path: string; additions: number; deletions: number }[]
    )
      .map((c) => `- ${c.path} (+${c.additions} −${c.deletions})`)
      .join('\n');
    const content = clip(
      `Ready for review (attempt ${e.attempt})\n\n${e.summary ?? 'No summary.'}${files ? `\n\nChanged files:\n${files}` : ''}`,
      4000,
    );
    try {
      await client.call('flow_create_comment', { projectId, postId, content });
      await this.db
        .updateTable('tasks')
        .set({ flow_commented_attempt: e.attempt })
        .where('id', '=', taskId)
        .execute();
    } catch (err) {
      await this.db
        .updateTable('tasks')
        .set({ flow_error: errText(err) })
        .where('id', '=', taskId)
        .execute();
    }
  }
}
