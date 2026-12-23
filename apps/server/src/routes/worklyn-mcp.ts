import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Kysely } from 'kysely';
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import type { Database } from '@worklyn/db';
import {
  accessTokenInputSchema,
  type AccessToken,
  type Agent,
  type Approval,
  type Automation,
  type Conversation,
  type ConversationDetail,
  type CreatedAccessToken,
  type ExecutionEvent,
  type Goal,
  type Inbox,
  type Memory,
  type Project,
  type Task,
  type TaskDiff,
  type TaskPage,
  type Team,
  type Worker,
} from '@worklyn/shared';
import {
  INTERNAL_CALL_HEADER,
  INTERNAL_CALL_SECRET,
  requireScope,
  WORKLYN_MCP_PATH,
} from '../http/auth-plugin.js';
import { HttpError, parse } from '../http/errors.js';
import {
  createAccessToken,
  deleteAccessToken,
  listAccessTokens,
} from '../services/access-tokens.js';
import { serveMcp } from './mcp-proxy.js';

/* ---------- Worklyn for your own AI tools (D146, D187) ---------- */

type Args = Record<string, unknown>;
/** The API, as the token's person: the same rules as the web app. */
type Api = <T>(method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) => Promise<T>;
type WorklynTool = Tool & { run: (args: Args, api: Api) => Promise<unknown> };

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const id = (v: unknown) => encodeURIComponent(str(v));
const num = (v: unknown, d: number, max: number) =>
  Math.min(max, Math.max(1, Math.floor(Number(v)) || d));
