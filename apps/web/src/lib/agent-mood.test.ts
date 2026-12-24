import { expect, it } from 'vitest';
import { moodOf } from './agent-mood';

it('shows how a task stands on its agent (D211)', () => {
  const run = (agentState: 'editing') => ({ agentState });
  expect(moodOf({ status: 'running', latestExecution: run('editing') })).toBe('editing');
  // Just started: nothing reported yet.
  expect(moodOf({ status: 'running', latestExecution: null })).toBe('thinking');
  expect(moodOf({ status: 'review', latestExecution: null })).toBe('waiting_review');
  expect(moodOf({ status: 'merged', latestExecution: null })).toBe('done');
  expect(moodOf({ status: 'merge_conflict', latestExecution: null })).toBe('failed');
  // Sent back: the last run's state is old news.
  expect(moodOf({ status: 'ready', latestExecution: run('editing') })).toBe('idle');
});
