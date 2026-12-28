import { assertOpen, canOpen, idsIn } from './access.js';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import {
  BUILTIN_KICKOFF,
  chatProposalSchema,
  engineIdSchema,
  type AgentRole,
  type AiChoice,
  type ChatMessage,
  type ChatChanges,
  type ChatProposal,
  type Conversation,
  type ConversationDetail,
  type ConversationPurpose,
} from '@worklyn/shared';
import { HttpError, notFound } from '../http/errors.js';
import type { LiveBus } from '../live/bus.js';
import { toChoice } from './ai.js';
import { announceAssignment } from './assign.js';
import { learnFromBrief, recordHumanAnswer } from './clone.js';
import { audit, newId, nowIso, type Scope } from './context.js';
import { createGoal } from './goals.js';
import {
  assertAttachments,
  attachedNote,
  attachmentsByIds,
  attachToTask,
  parseIds,
} from './attachments.js';
import { splitRemember } from './memory.js';
import { skillCommand } from './skill-sessions.js';
import { ACTIVE_EXECUTION, createTask, getTask, queueAttempt, setTaskAi } from './tasks.js';
import { listSpecialists } from './agents.js';
import { discussContext } from './request-people.js';
import { actOnRequest, getRequest, startInChat, type Make } from './requests.js';
import type { ReadProjectFile } from './drawing-assets.js';
import { KIT_LOST, KIT_MADE, extractKit, saveKit } from './project-kit.js';
import { extractStudy, saveStudy } from './project-study.js';
import { draftsOfChat, dropDrafts, extractDraft, saveDraft } from './request-drafts.js';
import { assertMayAsk, requestContext, withoutDevNotes } from './request-chat.js';

/* ---------- Chat (D69) ---------- */

const PROPOSAL = /```worklyn-proposal\s*([\s\S]*?)```/i;
const HISTORY_MESSAGES = 12;
const HISTORY_CHARS = 12_000;

/** Split an answer into its text and an optional proposal block. */
export function extractProposal(text: string): { content: string; proposal: ChatProposal | null } {
  const m = PROPOSAL.exec(text);
  if (!m) return { content: text.trim(), proposal: null };
  let proposal: ChatProposal | null = null;
  try {
    const parsed = chatProposalSchema.safeParse(JSON.parse(m[1]!));
    if (parsed.success) proposal = parsed.data;
  } catch {
    // Not valid JSON: leave the text as it is.
  }
  return { content: (proposal ? text.replace(m[0], '') : text).trim(), proposal };
}

/** Instructions for chat agents: read-only, Markdown, proposals for work. */
/**
 * How a chat runs /commands (D175), like Claude Code in a terminal: with the project's harness on,
 * its skills and its plugins' skills are loaded, and /name runs one. Chat only reads, so a skill
 * that must write is carried into a task.
 */
function slashRule(skills: boolean): string {
  const kickoff = `- /${BUILTIN_KICKOFF} is Worklyn's own guided kickoff, not a skill: it interviews the person and writes files, so don't run it here. Propose one task (kind tasks) whose description starts with /${BUILTIN_KICKOFF}, followed by what the person said.`;
  if (!skills) {
    return (
      '- A message starting with /name asks for a skill or command. Skills are not loaded in this project\'s chat: say so, and that an owner can turn on "Use this repo\'s agent harness" in Edit project to run them here.\n' +
      kickoff
    );
  }
  return `- A message starting with /name (optionally followed by details) asks you to run that skill or command: run it with the Skill tool and follow its instructions. Plugin skills are named plugin:name; when the person leaves out the plugin part (/plan-project for kit:plan-project), use the one skill whose name matches.
- This chat only reads. Do the reading, analysis and questions the skill needs here. If it must create or change files, say which, then end with a proposal of one task (kind tasks, not a goal) that runs it: its description starts with the same /command and carries what the person already answered. That task runs the skill on its own branch and asks the person its remaining questions.
- When the skill asks the person to decide or confirm something, ask it with a question block (options to click), one question at a time.
${kickoff}`;
}

