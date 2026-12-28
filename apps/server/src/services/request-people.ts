import type { AskingSettings, Conversation, RequestLanguage } from '@worklyn/shared';
import { keptNotesSchema, requestLanguageSchema, REQUEST_LANGUAGES } from '@worklyn/shared';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import { HttpError, notFound } from '../http/errors.js';
import { createConversation } from './chat.js';
import type { Scope } from './context.js';
import { askedToday, asksAllowed } from './request-chat.js';
import { aroundIt, FROM_OUTSIDE, getRequest } from './requests.js';

/* ---------- Settings of the person who asks (D220) ---------- */

export async function askingSettings(scope: Scope): Promise<AskingSettings> {
  const me = await scope.db
    .selectFrom('users')
    .select(['request_news', 'ai_language'])
    .where('organization_id', '=', scope.orgId)
    .where('id', '=', scope.actor.id ?? '')
    .executeTakeFirst();
  if (!me) throw notFound('Person');
  return {
    news: me.request_news === 'needs' ? 'needs' : 'all',
    language: requestLanguageSchema.nullable().catch(null).parse(me.ai_language),
    asked: await askedToday(scope),
    limit: await asksAllowed(scope),
  };
}

export async function setAskingSettings(
  scope: Scope,
  input: { news?: 'all' | 'needs' | undefined; language?: RequestLanguage | null | undefined },
): Promise<AskingSettings> {
  const set = {
    ...(input.news && { request_news: input.news }),
    ...(input.language !== undefined && { ai_language: input.language }),
  };
  if (Object.keys(set).length) {
    await scope.db
      .updateTable('users')
      .set(set)
      .where('organization_id', '=', scope.orgId)
      .where('id', '=', scope.actor.id ?? '')
      .execute();
  }
  return askingSettings(scope);
}

/** One line for the AI when the person chose a language; only names from our own list. */
export async function languageLine(db: Kysely<Database>, userId: string | null): Promise<string> {
  if (!userId) return '';
  const row = await db
    .selectFrom('users')
    .select('ai_language')
    .where('id', '=', userId)
    .executeTakeFirst();
  const code = requestLanguageSchema.safeParse(row?.ai_language);
  return code.success
    ? `They chose to read in ${REQUEST_LANGUAGES[code.data]}: write everything for them in it, whatever language they write in. "dev" stays in English.`
    : '';
}

/* ---------- Talking it through with the AI first ---------- */

/** A developer's own chat about a request: the normal chat, which knows the request. */
export async function discussRequest(scope: Scope, id: string): Promise<Conversation> {
  const r = await getRequest(scope, id);
  if (!r.dev) throw new HttpError(403, 'forbidden', 'Only developers can do this');
  const mine = await scope.db
    .selectFrom('conversations')
    .select('id')
    .where('request_id', '=', id)
    .where('created_by', '=', scope.actor.id)
    .orderBy('created_at', 'desc')
    .executeTakeFirst();
  return createConversation(
    scope,
    { projectId: r.projectId, taskId: null },
    { id, title: `R-${r.number}: ${r.title}`, existing: mine?.id ?? null },
  );
}

const FENCE = '```';

/** What the AI knows in that chat, with each question: how the request is now. */
export async function discussContext(scope: Scope, requestId: string): Promise<string> {
  const r = await scope.db
    .selectFrom('requests')
    .leftJoin('users', 'users.id', 'requests.created_by')
    .leftJoin('clients', 'clients.id', 'requests.client_id')
    .selectAll('requests')
    .select(['users.name as by_name', 'clients.name as client_name'])
    .where('requests.organization_id', '=', scope.orgId)
    .where('requests.id', '=', requestId)
    .executeTakeFirst();
  if (!r) return '';
  const talk = await scope.db
    .selectFrom('request_events')
    .leftJoin('users', 'users.id', 'request_events.actor_id')
    .select(['request_events.text', 'users.name'])
    .where('request_id', '=', requestId)
    .where('request_events.kind', 'in', ['said', 'asked', 'answered', 'change_asked', 'passed'])
    .where('request_events.text', '!=', '')
    .where('request_events.removed_at', 'is', null)
    .orderBy('request_events.created_at')
    .execute();
  const n = keptNotesSchema.parse(JSON.parse(r.dev_notes));
  return [
    `## The request this chat is about
R-${r.number}, from ${r.by_name ?? 'a former member'}${r.client_name ? ` (client: ${r.client_name})` : ''}, who doesn't build software. It is ${r.status}. The person you talk with is the developer who decides how to build it.`,
    r.client_name && FROM_OUTSIDE,
    `### ${r.title}\n${r.why}`,
    `### Done when\n${(JSON.parse(r.done_when) as string[]).map((d) => `- ${d}`).join('\n')}`,
    (r.due_on ?? r.due) && `### Wanted by\n${r.due_on ?? r.due}`,
    await aroundIt(scope.db, r),
    (n.touches || n.plan || n.risks) &&
      `### ${n.agreed ? 'The solution a developer saved' : 'First look (check it against the code)'}\n${[n.touches, n.plan, n.risks].filter(Boolean).join('\n')}`,
    talk.length > 0 &&
      `### What was said about it\n${talk
        .map((t) => `- ${t.name ?? 'Someone'}: ${t.text}`)
        .join('\n')
        .slice(-6_000)}`,
    r.draft_id && 'The draft the person confirmed is attached as agreed-draft.html.',
    `Help the developer understand it, check it against the code and find the best way to build it. When they want it built, propose one goal, or one task when it is small: never several separate tasks, because this request follows what is started here. Put every "done when" point in it.`,
    `Nothing you say here reaches the request by itself. Two more blocks are for that; the developer reads them, edits them and presses the button. Only one block in a reply, at its very end.
- When you two settled how to build it, or they ask to write the solution down: short Markdown with what changes, where and in what order, so another developer or agent can build it without this chat. size: S, M or L. sensitive: true for payments, personal data, access or legal rules.
${FENCE}worklyn-proposal
{"kind":"solution","solution":"…","touches":"main files or screens","risks":"what could go wrong","size":"M","sensitive":false}
${FENCE}
- When only the person who asked can answer something: one short message to them in plain words, without code or technical names, in the language they wrote the request in.
${FENCE}worklyn-proposal
{"kind":"question","text":"…"}
${FENCE}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}
