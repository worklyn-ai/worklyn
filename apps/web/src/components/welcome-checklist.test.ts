import { describe, expect, it } from 'vitest';
import { welcomeSteps } from './welcome-checklist';

const base = {
  myId: 'me',
  projects: 0,
  workers: [] as { online: boolean; owner: { id: string } | null; engines: unknown[] }[],
  people: 1,
  myFolders: 0,
  askedByMe: 0,
  finished: 0,
};

describe('welcome checklist (D152)', () => {
  it('walks an owner through setting the team up', () => {
    const fresh = welcomeSteps({ ...base, owner: true });
    expect(fresh.map((s) => s.key)).toEqual(['machine', 'ai', 'project', 'task', 'review', 'team']);
    expect(fresh.every((s) => !s.done)).toBe(true);
    const later = welcomeSteps({
      ...base,
      owner: true,
      projects: 1,
      workers: [{ online: true, owner: null, engines: [{}] }],
      askedByMe: 2,
    });
    expect(later.filter((s) => s.done).map((s) => s.key)).toEqual([
      'machine',
      'ai',
      'project',
      'task',
    ]);
  });

  it('asks a member for their own computer and folder', () => {
    const steps = welcomeSteps({
      ...base,
      owner: false,
      workers: [{ online: true, owner: null, engines: [{}] }],
    });
    expect(steps.map((s) => s.key)).toEqual(['machine', 'folder', 'task']);
    // A shared machine isn't theirs.
    expect(steps[0]!.done).toBe(false);
    const own = welcomeSteps({
      ...base,
      owner: false,
      workers: [{ online: false, owner: { id: 'me' }, engines: [] }],
      myFolders: 1,
    });
    expect(own.filter((s) => s.done).map((s) => s.key)).toEqual(['machine', 'folder']);
  });
});