export function chatInstructions(
  project: string,
  task: { title: string } | null,
  agents: { slug: string | null; name: string; role: string; description: string }[] = [],
  chatChanges: ChatChanges = 'suggest',
  /** The project's harness is on, so its skills and plugins are loaded (D175). */
  skills = false,
): string {
  // Changes from chat (D169): what this chat may do in Flow and the connected services.
  const services =
    chatChanges === 'suggest'
      ? "You never change anything in Flow or other connected services from this chat either. When the person asks for a change there (post, comment, create, update, assign, delete), propose a task that makes it, with the exact content in its description, rather than saying it can't be done."
      : chatChanges === 'auto'
        ? 'You never change files here. In Flow and other connected services, where the team allowed changes, make one small, clear change the person asks for right away (a comment, a status, one post on a named item); for anything bigger (several items, analysis first, or deleting) propose a task or goal instead, as described in the Flow and Connected services sections.'
        : 'You never change files here. In Flow and other connected services, where the team allowed changes, make the changes the person clearly asks for, right away; for large work that needs planning you may propose a goal.';
  // The workspace's own agents (D169): a proposed task can be done by one of them.
  const own = agents.filter((a) => a.slug);
  const ownAgents = own.length
    ? `
  The team's own agents; when a task fits one (for example posting in Flow, a security review),
  add "agent": "<its key>" to that task and use its role:
${own.map((a) => `  - "${a.slug}" (role "${a.role}"): ${a.name}${a.description ? ` — ${a.description}` : ''}`).join('\n')}`
    : '';
  const about = task
    ? `You are discussing the task "${task.title}" in the project "${project}". Your working copy is the task's branch, with the agent's work in it: answer about what was done and why.`
    : `You are Worklyn's assistant for the project "${project}", talking with a teammate.`;
  return `${about}
- Answer by reading the repository. Be accurate; say so when you are not sure.
${slashRule(skills)}
- Reply in Markdown. Put code and commands in fenced code blocks with a language tag.
- Never modify files or run shell commands that change anything.
- Be a critical colleague, not a yes-man: when an idea has a real problem, a cheaper way, or rests on something the code contradicts, say so plainly and first, with the file that shows it.
- When work started here finishes, its result appears in this conversation. Use it: say what is still open or needs checking when that matters to what the person asks next.
- Most replies are just answers. Questions, explanations, analysis, reviews and planning talk get no proposal block.
- When you give advice or compare ways to do something, end with one short line starting with **Recommendation:** saying what you would do and why.
- When there's a real decision only the person can make, or you need one answer to go on, don't end with an open question: ask it with a question block at the very end (no other proposal block in that reply). 2 to 5 short options; put the one you recommend first with "recommended": true, and say why in its description. Never ask what you can find out by reading the repository, and most replies need no question:
\`\`\`worklyn-proposal
{"kind":"choices","question":"Which way should the export work?","options":[{"label":"Stream from the server","description":"Recommended: handles big reports without memory spikes","recommended":true},{"label":"Build it in the browser","description":"Simpler, but slow above a few thousand rows"}]}
\`\`\`
- ${services}
- Only when the person clearly asks you to get work done ("build", "fix", "add", "change", "post", "write the tests", "make a task/goal"), first check it against the code, as you would before starting the work yourself, then end with ONE proposal block. For anything beyond a tiny change, say in a few short bullets (about 200 words in all; leave out a heading with nothing real to say, and never invent a risk):
  - **What changes**: the approach, and the main files or screens.
  - **What it affects**: existing behavior, data, other features, people already using it, setup or cost.
  - **Problems found**: what in the code gets in the way or will break, naming the file.
  - **You decide**: only choices that change the work, each with the default you took in the proposal. If the work can't start without one answer, ask it with a question block instead of proposing.
  For a tiny change (a text, a color, a one-line fix), one sentence is enough. The proposal block:
\`\`\`worklyn-proposal
{"kind":"goal","title":"Short title","prompt":"What to build, with acceptance criteria","brief":"## Decisions\n- …","plan":{"summary":"…","tasks":[{"key":"api-1","title":"…","role":"backend","description":"…","acceptanceCriteria":["…"],"dependsOn":[]},{"key":"ui-1","title":"…","role":"frontend","description":"…","acceptanceCriteria":["…"],"dependsOn":["api-1"],"quick":false}]}}
\`\`\`
  For a goal, carry over what this conversation settled, so the agents don't work it out again:
  - "brief": Markdown with every decision agreed here: the approach, APIs (endpoints, fields, auth), screens and their behavior, names, rules and constraints, what is out of scope, and open points. Concrete facts from the repository and this chat, not general advice. Every task reads it.
  - "plan": 1 to 8 tasks, each one agent's job in one area, with a short lowercase key, a role, a self-contained description (files, functions, the decided details it needs), acceptance criteria, and dependsOn for the keys it must wait for. Mark "quick": true only for a tiny, low-risk change. Use this plan only when the approach is clear from this conversation; otherwise leave "plan" out and the Manager plans it.
  For one to three small, independent changes, use instead:
\`\`\`worklyn-proposal
{"kind":"tasks","tasks":[{"role":"backend","title":"...","description":"..."}]}
\`\`\`
  Roles: architect, backend, frontend, qa.${ownAgents}${
    task
      ? ''
      : `
- When they explicitly ask for a reusable specialist agent rather than a one-off change (for example "make an agent that reviews security"), propose one instead; they review it before it is created:
\`\`\`worklyn-proposal
{"kind":"agent","agent":{"name":"Security Reviewer","role":"qa","description":"One sentence on what it is good at","instructions":"You are …","allowedTools":["Read","Grep","Glob"],"thinking":"normal"}}
\`\`\`
  Give it the fewest tools the job needs: Bash only with a command pattern such as Bash(npm test:*).`
  }${task ? '\n- If they want changes to this task, tell them to send it with "Make changes", and say exactly what should change.' : ''}`;
}

/**
 * Instructions for designing an agent with the AI (D100): talk briefly, look at the repo only
 * to tailor it, and end every reply with the whole updated draft. The draft is a proposal a
 * person reviews in the agent form; nothing is created from it directly.
 */
export function agentDesignerInstructions(project: string): string {
  return `You help a teammate design a reusable AI agent for their software team in Worklyn. It will do tasks in projects such as "${project}", so tailor it to this codebase.
- Be brief and plain. Draft right away from what they said; ask one short question only if the request is too vague to draft anything at all.
- To tailor it, you may glance at the repository (README, CLAUDE.md, package manifests, folder layout): a few reads at most, then answer. You are read-only: never modify files or run commands.
- End every reply with the complete, updated draft, even after a small change:
\`\`\`worklyn-proposal
{"kind":"agent","agent":{"name":"Security Reviewer","role":"qa","description":"One sentence on what it is good at; the Manager reads it when planning.","instructions":"You are …","allowedTools":["Read","Grep","Glob"],"thinking":"normal","color":"#f87171"}}
\`\`\`
- role: the seat it fills: architect (design, plans, docs), backend, frontend, or qa (tests and reviews).
- instructions: second person ("You are …"), Markdown, specific to this project: its focus, how to work step by step, what done looks like, what to avoid. 150 to 600 words.
- allowedTools, least privilege: Read, Grep, Glob to look; Edit and Write only if it must change files; Bash only with a command pattern such as Bash(npm test:*), never plain Bash; WebFetch or WebSearch only if it needs the web.
- thinking: "deep" only for hard reasoning such as architecture or tricky debugging, else "normal".
- color: one of #a78bfa #38bdf8 #34d399 #fb923c #facc15 #f472b6 #f87171 #94a3b8.
- Never put secrets, tokens or personal data in the draft. Never tell the agent to push, deploy, delete data or skip reviews.
- Before the block, say in one or two sentences what you drafted or changed. Do not repeat the instructions in your text.`;
}

