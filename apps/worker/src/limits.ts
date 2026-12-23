/**
 * How much of its plan each coding AI has used (D199), asked of the AI itself on this machine.
 * Nothing here sends a prompt, and only percentages and reset times leave the machine.
 */
import type { EngineId, PlanWindow } from '@worklyn/shared';
import { agentEnv } from './agent-env.js';
import { isObj, str, type Json } from './agent-process.js';
import { STRICT_ENV } from './copilot.js';
import { converse, frame, objects, parse, unframe } from './models.js';

/** The windows that say something usable; a number that isn't one is left out, never guessed. */
function windowsOf(
  found: { kind: PlanWindow['kind']; name?: string; used: unknown; resetsAt: unknown }[],
): PlanWindow[] {
  return found
    .flatMap(({ kind, name, used, resetsAt }) => {
      if (typeof used !== 'number' || !Number.isFinite(used) || used < 0) return [];
      // Seconds since 1970 (Codex) or an ISO date (the others).
      const reset =
        typeof resetsAt === 'number' ? resetsAt * 1000 : Date.parse(str(resetsAt) || 'none');
      return [
        {
          kind,
          name: name?.trim().slice(0, 80) || null,
          usedPercent: Math.min(100, used),
          resetsAt: Math.abs(reset) < 8e15 ? new Date(reset).toISOString() : null,
        },
      ];
    })
    .slice(0, 12);
}

/** The complete JSON lines in what was received so far. */
const lines = (all: Buffer): Json[] =>
  all.toString('utf8').split('\n').slice(0, -1).map(parse).filter(isObj);

/** Claude Code's "get_usage" control request; what its own /usage shows. */
async function claudeLimits(command: string[]): Promise<PlanWindow[] | null> {
  const args =
    '-p --input-format stream-json --output-format stream-json --verbose --strict-mcp-config --no-session-persistence';
  const ask = (request_id: string, subtype: string) =>
    `${JSON.stringify({ type: 'control_request', request_id, request: { subtype } })}\n`;
  const answer = await converse(
    command,
    [...args.split(' '), '--setting-sources', ''],
    agentEnv(process.env, { CLAUDE_CODE_ENTRYPOINT: 'worklyn' }),
    // Left open: it stops at the end of its input, before the answer is there.
    (stdin) => stdin.write(ask('hello', 'initialize') + ask('usage', 'get_usage')),
    (all) =>
      lines(all)
        .filter((m) => m.type === 'control_response' && isObj(m.response))
        .map((m) => m.response as Json)
        .find((r) => r.request_id === 'usage'),
  );
  const usage = answer?.subtype === 'success' && isObj(answer.response) ? answer.response : null;
  if (!usage) return null;
  // An API key or a cloud provider has no plan.
  if (usage.rate_limits_available === false) return [];
  if (!isObj(usage.rate_limits)) return null;
  const limits = usage.rate_limits;
  if (Array.isArray(limits.limits)) {
    return windowsOf(
      objects(limits.limits).flatMap((l) => {
        const kind = l.group === 'session' || l.group === 'weekly' ? l.group : 'other';
        const scope = isObj(l.scope) ? l.scope : null;
        const name = scope
          ? [scope.model, scope.surface, scope]
              .filter(isObj)
              .map((s) => str(s.display_name) || str(s.label))
              .find(Boolean)
          : undefined;
        // For one model, but which one it doesn't say: better not shown than mistaken for all.
        if (!name && (scope || l.kind === 'weekly_scoped')) return [];
        return [{ kind, ...(name && { name }), used: l.percent, resetsAt: l.resets_at } as const];
      }),
    );
  }
  return windowsOf(
    (['five_hour', 'seven_day'] as const).flatMap((key) => {
      const l = limits[key];
      if (!isObj(l)) return [];
      const kind = key === 'five_hour' ? 'session' : 'weekly';
      return [{ kind, used: l.utilization, resetsAt: l.resets_at } as const];
    }),
  );
}

