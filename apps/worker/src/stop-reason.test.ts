import { describe, expect, it } from 'vitest';
import { resultSubtype, stopReason } from './claude.js';

describe('why a run stopped (D130)', () => {
  it('reads how Claude Code ended the run', () => {
    const line = JSON.stringify({ type: 'result', subtype: 'error_max_turns', num_turns: 81 });
    expect(resultSubtype(line)).toBe('error_max_turns');
    expect(resultSubtype(JSON.stringify({ type: 'assistant' }))).toBeNull();
    expect(resultSubtype('not json')).toBeNull();
  });

  it('says the turn limit was reached, that the work is saved, and what to do', () => {
    const reason = stopReason('error_max_turns', 80)!;
    expect(reason).toContain('all its 80 turns');
    expect(reason).toContain('work so far is saved');
    expect(reason).toContain('more turns in Agents');
  });

  it('leaves real errors to what the agent said', () => {
    expect(stopReason('error_during_execution', 80)).toBeNull();
    expect(stopReason(null, 80)).toBeNull();
  });
});