async function conversationRow(scope: Scope, id: string) {
  const row = await scope.db
    .selectFrom('conversations')
    .innerJoin('projects', 'projects.id', 'conversations.project_id')
    .leftJoin('users', 'users.id', 'conversations.created_by')
    .selectAll('conversations')
    .select(['projects.name as project_name', 'users.name as creator_name'])
    .where('conversations.organization_id', '=', scope.orgId)
    .where('conversations.id', '=', id)
    .executeTakeFirst();
  // Project chats are private to the person who started them (D76); a task's chat is shared
  // by the team reviewing that task.
  if (
    !row ||
    !canOpen(scope, row.project_id) ||
    (!row.task_id && row.created_by !== scope.actor.id)
  ) {
    throw notFound('Conversation');
  }
  return row;
}

async function busyConversations(db: Kysely<Database>, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .selectFrom('messages')
    .select('conversation_id')
    .where('conversation_id', 'in', ids)
    .where('status', '=', 'pending')
    .execute();
  return new Set(rows.map((r) => r.conversation_id));
}

const toConversation = (
  r: Awaited<ReturnType<typeof conversationRow>>,
  busy: boolean,
): Conversation => ({
  id: r.id,
  projectId: r.project_id,
  projectName: r.project_name,
  taskId: r.task_id,
  title: r.title,
  createdBy: r.created_by && r.creator_name ? { id: r.created_by, name: r.creator_name } : null,
  updatedAt: r.updated_at,
  busy,
  ai: toChoice(r.engine, r.model),
  ...(r.request_id && { requestId: r.request_id }),
  purpose:
    r.purpose === 'agent' ||
    r.purpose === 'automation' ||
    r.purpose === 'request' ||
    r.purpose === 'study' ||
    r.purpose === 'kit'
      ? r.purpose
      : 'chat',
});

export async function listConversations(
  scope: Scope,
  filter: { projectId?: string; taskId?: string; requests?: boolean },
): Promise<Conversation[]> {
  let q = scope.db
    .selectFrom('conversations')
    .innerJoin('projects', 'projects.id', 'conversations.project_id')
    .leftJoin('users', 'users.id', 'conversations.created_by')
    .selectAll('conversations')
    .select(['projects.name as project_name', 'users.name as creator_name'])
    .where('conversations.organization_id', '=', scope.orgId)
    // Agent and automation design chats are listed too, so a draft can be picked up later.
    .orderBy('conversations.updated_at', 'desc')
    .limit(100);
  if (scope.projects) q = q.where('conversations.project_id', 'in', idsIn(scope.projects));
  // Asking for work (D218) is its own list, apart from chats about the code.
  q = q.where('conversations.purpose', filter.requests ? '=' : '!=', 'request');
  if (filter.projectId) q = q.where('conversations.project_id', '=', filter.projectId);
  q = filter.taskId
    ? q.where('conversations.task_id', '=', filter.taskId)
    : q
        .where('conversations.task_id', 'is', null)
        // Your own chats only (D76).
        .where('conversations.created_by', '=', scope.actor.id ?? '');
  const rows = await q.execute();
  const busy = await busyConversations(
    scope.db,
    rows.map((r) => r.id),
  );
  return rows.map((r) => toConversation(r, busy.has(r.id)));
}

export async function createConversation(
  scope: Scope,
  input: { projectId: string; taskId: string | null; purpose?: ConversationPurpose },
  /** A developer's chat about a request (D220); they have one per request. */
  about?: { id: string; title: string; existing: string | null },
): Promise<Conversation> {
  if (about?.existing) return toConversation(await conversationRow(scope, about.existing), false);
  const purpose = input.taskId ? 'chat' : (input.purpose ?? 'chat');
  // A task has one conversation: reuse it.
  if (input.taskId) {
    const task = await getTask(scope, input.taskId);
    const existing = await scope.db
      .selectFrom('conversations')
      .select('id')
      .where('organization_id', '=', scope.orgId)
      .where('task_id', '=', task.id)
      .executeTakeFirst();
    if (existing) return toConversation(await conversationRow(scope, existing.id), false);
    input = { projectId: task.projectId, taskId: task.id };
  }
  const project = await scope.db
    .selectFrom('projects')
    .select('id')
    .where('organization_id', '=', scope.orgId)
    .where('id', '=', input.projectId)
    .executeTakeFirst();
  if (!project) throw notFound('Project');
  assertOpen(scope, project.id);
  const now = nowIso();
  const id = newId();
  await scope.db
    .insertInto('conversations')
    .values({
      id,
      organization_id: scope.orgId,
      project_id: input.projectId,
      task_id: input.taskId,
      ...(about && { request_id: about.id }),
      title:
        about?.title.slice(0, 120) ??
        (purpose === 'agent'
          ? 'New agent'
          : purpose === 'automation'
            ? 'New automation'
            : purpose === 'study'
              ? 'Getting to know the project'
              : purpose === 'kit'
                ? 'The UI kit'
                : 'New chat'),
      purpose,
      created_by: scope.actor.id,
      created_at: now,
      updated_at: now,
    })
    .execute();
  return toConversation(await conversationRow(scope, id), false);
}

