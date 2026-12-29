import { useMemo } from 'react';
import type { AgentRole, Task } from '@worklyn/shared';
import type { AgentMood } from '@/components/agent-avatar';
import { moodOf } from '@/lib/agent-mood';
import { useAgents, useTaskPage } from '@/lib/queries';

/** The most recently active work; the crew and the day are both read from it. */
export function useRecentWork(): Task[] {
  const page = useTaskPage({ page: 0, pageSize: 50 });
  return useMemo(() => page.data?.items ?? [], [page.data]);
}

const DOING: Partial<Record<AgentMood, string>> = {
  thinking: 'Thinking',
  editing: 'Editing files',
  running: 'Running commands',
};
export const doingOf = (t: Task) =>
  // Why it waits, when the server knows (D256): "a machine with Gemini CLI" never comes by itself.
  t.status === 'ready'
    ? (t.latestExecution?.waitReason ?? 'Waiting to start')
    : (DOING[moodOf(t)] ?? 'Working');

const keyOf = (role: AgentRole, agentId: string | null) => agentId ?? role;

/** Who works now, one line for each job, and which agents are free. */
export function useCrew() {
  const work = useRecentWork();
  const agents = useAgents().data;
  return useMemo(() => {
    const busy = work.filter((t) => t.status === 'running' || t.status === 'ready');
    const taken = new Set(busy.map((t) => keyOf(t.role, t.agentId)));
    const free = (agents ?? []).filter((a) => !taken.has(a.custom ? a.id : a.role));
    return { busy, free };
  }, [work, agents]);
}

export interface Lane {
  key: string;
  role: AgentRole;
  agentId: string | null;
  runs: { task: Task; from: number; to: number; live: boolean }[];
}

/** One row for each agent that worked today, with the last run of each task. */
export function lanesOf(work: Task[], now: number): Lane[] {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const lanes = new Map<string, Lane>();
  for (const task of work) {
    const e = task.latestExecution;
    if (!e?.startedAt) continue;
    const live = task.status === 'running' && !e.endedAt;
    const to = live ? now : e.endedAt ? Date.parse(e.endedAt) : null;
    if (to === null || to < midnight) continue;
    const key = keyOf(task.role, task.agentId);
    const lane = lanes.get(key) ?? { key, role: task.role, agentId: task.agentId, runs: [] };
    lane.runs.push({ task, from: Math.max(midnight, Date.parse(e.startedAt)), to, live });
    lanes.set(key, lane);
  }
  for (const l of lanes.values()) l.runs.sort((a, b) => a.from - b.from);
  return [...lanes.values()].sort((a, b) => a.runs[0]!.from - b.runs[0]!.from);
}

const HOUR = 3_600_000;
/** The hours to show: a working day, longer when work began earlier or goes on later. */
export function dayOf(lanes: Lane[], now: number): { from: number; to: number } {
  const at = (h: number) => new Date(now).setHours(h, 0, 0, 0);
  const first = Math.min(...lanes.flatMap((l) => l.runs.map((r) => r.from)), now);
  const floor = (t: number) => new Date(t).setMinutes(0, 0, 0);
  const from = Math.min(at(8), floor(first));
  const to = Math.min(Math.max(at(18), floor(now) + 2 * HOUR), at(24));
  return { from, to };
}
