import { ProjectMark } from '@/components/projects/project-mark';
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import type { TeamMember } from '@worklyn/shared';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { InfoTip } from '@/components/ui/info-tip';
import { Shimmer } from '@/components/ui/loading';
import { Switch } from '@/components/ui/switch';
import { UserAvatar } from '@/components/user-avatar';
import { errorMessage } from '@/lib/api';
import { useProjects, useSetMemberProjects, useTeam } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { Pager, usePages } from '@/components/ui/pager';

/*
 * Which projects a member can open (D217). null = all of them, also new ones. Projects someone
 * can't open are hidden from them completely; owners always open everything.
 */

/** "All projects", or how many of them. */
export function accessLabel(ids: string[] | null | undefined, total: number): string {
  if (!ids) return 'All projects';
  if (ids.length === 0) return 'No projects';
  return `${ids.length} of ${total} projects`;
}

/** All projects, or a tick for each one that can be opened. */
export function ProjectChoice({
  value,
  onChange,
  disabled,
  named = false,
}: {
  value: string[] | null;
  onChange: (ids: string[] | null) => void;
  disabled?: boolean;
  /** For someone from outside (D224): only ones that are picked, never all. */
  named?: boolean;
}) {
  const projects = useProjects();
  const list = projects.data ?? [];
  const toggle = (id: string, on: boolean) =>
    onChange(on ? [...(value ?? []), id] : (value ?? []).filter((x) => x !== id));
  return (
    <div className="flex flex-col gap-2">
      {!named && (
        <div
          role="radiogroup"
          aria-label="Projects they can open"
          className="flex w-fit rounded-lg border p-0.5"
        >
          {(
            [
              ['All projects', value === null, null],
              ['Only some', value !== null, []],
            ] as const
          ).map(([label, on, next]) => (
            <button
              key={label}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={disabled}
              onClick={() => !on && onChange(next && [...next])}
              className={cn(
                'rounded-md px-2 py-1 text-xs transition-colors disabled:opacity-50',
                on ? 'bg-primary/10 text-foreground' : 'text-muted-foreground',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {value !== null &&
        (projects.isPending ? (
          <Shimmer className="h-20 rounded-lg" />
        ) : list.length === 0 ? (
          <p className="text-xs text-muted-foreground">No projects yet.</p>
        ) : (
          <ul className="max-h-56 divide-y overflow-y-auto rounded-lg border">
            {list.map((p) => (
              <li key={p.id}>
                <label className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm transition-colors hover:bg-muted/40">
                  <Checkbox
                    checked={value.includes(p.id)}
                    disabled={disabled}
                    onCheckedChange={(on) => toggle(p.id, on === true)}
                  />
                  <ProjectMark id={p.id} name={p.name} />
                  <span className="min-w-0 truncate">{p.name}</span>
                </label>
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}

/** Changing one member's projects, saved together: losing one has effects (work goes back). */
export function MemberProjects({ m, onDone }: { m: TeamMember; onDone: () => void }) {
  const [draft, setDraft] = useState<string[] | null>(m.projectIds ?? null);
  const save = useSetMemberProjects();
  return (
    <div className="mt-3 flex flex-col gap-3 rounded-lg border bg-muted/20 p-3">
      <ProjectChoice
        value={draft}
        onChange={setDraft}
        disabled={save.isPending}
        named={m.role === 'client'}
      />
      <div className="flex items-center justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button
          size="sm"
          disabled={save.isPending}
          onClick={() =>
            save.mutate(
              { id: m.id, projectIds: draft },
              {
                onSuccess: () => {
                  toast.success(`Saved what ${m.name} can open`);
                  onDone();
                },
                onError: (err) => toast.error(errorMessage(err)),
              },
            )
          }
        >
          {save.isPending && <Loader2 className="size-3.5 animate-spin" />}
          Save
        </Button>
      </div>
    </div>
  );
}

/** Who can open one project (its People tab), changed here too; for owners. */
export function ProjectPeople({ projectId }: { projectId: string }) {
  const team = useTeam();
  const projects = useProjects();
  const save = useSetMemberProjects();
  const { shown, pager } = usePages(team.data?.members ?? [], 10);
  if (!team.data || !projects.data) return <Shimmer className="h-40 rounded-xl" />;
  const all = projects.data.map((p) => p.id);

  const change = (m: TeamMember, on: boolean) => {
    // Someone with all projects keeps the others, by name.
    const now = m.projectIds ?? all;
    save.mutate(
      { id: m.id, projectIds: on ? [...now, projectId] : now.filter((id) => id !== projectId) },
      {
        onSuccess: () =>
          toast.success(
            on ? `${m.name} can open this project` : `This project is hidden from ${m.name}`,
          ),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  return (
    <SpotlightCard className="p-5">
      <h2 className="flex items-center gap-1 text-sm font-semibold">
        Who can open this project
        <InfoTip about="project access">
          For anyone else it doesn’t exist: no tasks, goals, chats, notifications or code. Owners
          open every project.
        </InfoTip>
      </h2>
      <ul className="mt-2 divide-y">
        {shown.map((m) => {
          const owner = m.role === 'owner';
          const on = !m.projectIds || m.projectIds.includes(projectId);
          return (
            <li key={m.id} className="flex items-center gap-3 py-2.5">
              <UserAvatar name={m.name} url={m.avatarUrl} className="size-8 text-xs" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{m.name}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {owner
                    ? 'Owner'
                    : `${m.client ? `Client, ${m.client} · ` : ''}${accessLabel(m.projectIds, all.length)}`}
                </div>
              </div>
              {owner ? (
                <span className="text-xs text-muted-foreground">Always</span>
              ) : (
                <Switch
                  checked={on}
                  disabled={save.isPending}
                  aria-label={`${m.name} can open this project`}
                  onCheckedChange={(next) => change(m, next)}
                />
              )}
            </li>
          );
        })}
      </ul>
      <Pager {...pager} />
      {team.data.members.length < 2 && (
        <p className="mt-2 text-xs text-muted-foreground">
          Only you so far.{' '}
          <Link to="/settings/team" className="text-primary hover:underline">
            Invite a teammate
          </Link>
        </p>
      )}
    </SpotlightCard>
  );
}