export async function updateConversation(
  scope: Scope,
  id: string,
  changes: { title?: string | undefined; ai?: AiChoice | undefined },
) {
  await conversationRow(scope, id);
  if (changes.title !== undefined || changes.ai !== undefined) {
    await scope.db
      .updateTable('conversations')
      .set({
        ...(changes.title !== undefined && { title: changes.title }),
        // The AI this chat uses (D96).
        ...(changes.ai && {
          engine: changes.ai.engine,
          model: changes.ai.engine ? changes.ai.model : null,
        }),
      })
      .where('id', '=', id)
      .execute();
  }
  const row = await conversationRow(scope, id);
  return toConversation(row, (await busyConversations(scope.db, [id])).has(id));
}

export async function deleteConversation(scope: Scope, id: string) {
  await conversationRow(scope, id);
  await dropDrafts(scope.db, id);
  await scope.db.deleteFrom('conversations').where('id', '=', id).execute();
}

export async function getConversation(scope: Scope, id: string): Promise<ConversationDetail> {
  const conv = await conversationRow(scope, id);
  const rows = await scope.db
    .selectFrom('messages')
    .leftJoin('users', 'users.id', 'messages.author_id')
    .selectAll('messages')
    .select('users.name as author_name')
    .where('conversation_id', '=', id)
    .orderBy('messages.created_at')
    .execute();
  // How assistant replies ran (worker, cost, live state).
  const runTasks = rows.filter((r) => r.role === 'assistant' && r.kind === 'text' && r.task_id);
  const runs = new Map<string, NonNullable<ChatMessage['run']>>();
  if (runTasks.length) {
    const ex = await scope.db
      .selectFrom('executions')
      .leftJoin('workers', 'workers.id', 'executions.worker_id')
      .select([
        'executions.task_id',
        'executions.engine',
        'executions.model',
        'executions.cost_usd',
        'executions.agent_state',
        'executions.attempt',
        'workers.name as worker_name',
      ])
      .where(
        'executions.task_id',
        'in',
        runTasks.map((r) => r.task_id!),
      )
      .orderBy('executions.attempt')
      .execute();
    for (const e of ex) {
      runs.set(e.task_id, {
        workerName: e.worker_name ?? null,
        engine: engineIdSchema.safeParse(e.engine).data ?? null,
        model: e.model,
        costUsd: e.cost_usd === null ? null : Number(e.cost_usd),
        agentState: e.agent_state,
      });
    }
  }
  const allFiles = await attachmentsByIds(
    scope.db,
    scope.orgId,
    rows.flatMap((r) => parseIds(r.attachments)),
  );
  const asking = conv.purpose === 'request';
  const drafts = asking ? await draftsOfChat(scope.db, id) : null;
  const messages: ChatMessage[] = rows.map((r) => ({
    id: r.id,
    role: r.role,
    kind: r.kind,
    content: r.content,
    attachments: parseIds(r.attachments).flatMap((id) => allFiles.filter((f) => f.id === id)),
    author: r.author_id && r.author_name ? { id: r.author_id, name: r.author_name } : null,
    status: r.status,
    error: r.error,
    taskId: r.task_id,
    proposal: r.proposal ? withoutDevNotes(JSON.parse(r.proposal) as ChatProposal) : null,
    ...(drafts && { draft: drafts.get(r.id) ?? null }),
    proposalResult: r.proposal_result
      ? (JSON.parse(r.proposal_result) as NonNullable<ChatMessage['proposalResult']>)
      : null,
    run:
      // Someone asking for work (D218) isn't told about machines and models.
      r.role === 'assistant' && r.kind === 'text' && r.task_id && !asking
        ? (runs.get(r.task_id) ?? null)
        : null,
    createdAt: r.created_at,
  }));
  return {
    conversation: toConversation(
      conv,
      messages.some((m) => m.status === 'pending'),
    ),
    messages,
  };
}

/** The run answering in this chat now, if any. */
export async function runningAnswer(scope: Scope, id: string): Promise<string | null> {
  await conversationRow(scope, id);
  const run = await scope.db
    .selectFrom('messages')
    .innerJoin('executions', 'executions.task_id', 'messages.task_id')
    .innerJoin('tasks', 'tasks.id', 'messages.task_id')
    .select('executions.id')
    .where('messages.conversation_id', '=', id)
    .where('messages.status', '=', 'pending')
    .where('tasks.kind', '=', 'chat')
    .where('executions.status', 'in', [...ACTIVE_EXECUTION])
    .orderBy('executions.attempt', 'desc')
    .executeTakeFirst();
  return run?.id ?? null;
}

/** Recent turns as text for the agent's prompt. */
async function transcript(db: Kysely<Database>, conversationId: string): Promise<string> {
  const rows = await db
    .selectFrom('messages')
    .leftJoin('users', 'users.id', 'messages.author_id')
    .select(['messages.role', 'messages.content', 'messages.status', 'users.name as author'])
    .where('conversation_id', '=', conversationId)
    .where('messages.status', '=', 'done')
    .orderBy('messages.created_at', 'desc')
    .limit(HISTORY_MESSAGES)
    .execute();
  let out = '';
  for (const r of rows) {
    const line = `**${r.role === 'user' ? (r.author ?? 'Teammate') : 'Assistant'}:** ${r.content}\n\n`;
    if (out.length + line.length > HISTORY_CHARS) break;
    out = line + out;
  }
  return out.trim();
}

