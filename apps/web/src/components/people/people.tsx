import { useMemo } from 'react';
import { isBuilder, PERSON_ROLE_LABELS, type Person, type PersonRole } from '@worklyn/shared';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { UserAvatar } from '@/components/user-avatar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useMe, useTeam } from '@/lib/queries';
import { cn } from '@/lib/utils';

/*
 * People on the work (D108): round photos for people, circles with eyes for agents (D211). Tasks and goals carry
 * only user ids; names and photos come from the team list, loaded once and cached.
 */

export interface PersonInfo {
  id: string;
  name: string;
  avatarUrl: string | null;
  /** No longer in the workspace. */
  former: boolean;
  me: boolean;
}

export function usePeople() {
  const team = useTeam();
  const me = useMe().data?.user.id;
  return useMemo(() => {
    const byId = new Map((team.data?.members ?? []).map((m) => [m.id, m]));
    const lookup = (id: string): PersonInfo => {
      const m = byId.get(id);
      return m
        ? { id, name: m.name, avatarUrl: m.avatarUrl, former: false, me: id === me }
        : { id, name: 'Former member', avatarUrl: null, former: true, me: id === me };
    };
    // Who works on tasks and goals: Business people (D218) only ask for them.
    const members = (team.data?.members ?? []).filter((m) => isBuilder(m.role));
    return { lookup, members, me, ready: !!team.data };
  }, [team.data, me]);
}

const roleText = (roles: PersonRole[]) => roles.map((r) => PERSON_ROLE_LABELS[r]).join(' · ');

/** One person's photo, with their name and what they did on hover. */
export function PersonAvatar({
  userId,
  roles,
  label,
  className = 'size-6 text-[10px]',
}: {
  userId: string;
  roles?: PersonRole[];
  /** Tooltip text instead of the roles, e.g. "Asked by". */
  label?: string;
  className?: string;
}) {
  const { lookup, ready } = usePeople();
  if (!ready) return <span className={cn('shrink-0 rounded-full bg-muted/50', className)} />;
  const p = lookup(userId);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex shrink-0" aria-label={p.name}>
          <UserAvatar
            name={p.name}
            url={p.avatarUrl}
            className={cn(className, p.former && 'opacity-60')}
          />
        </span>
      </TooltipTrigger>
      <TooltipContent>
        <span className="font-medium">
          {label ? `${label} ` : ''}
          {p.me ? `${p.name} (you)` : p.name}
        </span>
        {roles?.length ? <span className="opacity-70"> · {roleText(roles)}</span> : null}
      </TooltipContent>
    </Tooltip>
  );
}

/** Overlapping photos of the people on a goal: the first few, then "+N". */
export function PeopleStack({
  people,
  max = 3,
  className,
  size = 'size-7 text-[10px]',
}: {
  people: Person[];
  max?: number;
  className?: string;
  size?: string;
}) {
  const { lookup } = usePeople();
  if (people.length === 0) return null;
  const shown = people.slice(0, max);
  const rest = people.slice(max);
  return (
    // Overlapping by about a third; spreads apart on hover so everyone can be seen.
    <span className={cn('group/stack flex items-center', className)}>
      {shown.map((p, i) => (
        <span
          key={p.userId}
          className={cn(
            'rounded-full ring-2 ring-card transition-[margin] duration-200',
            i > 0 && '-ml-2 group-hover/stack:-ml-0.5',
          )}
          style={{ zIndex: shown.length - i }}
        >
          <PersonAvatar userId={p.userId} roles={p.roles} className={size} />
        </span>
      ))}
      {rest.length > 0 && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              className={cn(
                '-ml-2 flex shrink-0 items-center justify-center rounded-full bg-muted font-medium text-muted-foreground tabular-nums ring-2 ring-card transition-[margin] duration-200 group-hover/stack:-ml-0.5',
                size,
              )}
            >
              +{rest.length}
            </span>
          </TooltipTrigger>
          <TooltipContent>{rest.map((p) => lookup(p.userId).name).join(', ')}</TooltipContent>
        </Tooltip>
      )}
    </span>
  );
}

/** Everyone on a task or goal, with what each did (the task page's side column). */
export function PeopleCard({ people }: { people: Person[] }) {
  const { lookup, members } = usePeople();
  // A one-person workspace has nobody to tell apart.
  if (people.length === 0 || members.length < 2) return null;
  return (
    <SpotlightCard className="min-w-0 p-5">
      <h2 className="text-sm font-semibold">People</h2>
      <ul className="mt-3 flex flex-col gap-3">
        {people.map((p) => {
          const info = lookup(p.userId);
          return (
            <li key={p.userId} className="flex items-center gap-3">
              <UserAvatar
                name={info.name}
                url={info.avatarUrl}
                className={cn('size-8 text-xs', info.former && 'opacity-60')}
              />
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">
                  {info.name}
                  {info.me && <span className="font-normal text-muted-foreground"> (you)</span>}
                </div>
                <div className="text-xs leading-relaxed text-muted-foreground">
                  {roleText(p.roles)}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </SpotlightCard>
  );
}
