import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { CheckCircle2, Circle, X } from 'lucide-react';
import type { MyProjectFolders } from '@worklyn/shared';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { api } from '@/lib/api';
import { useMe, useWorkProjects, useTeam, useWorkers } from '@/lib/queries';
import { cn } from '@/lib/utils';

export interface Step {
  key: string;
  label: string;
  hint: string;
  to: string;
  done: boolean;
}

/** The first steps (D152): owners set the team up; members connect their own computer. */
export function welcomeSteps(input: {
  owner: boolean;
  myId: string;
  projects: number;
  workers: { online: boolean; owner: { id: string } | null; engines: unknown[] }[];
  people: number;
  myFolders: number;
  askedByMe: number;
  finished: number;
}): Step[] {
  const mine = input.workers.filter((w) => w.owner?.id === input.myId);
  const withAi = input.workers.some((w) => w.engines.length > 0);
  const common: Step[] = [
    {
      key: 'task',
      label: 'Give an agent its first task',
      hint: 'Tasks → Run a task. It works on its own branch.',
      to: '/tasks',
      done: input.askedByMe > 0,
    },
  ];
  if (input.owner) {
    return [
      {
        key: 'machine',
        label: 'Connect a machine',
        hint: 'Workers → Add a machine, on any computer with git.',
        to: '/workers',
        done: input.workers.some((w) => w.online),
      },
      {
        key: 'ai',
        label: 'Sign a coding AI in on it',
        hint: 'Claude Code, Codex, Gemini CLI or another one, signed in on that computer.',
        to: '/workers',
        done: withAi,
      },
      {
        key: 'project',
        label: 'Add a project',
        hint: 'Projects → a git repository or a folder.',
        to: '/projects',
        done: input.projects > 0,
      },
      ...common,
      {
        key: 'review',
        label: 'Review and accept a result',
        hint: 'Approvals: read the diff, then accept or request changes.',
        to: '/approvals',
        done: input.finished > 0,
      },
      {
        key: 'team',
        label: 'Invite your team',
        hint: 'Settings → Team. Each person signs in as themselves.',
        to: '/settings/team',
        done: input.people > 1,
      },
    ];
  }
  return [
    {
      key: 'machine',
      label: 'Connect your own computer',
      hint: 'Workers → Add a machine. Your work then runs with your AI account.',
      to: '/workers',
      done: mine.length > 0,
    },
    {
      key: 'folder',
      label: 'Tell Worklyn where a project is on your computer',
      hint: 'Open a project → Set up on my computer.',
      to: '/projects',
      done: input.myFolders > 0,
    },
    ...common,
  ];
}

const dismissKey = (id: string) => `worklyn.welcomeDismissed.${id}`;

/** Shown on the empty New chat page (D194) until every step is done or it's dismissed. */
export function WelcomeChecklist() {
  const me = useMe().data;
  const myId = me?.user.id ?? '';
  const [dismissed, setDismissed] = useState(() =>
    myId ? localStorage.getItem(dismissKey(myId)) === '1' : false,
  );
  const projects = useWorkProjects();
  const workers = useWorkers();
  const team = useTeam();
  const folders = useQuery({
    queryKey: ['me', 'project-folders'],
    queryFn: () => api<MyProjectFolders>('GET', '/api/me/project-folders'),
    staleTime: 60_000,
  });
  const count = (q: string) => ({
    queryKey: ['tasks', 'welcome', q],
    // Only work: the Manager's own planning is not a result someone accepted.
    queryFn: () => api<Record<string, number>>('GET', `/api/tasks/counts?${q}`),
    staleTime: 60_000,
    enabled: !!myId,
  });
  const mineAsked = useQuery(count(`askedBy=${encodeURIComponent(myId)}`));
  const all = useQuery(count(''));

  if (!me || dismissed) return null;
  if (!projects.data || !workers.data || !mineAsked.data || !all.data) return null;
  const steps = welcomeSteps({
    owner: me.user.role === 'owner',
    myId,
    projects: projects.data.length,
    workers: workers.data,
    people: team.data?.members.length ?? 1,
    myFolders: Object.keys(folders.data ?? {}).length,
    askedByMe: Object.values(mineAsked.data).reduce((sum, n) => sum + n, 0),
    finished: (all.data.merged ?? 0) + (all.data.accepted ?? 0),
  });
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return null;
  const next = steps.find((s) => !s.done)?.key;

  return (
    <SpotlightCard className="flex flex-col gap-4 p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Get started</h2>
          <p className="text-xs text-muted-foreground">
            {done} of {steps.length} done
          </p>
        </div>
        <button
          type="button"
          aria-label="Hide the checklist"
          className="text-muted-foreground hover:text-foreground"
          onClick={() => {
            localStorage.setItem(dismissKey(myId), '1');
            setDismissed(true);
          }}
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-primary transition-[width]"
          style={{ width: `${(done / steps.length) * 100}%` }}
        />
      </div>
      <ol className="flex flex-col gap-1">
        {steps.map((s) => (
          <li key={s.key}>
            <Link
              to={s.to}
              className={cn(
                'flex items-start gap-3 rounded-md px-2 py-1.5 transition-colors hover:bg-muted/50',
                s.key === next && 'bg-muted/40',
              )}
            >
              {s.done ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
              ) : (
                <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
              )}
              <span className="min-w-0">
                <span
                  className={cn('block text-sm', s.done && 'text-muted-foreground line-through')}
                >
                  {s.label}
                </span>
                {!s.done && <span className="block text-xs text-muted-foreground">{s.hint}</span>}
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </SpotlightCard>
  );
}