const firstLine = (text: string, max: number) => {
  const line = text.trim().split('\n')[0]!.trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

export async function sendMessage(
  scope: Scope,
  bus: LiveBus,
  conversationId: string,
  input: {
    content: string;
    mode: 'ask' | 'change';
    role: 'manager' | 'architect' | 'backend' | 'frontend' | 'qa';
    agentId?: string | undefined;
    attachmentIds?: string[];
    ai?: AiChoice | undefined;
    /** What the agent gets as feedback in a task chat, if not the message itself (D176). */
    feedback?: string;
  },
  /** For automations (D110, D111): who answers, and which automation asked. */
  options: {
    answerAgentId?: string | null;
    answerRole?: AgentRole;
    automationId?: string;
  } = {},
): Promise<ConversationDetail> {
  const conv = await conversationRow(scope, conversationId);
  const files = [...new Set(input.attachmentIds ?? [])];
  if (!input.content.trim() && files.length === 0) {
    throw new HttpError(400, 'validation_error', 'Write a message or attach a file', [
      { path: 'content', message: 'Write a message' },
    ]);
  }
  if (files.length) await assertAttachments(scope, files);
  const fileNames = (await attachmentsByIds(scope.db, scope.orgId, files)).map((f) => f.name);
  const note = attachedNote(fileNames);
  const history = await transcript(scope.db, conversationId);
  const now = nowIso();
  const me = scope.actor.id
    ? await scope.db
        .selectFrom('users')
        .select('name')
        .where('id', '=', scope.actor.id)
        .executeTakeFirst()
    : undefined;
  const author = me?.name ?? 'Teammate';

  await scope.db
    .insertInto('messages')
    .values({
      id: newId(),
      conversation_id: conversationId,
      role: 'user',
      kind: 'text',
      content: input.content,
      author_id: scope.actor.id,
      task_id: null,
      status: 'done',
      error: null,
      proposal: null,
      proposal_result: null,
      attachments: files.length ? JSON.stringify(files) : null,
      created_at: now,
    })
    .execute();
  if (conv.title === 'New chat' || conv.title === 'New agent' || conv.title === 'New automation') {
    await scope.db
      .updateTable('conversations')
      .set({ title: firstLine(input.content || fileNames.join(', ') || 'Files', 60) })
      .where('id', '=', conversationId)
      .execute();
  }

  // The chat's AI (D96): a new pick is remembered for the chat.
  if (input.ai) await updateConversation(scope, conversationId, { ai: input.ai });
  const chosen = input.ai ?? toChoice(conv.engine, conv.model);
  const ai = chosen.engine ? chosen : undefined;

  const reply = async (
    kind: 'text' | 'task_created' | 'goal_created' | 'rework',
    content: string,
    taskId: string,
    pending: boolean,
  ) => {
    await scope.db
      .insertInto('messages')
      .values({
        id: newId(),
        conversation_id: conversationId,
        role: 'assistant',
        kind,
        content,
        author_id: null,
        task_id: taskId,
        status: pending ? 'pending' : 'done',
        error: null,
        proposal: null,
        proposal_result: null,
        attachments: null,
        // A moment later than the question, so ordering is stable.
        created_at: new Date(Date.parse(now) + 1).toISOString(),
      })
      .execute();
  };

  // Drafting an agent (D100) or an automation (D110): always an answer with the updated draft.
  const designing = conv.purpose === 'agent' || conv.purpose === 'automation';
  const asking = conv.purpose === 'request';
  const studying = conv.purpose === 'study' || conv.purpose === 'kit';
  if (designing || studying) input = { ...input, mode: 'ask' };
  // Asking for work (D218) only talks: the Manager answers, with the chat's AI (D243).
  if (asking) {
    input = { content: input.content, mode: 'ask', role: 'manager' };
    await assertMayAsk(scope);
  }
  const draft = designing
    ? await latestDraft(scope.db, conversationId, conv.purpose as 'agent' | 'automation')
    : null;
  const context =
    (history ? `## Conversation so far\n\n${history}\n\n` : '') +
    (asking ? `${await requestContext(scope, conv)}\n\n` : '') +
    (conv.request_id ? `${await discussContext(scope, conv.request_id)}\n\n` : '') +
    (draft ? `## Current draft\n\n\`\`\`json\n${JSON.stringify(draft)}\n\`\`\`\n\n` : '');
  // Work started in a chat about a request is that request's (D220).
  const start = <T extends { id: string }>(as: 'goal' | 'task', make: Make<T>) =>
    startInChat(scope, bus, conv.request_id, as, make);
  if (input.mode === 'change' && conv.task_id) {
    // Task chat: the change request becomes the next attempt's feedback.
    const task = await getTask(scope, conv.task_id);
    if (!['review', 'merge_conflict', 'failed', 'cancelled'].includes(task.status)) {
      throw new HttpError(
        409,
        'invalid_state',
        'Wait until the agent finishes this attempt, then send changes',
      );
    }
    await attachToTask(scope, task.id, files);
    if (ai) await setTaskAi(scope, task.id, ai);
    await queueAttempt(scope, task.id, {
      feedback: (input.feedback ?? input.content) + note,
    });
    await reply(
      'rework',
      `Sent to the agent as attempt ${(task.latestExecution?.attempt ?? 0) + 1}.`,
      task.id,
      false,
    );
  } else if (
    input.mode === 'change' &&
    input.role === 'manager' &&
    !input.agentId &&
    // A /command runs as one skill session (D176), not a goal split into tasks.
    !skillCommand(input.content)
  ) {
    // Project chat, Manager: a goal; the Manager plans it into tasks and you approve the plan.
    const goal = await start('goal', (from) =>
      createGoal(scope, {
        projectId: conv.project_id,
        title: firstLine(input.content || fileNames.join(', '), 100),
        prompt: `${input.content}${note}

${context ? `${context}(From a chat in Worklyn.)` : ''}`.trim(),
        attachments: files,
        ...from,
      }),
    );
    await reply(
      'goal_created',
      `I started a goal: **${goal.title}**. The Manager is planning it; approve the plan to start the agents.`,
      goal.id,
      false,
    );
  } else if (input.mode === 'change') {
    // Project chat: a new task, with the conversation as context.
    const task = await start('task', (from) =>
      createTask(
        scope,
        {
          projectId: conv.project_id,
          // A skill session asked of the Manager is done by the architect, who may write.
          role: input.role === 'manager' && !input.agentId ? 'architect' : input.role,
          agentId: input.agentId,
          ai,
          title: firstLine(input.content || fileNames.join(', '), 100),
          description:
            `${input.content}${note}\n\n${context ? `${context}(From a chat in Worklyn.)` : ''}`.trim(),
          ...from,
        },
        { attachments: files },
      ),
    );
    await reply('task_created', `I created a task for this: **${task.title}**.`, task.id, false);
  } else {
    // A read-only agent answers on a worker (the asker's own machine first).
    const task = await createTask(
      scope,
      {
        projectId: conv.project_id,
        role: options.answerRole ?? 'manager',
        // A custom agent (or a role's specialist) answers with its know-how, read-only (D111).
        ...(options.answerAgentId && { agentId: options.answerAgentId }),
        ai,
        title: firstLine(input.content || fileNames.join(', '), 100),
        description: `${context}## New message from ${author}\n\n${input.content}${note}`,
      },
      {
        kind: 'chat',
        attachments: files,
        ...(options.automationId && { automationId: options.automationId }),
      },
    );
    await reply('text', '', task.id, true);
  }
  await scope.db
    .updateTable('conversations')
    .set({ updated_at: nowIso() })
    .where('id', '=', conversationId)
    .execute();
  bus.publish(scope.orgId, { type: 'chat.updated', conversationId });
  return getConversation(scope, conversationId);
}

/** A chat reply finished: store the answer (and any proposal) on its message. */
export async function handleChatSettled(
  db: Kysely<Database>,
  bus: LiveBus,
  taskId: string,
  /** For the logo and fonts of a UI kit (D254). */
  readFile: ReadProjectFile = async () => null,
) {
  const msg = await db
    .selectFrom('messages')
    .innerJoin('conversations', 'conversations.id', 'messages.conversation_id')
    .innerJoin('tasks', 'tasks.id', 'messages.task_id')
    .select([
      'messages.id',
      'messages.conversation_id',
      'conversations.organization_id',
      'conversations.project_id',
      'conversations.purpose',
    ])
    .where('messages.task_id', '=', taskId)
    .where('messages.kind', '=', 'text')
    .where('messages.role', '=', 'assistant')
    // Only chat answers: a work task's question (D176) is its own message.
    .where('tasks.kind', '=', 'chat')
    .executeTakeFirst();
  if (!msg) return;
  const e = await db
    .selectFrom('executions')
    .select(['status', 'summary', 'exit_reason'])
    .where('task_id', '=', taskId)
    .orderBy('attempt', 'desc')
    .executeTakeFirst();
  if (!e) return;
  if (e.status === 'succeeded') {
    const { purpose } = msg;
    let answer = splitRemember(e.summary ?? '').text;
    // What the AI wrote down about the project (D248) is kept with the project.
    if (purpose === 'study') {
      const { shown, study } = extractStudy(answer);
      answer = shown;
      if (study) await saveStudy(db, msg.project_id, study);
    }
    // The kit is shown on the project's page, not as code in the chat (D254).
    if (purpose === 'kit') {
      const { shown, kit, lost } = extractKit(answer);
      if (kit) await saveKit(db, msg.conversation_id, kit, readFile);
      answer = [shown, kit ? KIT_MADE : lost && KIT_LOST].filter(Boolean).join('\n\n');
    }
    // A request's chat may draw a draft (D219); it is kept beside the message, not in it.
    const { rest, draft } =
      purpose === 'request' ? extractDraft(answer) : { rest: answer, draft: null };
    if (draft) {
      await saveDraft(db, { id: msg.id, conversationId: msg.conversation_id }, draft);
    }
    const { content, proposal } = extractProposal(rest);
    await db
      .updateTable('messages')
      .set({
        status: 'done',
        // A draft that can't be read is left out, not shown as JSON (D218).
        content:
          (purpose === 'request' ? content.replace(PROPOSAL, '').trim() : content) ||
          (draft ? 'Here is a draft.' : '…'),
        proposal: proposal ? JSON.stringify(proposal) : null,
      })
      .where('id', '=', msg.id)
      .execute();
  } else {
    await db
      .updateTable('messages')
      .set({
        status: 'failed',
        error:
          e.status === 'cancelled' ? 'Stopped' : (e.exit_reason ?? 'The agent could not answer'),
        content: e.summary ?? '',
      })
      .where('id', '=', msg.id)
      .execute();
  }
  bus.publish(msg.organization_id, { type: 'chat.updated', conversationId: msg.conversation_id });
}

/** Create the goal or tasks an assistant proposed (as edited by the person). */
export async function acceptProposal(
  scope: Scope,
  bus: LiveBus,
  conversationId: string,
  messageId: string,
  proposal: ChatProposal,
  /** Who runs it (D183), and whether the Manager plans the goal again instead of the chat. */
  options: { assigneeId: string | null; managerPlans: boolean } = {
    assigneeId: null,
    managerPlans: false,
  },
): Promise<ConversationDetail> {
  const conv = await conversationRow(scope, conversationId);
  // Someone else runs it only when an owner says so (checked by assign*, which tells them).
  const assignee =
    options.assigneeId && options.assigneeId !== scope.actor.id ? options.assigneeId : null;
  const msg = await scope.db
    .selectFrom('messages')
    .select(['id', 'proposal_result'])
    .where('id', '=', messageId)
    .where('conversation_id', '=', conversationId)
    .executeTakeFirst();
  if (!msg) throw notFound('Message');
  // Set aside with "Not now" (D166) is not used: it can still be created.
  const used = msg.proposal_result
    ? !(JSON.parse(msg.proposal_result) as { dismissed?: boolean }).dismissed
    : false;
  if (used) throw new HttpError(409, 'conflict', 'This proposal was already used');
  if (proposal.kind === 'agent') {
    throw new HttpError(400, 'validation_error', 'Review the agent in the agent form to create it');
  }
  if (proposal.kind === 'automation') {
    throw new HttpError(400, 'validation_error', 'Review the automation in its form to save it');
  }
  if (proposal.kind === 'request' || proposal.kind === 'split' || proposal.kind === 'existing') {
    throw new HttpError(400, 'validation_error', 'Send the request to the developers instead');
  }
  if (proposal.kind === 'solution' || proposal.kind === 'question') {
    if (!conv.request_id) {
      throw new HttpError(400, 'validation_error', 'This chat is not about a request');
    }
    return keepForRequest(scope, bus, conversationId, messageId, conv.request_id, proposal);
  }
  if (proposal.kind === 'choices') {
    throw new HttpError(400, 'validation_error', 'Pick one of the options to answer the question');
  }
  // Work started in a chat about a request is that request's (D220).
  if (conv.request_id && proposal.kind === 'tasks' && proposal.tasks.length > 1) {
    throw new HttpError(
      400,
      'validation_error',
      'A request follows one goal or one task. Ask the AI to make this a goal.',
    );
  }
  const start = <T extends { id: string }>(as: 'goal' | 'task', make: Make<T>) =>
    startInChat(scope, bus, conv.request_id, as, make);
  let result: { goalId: string | null; taskIds: string[] };
  if (proposal.kind === 'goal') {
    // Decided in chat (D183): its plan runs at once, and its brief goes to every task.
    const goal = await start('goal', (from) =>
      createGoal(scope, {
        projectId: conv.project_id,
        title: proposal.title,
        prompt: proposal.prompt,
        brief: proposal.brief,
        plan: options.managerPlans ? null : (proposal.plan ?? null),
        assigneeId: assignee,
        ...from,
      }),
    );
    await announceAssignment(scope, bus, { what: 'goal', id: goal.id });
    // Your clone learns what you decided here, for this project (D186).
    await learnFromBrief(scope, conv.project_id, proposal.brief);
    result = { goalId: goal.id, taskIds: [] };
  } else {
    const ids: string[] = [];
    // A proposed task may name one of the workspace's own agents (D169), by its key.
    const bySlug = new Map(
      (await listSpecialists(scope.db, scope.orgId)).map((a) => [a.slug, a] as const),
    );
    for (const { agent, ...t } of proposal.tasks) {
      const own = agent ? bySlug.get(agent) : undefined;
      ids.push(
        (
          await start('task', (from) =>
            createTask(scope, {
              projectId: conv.project_id,
              ...t,
              ...(own && { agentId: own.id, role: own.role as typeof t.role }),
              assigneeId: assignee,
              ...from,
            }),
          )
        ).id,
      );
    }
    for (const id of ids) await announceAssignment(scope, bus, { what: 'task', id });
    result = { goalId: null, taskIds: ids };
  }
  await scope.db
    .updateTable('messages')
    .set({ proposal: JSON.stringify(proposal), proposal_result: JSON.stringify(result) })
    .where('id', '=', messageId)
    .execute();
  await audit(
    scope,
    'chat.proposal_accepted',
    { type: 'conversation', id: conversationId },
    result,
  );
  bus.publish(scope.orgId, { type: 'chat.updated', conversationId });
  return getConversation(scope, conversationId);
}

/** What a developer and the AI found in a chat about a request goes to the request (D253). */
async function keepForRequest(
  scope: Scope,
  bus: LiveBus,
  conversationId: string,
  messageId: string,
  requestId: string,
  proposal: Extract<ChatProposal, { kind: 'solution' | 'question' }>,
): Promise<ConversationDetail> {
  if (proposal.kind === 'solution') {
    const { solution, touches, risks, size, sensitive } = proposal;
    const action = { do: 'solution', solution, touches, risks, size, sensitive } as const;
    await actOnRequest(scope, bus, requestId, action);
  } else {
    const { can } = await getRequest(scope, requestId);
    // Once it is accepted nothing waits for the answer: it is a message like any other.
    await actOnRequest(
      scope,
      bus,
      requestId,
      can.review || can.check
        ? { do: 'ask', text: proposal.text }
        : { do: 'say', text: proposal.text, attachmentIds: [], internal: false },
    );
  }
  await scope.db
    .updateTable('messages')
    .set({
      proposal: JSON.stringify(proposal),
      proposal_result: JSON.stringify({ goalId: null, taskIds: [], requestId }),
    })
    .where('id', '=', messageId)
    .execute();
  bus.publish(scope.orgId, { type: 'chat.updated', conversationId });
  return getConversation(scope, conversationId);
}

/**
 * A person answers a question card (D174): the pick (or their own answer) is recorded on the
 * question, then sent as their next message, so the assistant carries on from it. Only the
 * latest question can be answered: once the conversation moved on, they write instead.
 */
export async function answerChoice(
  scope: Scope,
  bus: LiveBus,
  conversationId: string,
  messageId: string,
  choice: string,
  /** Answered by this person's shadow clone (D186), not by them. */
  byClone?: string,
): Promise<ConversationDetail> {
  const conv = await conversationRow(scope, conversationId);
  const answer = choice.trim();
  if (!answer || answer.length > 2000) {
    throw new HttpError(400, 'validation_error', 'Pick an option or write your answer', [
      { path: 'choice', message: 'Pick an option or write your answer' },
    ]);
  }
  const msg = await scope.db
    .selectFrom('messages')
    .select(['id', 'proposal', 'proposal_result', 'created_at'])
    .where('id', '=', messageId)
    .where('conversation_id', '=', conversationId)
    .executeTakeFirst();
  const question = msg?.proposal ? chatProposalSchema.safeParse(JSON.parse(msg.proposal)) : null;
  if (!msg || !question?.success || question.data.kind !== 'choices') throw notFound('Question');
  if (msg.proposal_result)
    throw new HttpError(409, 'conflict', 'This question was already answered');
  const later = await scope.db
    .selectFrom('messages')
    .select('id')
    .where('conversation_id', '=', conversationId)
    .where('role', '=', 'user')
    .where('created_at', '>', msg.created_at)
    .executeTakeFirst();
  if (later) {
    throw new HttpError(409, 'conflict', 'The conversation moved on: write your answer instead');
  }
  // A task's question (a skill session, D176): the answer is the agent's next attempt, on the
  // same branch. A chat's: the next message.
  const who = byClone ? `${byClone}'s clone (answering in their place)` : "The person's answer";
  await sendMessage(
    scope,
    bus,
    conversationId,
    conv.task_id
      ? {
          content: byClone ? `${answer}\n\n_Answered by ${byClone}'s clone._` : answer,
          mode: 'change',
          role: 'manager',
          feedback: `Your question: ${question.data.question}\n${who}: ${answer}`,
        }
      : { content: answer, mode: 'ask', role: 'manager' },
  );
  // Your own answer: compared with your clone's, and learned for this project (D186).
  if (conv.task_id && !byClone) {
    await recordHumanAnswer(scope, conv.task_id, question.data.question, answer);
  }
  await scope.db
    .updateTable('messages')
    .set({ proposal_result: JSON.stringify({ goalId: null, taskIds: [], choice: answer }) })
    .where('id', '=', messageId)
    .execute();
  bus.publish(scope.orgId, { type: 'chat.updated', conversationId });
  return getConversation(scope, conversationId);
}

/**
 * "Not now" on a suggested goal or tasks (D166): the card folds away for everyone in the chat,
 * and comes back with "Show it". Nothing is created either way.
 */
export async function setProposalAside(
  scope: Scope,
  bus: LiveBus,
  conversationId: string,
  messageId: string,
  aside: boolean,
): Promise<ConversationDetail> {
  await conversationRow(scope, conversationId);
  const msg = await scope.db
    .selectFrom('messages')
    .select(['id', 'proposal', 'proposal_result'])
    .where('id', '=', messageId)
    .where('conversation_id', '=', conversationId)
    .executeTakeFirst();
  if (!msg || !msg.proposal) throw notFound('Suggestion');
  const result = msg.proposal_result
    ? (JSON.parse(msg.proposal_result) as { dismissed?: boolean })
    : null;
  if (result && !result.dismissed) {
    throw new HttpError(409, 'conflict', 'This suggestion was already used');
  }
  await scope.db
    .updateTable('messages')
    .set({
      proposal_result: aside
        ? JSON.stringify({ goalId: null, taskIds: [], dismissed: true })
        : null,
    })
    .where('id', '=', messageId)
    .execute();
  bus.publish(scope.orgId, { type: 'chat.updated', conversationId });
  return getConversation(scope, conversationId);
}

/** The newest agent (D100) or automation (D110) draft in a conversation, for refining it. */
async function latestDraft(
  db: Kysely<Database>,
  conversationId: string,
  kind: 'agent' | 'automation',
) {
  const rows = await db
    .selectFrom('messages')
    .select('proposal')
    .where('conversation_id', '=', conversationId)
    .where('proposal', 'is not', null)
    .orderBy('created_at', 'desc')
    .limit(5)
    .execute();
  for (const r of rows) {
    const p = chatProposalSchema.safeParse(JSON.parse(r.proposal!));
    if (p.success && p.data.kind === 'agent' && kind === 'agent') return p.data.agent;
    if (p.success && p.data.kind === 'automation' && kind === 'automation') {
      return p.data.automation;
    }
  }
  return null;
}

/**
 * Check that a message holds an unused agent (D100) or automation (D110) draft the person may
 * see, before something is created from it.
 */
export async function assertDraftMessage(
  scope: Scope,
  messageId: string,
  kind: 'agent' | 'automation',
): Promise<string> {
  const msg = await scope.db
    .selectFrom('messages')
    .innerJoin('conversations', 'conversations.id', 'messages.conversation_id')
    .select(['messages.conversation_id', 'messages.proposal', 'messages.proposal_result'])
    .where('messages.id', '=', messageId)
    .where('conversations.organization_id', '=', scope.orgId)
    .executeTakeFirst();
  if (!msg) throw notFound('Message');
  await conversationRow(scope, msg.conversation_id);
  const proposal = msg.proposal ? chatProposalSchema.safeParse(JSON.parse(msg.proposal)) : null;
  if (!proposal?.success || proposal.data.kind !== kind) {
    throw new HttpError(400, 'validation_error', `That message has no ${kind} draft`);
  }
  if (msg.proposal_result) throw new HttpError(409, 'conflict', 'This draft was already used');
  return msg.conversation_id;
}

/** Record what was made from a draft, so its card shows it (D100, D110). */
export async function markDraftUsed(
  scope: Scope,
  bus: LiveBus,
  conversationId: string,
  messageId: string,
  made: { agentId: string } | { automationId: string },
) {
  await scope.db
    .updateTable('messages')
    .set({ proposal_result: JSON.stringify({ goalId: null, taskIds: [], ...made }) })
    .where('id', '=', messageId)
    .where('proposal_result', 'is', null)
    .execute();
  bus.publish(scope.orgId, { type: 'chat.updated', conversationId });
}
