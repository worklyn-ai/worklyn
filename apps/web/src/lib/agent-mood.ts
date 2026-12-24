import type { AgentState, Task } from '@worklyn/shared';

/** What an agent's face shows for a task (D211): what it is doing, or how the task stands. */
export function moodOf(
  task: Pick<Task, 'status'> & { latestExecution: { agentState: AgentState } | null },
): AgentState | 'done' {
  switch (task.status) {
    case 'running':
      return task.latestExecution?.agentState ?? 'thinking';
    case 'review':
      return 'waiting_review';
    case 'accepted':
    case 'merged':
      return 'done';
    case 'failed':
    case 'merge_conflict':
      return 'failed';
    default:
      return 'idle';
  }
}