const bool = (v: unknown) => v === true || v === 'true';
const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max)}… (${text.length - max} more characters)` : text;
/** Only the arguments that were given, so the API's own defaults apply to the rest. */
const given = (args: Args, keys: string[]) =>
  Object.fromEntries(keys.filter((k) => args[k] !== undefined).map((k) => [k, args[k]]));

const ID = { type: 'string' } as const;
const obj = (properties: Record<string, object>, required: string[] = []) => ({
  type: 'object' as const,
  properties,
  ...(required.length && { required }),
});
const READ = { readOnlyHint: true } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false } as const;
const ROLE = {
  type: 'string',
  enum: ['architect', 'backend', 'frontend', 'qa'],
  description: 'Which built-in agent; default backend',
};

const brief = (t: Task) => ({
  id: t.id,
  project: t.projectName,
  title: t.title,
  status: t.status,
  role: t.role,
  goalId: t.goalId,
  branch: t.branch,
  prUrl: t.prUrl,
  askedBy: t.askedBy,
  assigneeId: t.assigneeId,
  updatedAt: t.updatedAt,
});

const goalBrief = (g: Goal) => ({
  id: g.id,
  project: g.projectName,
  title: g.title,
  status: g.status,
  branch: g.branch,
  progress: g.progress,
  autoMerge: g.autoMerge,
  assigneeId: g.assigneeId,
  updatedAt: g.updatedAt,
});

const chatMessages = (d: ConversationDetail, last: number) => ({
  conversation: {
    id: d.conversation.id,
    project: d.conversation.projectName,
    taskId: d.conversation.taskId,
    title: d.conversation.title,
    busy: d.conversation.busy,
  },
  messages: d.messages.slice(-last).map((m) => ({
    id: m.id,
    role: m.role,
    kind: m.kind,
    author: m.author?.name ?? null,
    status: m.status,
    content: cut(m.content, 6000),
    error: m.error,
    taskId: m.taskId,
    proposal: m.proposal,
    proposalResult: m.proposalResult,
  })),
});

/** Asking a chat: the answer is written in the background, so wait for it a little. */
async function waitForAnswer(api: Api, conversationId: string, seconds: number) {
  const until = Date.now() + seconds * 1000;
  let d = await api<ConversationDetail>('GET', `/api/conversations/${conversationId}`);
  while (d.conversation.busy && Date.now() < until) {
    await new Promise((r) => setTimeout(r, 1500));
    d = await api<ConversationDetail>('GET', `/api/conversations/${conversationId}`);
  }
  return d;
}

const TOOLS: WorklynTool[] = [
  /* ----- Projects ----- */
  {
    name: 'worklyn_list_projects',
    description: 'List the Worklyn projects you can see (id, name, default branch).',
    inputSchema: obj({}),
    annotations: READ,
    run: async (_a, api) =>
      (await api<Project[]>('GET', '/api/projects')).map((p) => ({
        id: p.id,
        name: p.name,
        defaultBranch: p.defaultBranch,
      })),
  },
  {
    name: 'worklyn_get_project',
    description: 'One project: its repository, branches, push policy, agents and settings.',
    inputSchema: obj({ projectId: ID }, ['projectId']),
    annotations: READ,
    run: (a, api) => api('GET', `/api/projects/${id(a.projectId)}`),
  },

  /* ----- Tasks ----- */
  {
    name: 'worklyn_list_tasks',
    description:
      'List Worklyn tasks you can see, newest first. Filter by project, status (ready, queued, running, review, merge_conflict, failed, accepted, merged, cancelled; comma-separated) or text.',
    inputSchema: obj({
      projectId: ID,
      status: { type: 'string' },
      q: { type: 'string', description: 'Text in the title or description' },
      limit: { type: 'number', description: '1-50, default 20' },
      offset: { type: 'number', description: 'Skip this many, for the next page' },
    }),
    annotations: READ,
    run: async (a, api) => {
      const q = new URLSearchParams({ limit: String(num(a.limit, 20, 50)) });
      for (const k of ['projectId', 'status', 'q'] as const) if (str(a[k])) q.set(k, str(a[k]));
      if (Number(a.offset) > 0) q.set('offset', String(Math.floor(Number(a.offset))));
      const page = await api<TaskPage>('GET', `/api/tasks/page?${q}`);
      return { total: page.total, tasks: page.items.map(brief) };
    },
  },
  {
    name: 'worklyn_get_task',
    description:
      "One task: what was asked, its status, the agent's summary, changed files, branch and PR.",
    inputSchema: obj({ id: ID }, ['id']),
    annotations: READ,
    run: async (a, api) => {
      const t = await api<Task>('GET', `/api/tasks/${id(a.id)}`);
      const e = t.latestExecution;
      return {
        ...brief(t),
        description: t.description,
        attempt: e?.attempt ?? null,
        summary: e?.summary ?? null,
        exitReason: e?.exitReason ?? null,
        changes: e?.changes.map((c) => `${c.path} +${c.additions} -${c.deletions}`) ?? [],
      };
    },
  },
  {
    name: 'worklyn_create_task',
    description:
      'Give a Worklyn agent a task in a project. It runs on a team machine, on its own branch, and waits for a person to review it.',
    inputSchema: obj(
      {
        projectId: ID,
        title: { type: 'string', description: 'Short, at most 120 characters' },
        description: { type: 'string', description: 'What to do and how to know it is done' },
        role: ROLE,
        agentId: { type: 'string', description: 'A custom agent instead of the built-in one' },
        quick: { type: 'boolean', description: 'A small change that may use the fastest model' },
        planFirst: {
          type: 'boolean',
          description: 'The agent proposes a plan to approve before changing anything',
        },
        assigneeId: {
          type: 'string',
          description: "Run it on this teammate's machine and AI account (owners only)",
        },
      },
      ['projectId', 'title', 'description'],
    ),
    annotations: WRITE,
    run: async (a, api) =>
      brief(
        await api<Task>('POST', '/api/tasks', {
          role: 'backend',
          ...given(a, [
            'projectId',
            'title',
            'description',
            'role',
            'agentId',
            'quick',
            'planFirst',
            'assigneeId',
          ]),
        }),
      ),
  },
  {
    name: 'worklyn_get_task_activity',
    description:
      'What the agent did in its latest attempt: its steps, tool calls and messages, newest last. Use it to follow a running task.',
    inputSchema: obj(
      { id: ID, last: { type: 'number', description: 'How many events, 1-200, default 40' } },
      ['id'],
    ),
    annotations: READ,
    run: async (a, api) => {
      const { events } = await api<{ events: ExecutionEvent[] }>(
        'GET',
        `/api/tasks/${id(a.id)}/events`,
      );
      return events
        .slice(-num(a.last, 40, 200))
        .map((e) => ({ at: e.at, event: cut(JSON.stringify(e.event), 1500) }));
    },
  },
  {
    name: 'worklyn_get_task_diff',
    description:
      "The task's code changes as unified diffs, all files or only paths containing `path`.",
    inputSchema: obj({ id: ID, path: { type: 'string' } }, ['id']),
    annotations: READ,
    run: async (a, api) => {
      const d = await api<TaskDiff>('GET', `/api/tasks/${id(a.id)}/diff`);
      const files = str(a.path) ? d.files.filter((f) => f.path.includes(str(a.path))) : d.files;
      return {
        base: d.base,
        head: d.head,
        omitted: d.omitted,
        files: files.map((f) => ({ path: f.path, binary: f.binary, patch: cut(f.patch, 20_000) })),
      };
    },
  },
  {
    name: 'worklyn_list_task_attempts',
    description: "A task's attempts: each one's status, summary and number of files changed.",
    inputSchema: obj({ id: ID }, ['id']),
    annotations: READ,
    run: (a, api) => api('GET', `/api/tasks/${id(a.id)}/attempts`),
  },
  {
    name: 'worklyn_accept_task',
    description:
      "Accept a task waiting for review. A goal's task is merged into the goal's own branch; nothing reaches the default branch until a person ships the goal in Worklyn.",
    inputSchema: obj({ id: ID }, ['id']),
    annotations: WRITE,
    run: async (a, api) => brief(await api<Task>('POST', `/api/tasks/${id(a.id)}/accept`, {})),
  },
  {
    name: 'worklyn_request_changes',
    description:
      'Send a task in review (or failed, or with a conflict) back to its agent with what to change. It continues on the same branch.',
    inputSchema: obj(
      {
        id: ID,
        comment: { type: 'string' },
        remember: {
          type: 'boolean',
          description: "Also keep the comment in the project's memory for future tasks",
        },
      },
      ['id', 'comment'],
    ),
    annotations: WRITE,
    run: async (a, api) =>
      brief(
        await api<Task>('POST', `/api/tasks/${id(a.id)}/rework`, {
          comment: str(a.comment),
          remember: bool(a.remember),
        }),
      ),
  },
  {
    name: 'worklyn_approve_task_plan',
    description: 'Approve the plan of a task that was asked to plan first, so the agent starts.',
    inputSchema: obj({ id: ID, note: { type: 'string', description: 'Optional guidance' } }, [
      'id',
    ]),
    annotations: WRITE,
    run: async (a, api) =>
      brief(await api<Task>('POST', `/api/tasks/${id(a.id)}/approve-plan`, { note: str(a.note) })),
  },
  {
    name: 'worklyn_retry_task',
    description: 'Run a failed or cancelled task again.',
    inputSchema: obj(
      { id: ID, onMyMachine: { type: 'boolean', description: 'Run it on your own machine' } },
      ['id'],
    ),
    annotations: WRITE,
    run: async (a, api) =>
      brief(
        await api<Task>('POST', `/api/tasks/${id(a.id)}/retry`, {
          onMyMachine: bool(a.onMyMachine),
        }),
      ),
  },
  {
    name: 'worklyn_cancel_task',
    description: 'Stop a queued or running task. Its branch and work so far are kept.',
    inputSchema: obj({ id: ID }, ['id']),
    annotations: { readOnlyHint: false, destructiveHint: true },
    run: async (a, api) => brief(await api<Task>('POST', `/api/tasks/${id(a.id)}/cancel`, {})),
  },
  {
    name: 'worklyn_assign_task',
    description:
      'Choose whose machine and AI account run a task (owners only). Leave assigneeId out to clear it.',
    inputSchema: obj({ id: ID, assigneeId: ID }, ['id']),
    annotations: WRITE,
    run: async (a, api) =>
      brief(
        await api<Task>('PUT', `/api/tasks/${id(a.id)}/assignee`, {
          assigneeId: str(a.assigneeId) || null,
        }),
      ),
  },
  {
    name: 'worklyn_list_task_notes',
    description: "The team's notes on a task.",
    inputSchema: obj({ id: ID }, ['id']),
    annotations: READ,
    run: (a, api) => api('GET', `/api/tasks/${id(a.id)}/notes`),
  },
  {
    name: 'worklyn_add_task_note',
    description: 'Add a note to a task for the team (agents do not read it).',
    inputSchema: obj({ id: ID, text: { type: 'string' } }, ['id', 'text']),
    annotations: WRITE,
    run: (a, api) => api('POST', `/api/tasks/${id(a.id)}/notes`, { text: str(a.text) }),
  },

  /* ----- Goals ----- */
  {
    name: 'worklyn_list_goals',
    description: 'List goals (bigger pieces of work the Manager plans into tasks), newest first.',
    inputSchema: obj({ projectId: ID, status: { type: 'string' } }),
    annotations: READ,
    run: async (a, api) =>
      (await api<Goal[]>('GET', '/api/goals'))
        .filter((g) => !str(a.projectId) || g.projectId === str(a.projectId))
        .filter((g) => !str(a.status) || str(a.status).split(',').includes(g.status))
        .map(goalBrief),
  },
  {
    name: 'worklyn_get_goal',
    description:
      "One goal: its brief, the Manager's plan, its tasks and their status, and delivery.",
    inputSchema: obj({ id: ID }, ['id']),
    annotations: READ,
    run: async (a, api) => {
      const g = await api<Goal>('GET', `/api/goals/${id(a.id)}`);
      return {
        ...goalBrief(g),
        prompt: g.prompt,
        brief: g.brief,
        error: g.error,
        plan: g.plan,
        tasks: g.tasks.map(brief),
        delivery: g.delivery,
      };
    },
  },
  {
    name: 'worklyn_create_goal',
    description:
      'Start a goal: the Manager plans it into tasks, a person approves the plan, then agents build it on a goal branch.',
    inputSchema: obj(
      {
        projectId: ID,
        title: { type: 'string', description: 'Short, at most 120 characters' },
        prompt: { type: 'string', description: 'What you want, in your own words' },
        assigneeId: {
          type: 'string',
          description: "Run its tasks on this teammate's machine and AI account (owners only)",
        },
      },
      ['projectId', 'title', 'prompt'],
    ),
    annotations: WRITE,
    run: async (a, api) =>
      goalBrief(
        await api<Goal>(
          'POST',
          '/api/goals',
          given(a, ['projectId', 'title', 'prompt', 'assigneeId']),
        ),
      ),
  },
  {
    name: 'worklyn_approve_goal_plan',
    description: "Approve a goal's plan so its tasks start.",
    inputSchema: obj(
      {
        id: ID,
        autoMerge: {
          type: 'boolean',
          description:
            'Merge each finished task into the goal branch by itself; review once at the end',
        },
      },
      ['id'],
    ),
    annotations: WRITE,
    run: async (a, api) =>
      goalBrief(await api<Goal>('POST', `/api/goals/${id(a.id)}/approve`, given(a, ['autoMerge']))),
  },
  {
    name: 'worklyn_replan_goal',
    description: 'Ask the Manager for a new plan for a goal, with what to change.',
    inputSchema: obj({ id: ID, feedback: { type: 'string' } }, ['id']),
    annotations: WRITE,
    run: async (a, api) =>
      goalBrief(
        await api<Goal>('POST', `/api/goals/${id(a.id)}/regenerate`, { feedback: str(a.feedback) }),
      ),
  },
  {
    name: 'worklyn_add_goal_task',
    description: 'Add a task to a goal that is already running.',
    inputSchema: obj(
      {
        id: ID,
        key: { type: 'string', description: 'Short lowercase key, e.g. "api-3"' },
        title: { type: 'string' },
        description: { type: 'string' },
        role: ROLE,
        acceptanceCriteria: { type: 'array', items: { type: 'string' } },
        dependsOn: { type: 'array', items: { type: 'string' }, description: 'Keys of other tasks' },
      },
      ['id', 'key', 'title', 'description'],
    ),
    annotations: WRITE,
    run: async (a, api) =>
      goalBrief(
        await api<Goal>('POST', `/api/goals/${id(a.id)}/tasks`, {
          role: 'backend',
          ...given(a, ['key', 'title', 'description', 'role', 'acceptanceCriteria', 'dependsOn']),
        }),
      ),
  },

  /* ----- What waits for people ----- */
  {
    name: 'worklyn_list_approvals',
    description:
      'What waits for a person: plans to approve, results to review, conflicts, goals to ship.',
    inputSchema: obj({}),
    annotations: READ,
    run: (_a, api) => api<Approval[]>('GET', '/api/approvals'),
  },
  {
    name: 'worklyn_get_inbox',
    description:
      'Your notifications, newest first (one per task, goal or chat), how many are unread and how many need you. For older ones, pass `next` as `before`.',
    inputSchema: obj({ unreadOnly: { type: 'boolean' }, before: { type: 'string' } }),
    annotations: READ,
    run: async (a, api) => {
      const q = new URLSearchParams(given(a, ['before']) as Record<string, string>);
      const inbox = await api<Inbox>('GET', `/api/inbox?${q}`);
      return bool(a.unreadOnly) ? { ...inbox, items: inbox.items.filter((n) => !n.readAt) } : inbox;
    },
  },
  {
    name: 'worklyn_mark_inbox_read',
    description: 'Mark notifications read: the given ids, or all of them.',
    inputSchema: obj({ ids: { type: 'array', items: { type: 'string' } } }),
    annotations: WRITE,
    run: async (a, api) => {
      await api('POST', '/api/inbox/read', Array.isArray(a.ids) ? { ids: a.ids } : {});
      return { ok: true };
    },
  },

  /* ----- Chat ----- */
  {
    name: 'worklyn_list_chats',
    description: "Chats about a project (or one task's chat), newest first.",
    inputSchema: obj({ projectId: ID, taskId: ID }),
    annotations: READ,
    run: async (a, api) => {
      const q = new URLSearchParams(given(a, ['projectId', 'taskId']) as Record<string, string>);
      return (await api<Conversation[]>('GET', `/api/conversations?${q}`)).map((c) => ({
        id: c.id,
        project: c.projectName,
        taskId: c.taskId,
        title: c.title,
        busy: c.busy,
        updatedAt: c.updatedAt,
      }));
    },
  },
  {
    name: 'worklyn_get_chat',
    description:
      "A chat's latest messages, with any proposal (a task, goal or question) and what came of it.",
    inputSchema: obj(
      { id: ID, last: { type: 'number', description: 'How many messages, 1-100, default 20' } },
      ['id'],
    ),
    annotations: READ,
    run: async (a, api) =>
      chatMessages(
        await api<ConversationDetail>('GET', `/api/conversations/${id(a.id)}`),
        num(a.last, 20, 100),
      ),
  },
  {
    name: 'worklyn_send_chat_message',
    description:
      "Ask Worklyn's agents about a project: a new chat when conversationId is left out. mode 'ask' (default) only answers, reading the code; 'change' turns it into work (a goal, or a task for role). Waits up to `wait` seconds for the answer; read it later with worklyn_get_chat.",
    inputSchema: obj(
      {
        projectId: { type: 'string', description: 'For a new chat' },
        conversationId: ID,
        message: { type: 'string' },
        mode: { type: 'string', enum: ['ask', 'change'] },
        role: {
          type: 'string',
          enum: ['manager', 'architect', 'backend', 'frontend', 'qa'],
          description: 'Who does a change: manager plans a goal (default); a role makes one task',
        },
        wait: { type: 'number', description: 'Seconds to wait for the answer, 0-110, default 60' },
      },
      ['message'],
    ),
    annotations: WRITE,
    run: async (a, api) => {
      let conversationId = str(a.conversationId);
      if (!conversationId) {
        if (!str(a.projectId)) throw new Error('Give a projectId for a new chat');
        conversationId = (
          await api<Conversation>('POST', '/api/conversations', { projectId: str(a.projectId) })
        ).id;
      }
      const conv = encodeURIComponent(conversationId);
      await api('POST', `/api/conversations/${conv}/messages`, {
        content: str(a.message),
        ...given(a, ['mode', 'role']),
      });
      const wait = a.wait === undefined ? 60 : Math.min(110, Math.max(0, Number(a.wait) || 0));
      return chatMessages(await waitForAnswer(api, conv, wait), 4);
    },
  },
  {
    name: 'worklyn_answer_question',
    description:
      "Answer a question an agent asked with options (a message whose proposal kind is 'choices'): one of its options, or your own answer.",
    inputSchema: obj({ conversationId: ID, messageId: ID, choice: { type: 'string' } }, [
      'conversationId',
      'messageId',
      'choice',
    ]),
    annotations: WRITE,
    run: async (a, api) =>
      chatMessages(
        await api<ConversationDetail>(
          'POST',
          `/api/conversations/${id(a.conversationId)}/messages/${id(a.messageId)}/choose`,
          { choice: str(a.choice) },
        ),
        4,
      ),
  },

  /* ----- Project memory ----- */
  {
    name: 'worklyn_list_memories',
    description:
      "What a project's agents remember: conventions, decisions, pitfalls, preferences, facts.",
    inputSchema: obj({ projectId: ID }, ['projectId']),
    annotations: READ,
    run: async (a, api) =>
      (await api<Memory[]>('GET', `/api/projects/${id(a.projectId)}/memories`)).map((m) => ({
        id: m.id,
        kind: m.kind,
        text: m.text,
        status: m.status,
        pinned: m.pinned,
      })),
  },
  {
    name: 'worklyn_add_memory',
    description: "Teach a project's agents something to remember in every task.",
    inputSchema: obj(
      {
        projectId: ID,
        text: { type: 'string' },
        kind: {
          type: 'string',
          enum: ['convention', 'decision', 'gotcha', 'preference', 'fact'],
          description: 'Default convention',
        },
        pinned: { type: 'boolean', description: 'Always included' },
      },
      ['projectId', 'text'],
    ),
    annotations: WRITE,
    run: (a, api) =>
      api(
        'POST',
        `/api/projects/${id(a.projectId)}/memories`,
        given(a, ['text', 'kind', 'pinned']),
      ),
  },

  /* ----- Automations ----- */
  {
    name: 'worklyn_list_automations',
    description:
      'Automations: what runs on a schedule or on an event, their last runs and next run.',
    inputSchema: obj({ projectId: ID }),
    annotations: READ,
    run: async (a, api) => {
      const q = str(a.projectId) ? `?projectId=${id(a.projectId)}` : '';
      return (await api<Automation[]>('GET', `/api/automations${q}`)).map((x) => ({
        id: x.id,
        project: x.projectName,
        name: x.name,
        enabled: x.enabled,
        schedule: x.schedule,
        event: x.event,
        pausedReason: x.pausedReason,
        nextRunAt: x.nextRunAt,
        lastRuns: x.runs.slice(0, 3),
      }));
    },
  },
  {
    name: 'worklyn_run_automation',
    description: 'Run an automation now.',
    inputSchema: obj({ id: ID }, ['id']),
    annotations: WRITE,
    run: async (a, api) => {
      const x = await api<Automation>('POST', `/api/automations/${id(a.id)}/run`, {});
      return { id: x.id, name: x.name, lastRuns: x.runs.slice(0, 3) };
    },
  },
  {
    name: 'worklyn_decide_automation_run',
    description: 'Approve or decline an automation run that waits for a person.',
    inputSchema: obj({ runId: ID, approve: { type: 'boolean' } }, ['runId', 'approve']),
    annotations: WRITE,
    run: (a, api) =>
      api('POST', `/api/automations/runs/${id(a.runId)}/decision`, { approve: bool(a.approve) }),
  },

  /* ----- Team, agents, machines ----- */
  {
    name: 'worklyn_list_team',
    description: 'The people in this workspace (id, name, role), for assigning work.',
    inputSchema: obj({}),
    annotations: READ,
    run: async (_a, api) =>
      (await api<Team>('GET', '/api/team')).members.map((m) => ({
        id: m.id,
        name: m.name,
        role: m.role,
      })),
  },
  {
    name: 'worklyn_list_agents',
    description: 'The agents: built-in roles and custom agents, with what they do and their AI.',
    inputSchema: obj({}),
    annotations: READ,
    run: async (_a, api) =>
      (await api<Agent[]>('GET', '/api/agents')).map((x) => ({
        id: x.id,
        role: x.role,
        custom: x.custom,
        slug: x.slug,
        name: x.name,
        description: x.description,
        engine: x.engine,
        model: x.model,
      })),
  },
  {
    name: 'worklyn_list_machines',
    description: 'The machines that run agents: online or not, their AIs, what they run now.',
    inputSchema: obj({}),
    annotations: READ,
    run: async (_a, api) =>
      (await api<Worker[]>('GET', '/api/workers')).map((w) => ({
        id: w.id,
        name: w.name,
        online: w.online,
        owner: w.owner?.name ?? null,
        engines: w.engines,
        running: w.running,
        maxConcurrency: w.maxConcurrency,
        pausedUntil: w.pausedUntil,
        pauseReason: w.pauseReason,
        lastSeenAt: w.lastSeenAt,
      })),
  },
  {
    name: 'worklyn_get_usage',
    description:
      'AI usage and cost over the last `days` days (default 30): yours, or the whole team for owners.',
    inputSchema: obj({
      days: { type: 'number', description: '1-400, default 30' },
      team: { type: 'boolean', description: 'The whole team (owners only)' },
    }),
    annotations: READ,
    run: (a, api) => {
      const since = new Date(Date.now() - num(a.days, 30, 400) * 86_400_000).toISOString();
      const q = new URLSearchParams({ since, ...(bool(a.team) && { view: 'team' }) });
      return api('GET', `/api/usage?${q}`);
    },
  },
];

const INSTRUCTIONS =
  "Worklyn is the team's AI workforce. With these tools you can see projects, tasks, goals, chats, memory, automations, agents and machines; give agents work; follow and review it (accept, request changes, approve plans); ask the agents in chat; and answer their questions. Shipping to the default branch, pushing, deleting and team, security or connection settings stay with people in Worklyn.";

const MAX_OUTPUT = 80_000;
const json = (value: unknown): CallToolResult => ({
  content: [{ type: 'text', text: cut(JSON.stringify(value, null, 2), MAX_OUTPUT) }],
});

/** The tool list as MCP shows it (without how each one runs). */
export const WORKLYN_TOOL_NAMES = TOOLS.map((t) => t.name);

export async function worklynMcpRoutes(app: FastifyInstance, opts: { db: Kysely<Database> }) {
  const { db } = opts;

  /** Your tokens (session only: a token can't make or list tokens). */
  const sessionScope = (request: FastifyRequest) => {
    if (!request.sessionToken) throw new HttpError(401, 'unauthenticated', 'Sign in to continue');
    return requireScope(request, db);
  };
  app.get('/api/me/tokens', async (request): Promise<AccessToken[]> =>
    listAccessTokens(sessionScope(request)),
  );
  app.post('/api/me/tokens', async (request, reply): Promise<CreatedAccessToken> => {
    const { name } = parse(accessTokenInputSchema, request.body);
    reply.code(201);
    return createAccessToken(sessionScope(request), name);
  });
  app.delete<{ Params: { id: string } }>('/api/me/tokens/:id', async (request, reply) => {
    await deleteAccessToken(sessionScope(request), request.params.id);
    reply.code(204);
  });

  const listed: Tool[] = TOOLS.map(({ run: _run, ...tool }) => tool);
  const byName = new Map(TOOLS.map((t) => [t.name, t]));

  app.all(WORKLYN_MCP_PATH, async (request, reply) => {
    if (!request.me) {
      reply
        .code(401)
        .header('www-authenticate', 'Bearer')
        .send({ error: 'Use a Worklyn access token: Settings → Your AI tools' });
      return;
    }
    const authorization = request.headers.authorization!;

    const api: Api = async <T>(method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) => {
      const res = await app.inject({
        method,
        url,
        headers: { authorization, [INTERNAL_CALL_HEADER]: INTERNAL_CALL_SECRET },
        ...(payload !== undefined && { payload: payload as Record<string, unknown> }),
      });
      if (res.statusCode >= 400) {
        let message = res.body;
        try {
          message = (JSON.parse(res.body) as { message?: string }).message ?? message;
        } catch {
          // keep the raw body
        }
        throw new Error(message);
      }
      return (res.body ? res.json() : null) as T;
    };

    await serveMcp(request, reply, {
      name: 'worklyn',
      instructions: INSTRUCTIONS,
      tools: listed,
      denied: (name) => `Worklyn has no tool called ${name}`,
      call: async (name, args) => {
        const tool = byName.get(name);
        if (!tool)
          return { isError: true, content: [{ type: 'text', text: `Unknown tool ${name}` }] };
        try {
          return json(await tool.run(args, api));
        } catch (err) {
          return {
            isError: true,
            content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
          };
        }
      },
    });
  });
}