const DAY = 1440;
/** What Codex calls a window by its length in minutes. */
const windowKind = (minutes: unknown): PlanWindow['kind'] =>
  typeof minutes !== 'number'
    ? 'other'
    : minutes < DAY
      ? 'session'
      : minutes === DAY
        ? 'daily'
        : minutes === 7 * DAY
          ? 'weekly'
          : minutes >= 28 * DAY && minutes <= 31 * DAY
            ? 'monthly'
            : 'other';

/** Codex's app server, which its own editor extensions use (account/rateLimits/read). */
async function codexLimits(command: string[]): Promise<PlanWindow[] | null> {
  const clientInfo = { name: 'worklyn', title: 'Worklyn', version: '1' };
  const messages = [
    { id: 1, method: 'initialize', params: { clientInfo } },
    { method: 'initialized' },
    { id: 2, method: 'account/rateLimits/read' },
  ];
  const answer = await converse(
    command,
    ['app-server'],
    agentEnv(process.env, {}, 'codex'),
    (stdin) =>
      stdin.write(messages.map((m) => `${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`).join('')),
    (all) => lines(all).find((m) => m.id === 2),
  );
  if (!answer) return null;
  if (!isObj(answer.result)) {
    // An API key has no plan, and Codex says so; any other trouble may be over next time.
    const why = isObj(answer.error) ? str(answer.error.message) : '';
    return /api key|chatgpt auth/i.test(why) ? [] : null;
  }
  const { rateLimits, rateLimitsByLimitId: byId } = answer.result;
  const all = isObj(byId) && Object.keys(byId).length ? Object.values(byId) : [rateLimits];
  return windowsOf(
    objects(all).flatMap((limit) =>
      objects([limit.primary, limit.secondary]).map((w) => ({
        kind: windowKind(w.windowDurationMins),
        name: str(limit.limitName),
        used: w.usedPercent,
        resetsAt: w.resetsAt,
      })),
    ),
  );
}

const COPILOT_NAMES: Record<string, string> = {
  premium_interactions: 'Premium requests',
  chat: 'Chat',
  completions: 'Completions',
};

/** Copilot's monthly allowances, over the connection its SDK uses (account.getQuota). */
async function copilotLimits(command: string[]): Promise<PlanWindow[] | null> {
  let asked = false;
  const answer = await converse(
    command,
    ['--headless', '--no-auto-update', '--stdio'],
    agentEnv(process.env, STRICT_ENV, 'copilot'),
    (stdin) => stdin.write(frame({ id: 1, method: 'connect', params: {} })),
    (all, stdin) => {
      const answers = unframe(all).filter((m) => m.method === undefined);
      if (!asked && answers.some((m) => m.id === 1)) {
        asked = true;
        stdin.write(frame({ id: 2, method: 'account.getQuota', params: {} }));
      }
      return answers.find((m) => m.id === 2);
    },
  );
  const quotas = isObj(answer?.result) ? answer.result.quotaSnapshots : null;
  if (!isObj(quotas)) return null;
  return windowsOf(
    Object.entries(quotas).flatMap(([key, q]) => {
      if (!isObj(q) || q.isUnlimitedEntitlement === true) return [];
      const [used, of] = [Number(q.usedRequests ?? NaN), Number(q.entitlementRequests ?? NaN)];
      // Counted from the requests: whether its own percentage is 0-1 or 0-100 depends on the version.
      if (!(of > 0)) return [];
      const name = COPILOT_NAMES[key] ?? key.replace(/_/g, ' ');
      return [{ kind: 'monthly' as const, name, used: (used / of) * 100, resetsAt: q.resetDate }];
    }),
  );
}

/** How much of the plan is used; [] when there is no plan limit, null when it can't say now. */
export function readPlanLimits(id: EngineId, command: string[]): Promise<PlanWindow[] | null> {
  switch (id) {
    case 'claude':
      return claudeLimits(command);
    case 'codex':
      return codexLimits(command);
    case 'copilot':
      return copilotLimits(command);
    // OpenCode has one per provider, or none; Gemini CLI has no way to ask; what Antigravity's
    // "agy usage --json" prints isn't documented, and a wrong number is worse than none.
    case 'opencode':
    case 'gemini':
    case 'antigravity':
      return Promise.resolve(null);
  }
}
