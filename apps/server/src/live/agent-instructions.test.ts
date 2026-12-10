import { describe, expect, it } from 'vitest';
import { chatInstructions } from '../services/chat.js';
import { mayChangeServices } from '../services/run-writes.js';
import { connectorInstruction, flowInstructionFor } from './worker-hub.js';

describe('changes in Flow and services from tasks and chats (D168, D169)', () => {
  it('lets work tasks change services, chats unless set to suggest, and never planning', () => {
    expect(mayChangeServices('work')).toBe(true);
    expect(mayChangeServices('chat', 'auto')).toBe(true);
    expect(mayChangeServices('chat', 'direct')).toBe(true);
    expect(mayChangeServices('chat', 'suggest')).toBe(false);
    for (const kind of ['plan', 'check']) expect(mayChangeServices(kind, 'direct')).toBe(false);
  });

  it('lets tasks change Flow once the workspace allows it, deleting only when asked', () => {
    const task = flowInstructionFor('work', true);
    expect(task).toContain('comment, post, assign');
    expect(task).toContain('explicitly asks to delete');
    expect(flowInstructionFor('work', false)).toContain('read-only');
  });

  it('"auto": a chat does one small change itself and proposes a task or goal for bigger work', () => {
    const chat = flowInstructionFor('chat', true, 'auto');
    expect(chat).toContain('comment, post, assign');
    expect(chat).toContain('One small, clear change');
    expect(chat).toContain('worklyn-proposal');
  });

  it('"suggest": a chat only reads and proposes a task, never sending people to do it by hand', () => {
    const chat = flowInstructionFor('chat', true, 'suggest');
    expect(chat).not.toContain('comment, post, assign');
    expect(chat).toContain('worklyn-proposal');
    expect(chat).toContain("don't tell them to");
  });

  it('"direct": a chat makes the changes asked for', () => {
    expect(flowInstructionFor('chat', true, 'direct')).toContain('make the changes');
    // Without the Flow permission, nothing changes and it says how an owner allows it.
    expect(flowInstructionFor('chat', false, 'direct')).toContain('Settings → Flow');
  });

  it('tells chats the same for other services', () => {
    const chat = connectorInstruction([{ key: 'jira', name: 'Jira', write: true }], 'auto')!;
    expect(chat).toContain('One small, clear change');
    expect(connectorInstruction([{ key: 'jira', name: 'Jira', write: true }])).not.toContain(
      'worklyn-proposal',
    );
  });

  it("lists the team's own agents for proposed tasks", () => {
    const text = chatInstructions('Shop', null, [
      { slug: 'flow-assistant', name: 'Flow Assistant', role: 'qa', description: 'Posts in Flow' },
    ]);
    expect(text).toContain('"flow-assistant" (role "qa"): Flow Assistant — Posts in Flow');
    expect(text).toContain('never change anything in Flow');
    expect(chatInstructions('Shop', null, [], 'auto')).toContain('one small, clear change');
  });
});
