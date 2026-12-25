import { ArrowRight, Laptop, Undo2 } from 'lucide-react';
import { Pick } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { useIsOwner } from '@/lib/queries';
import { PersonAvatar, usePeople } from './people';

const ASKER = '';

/**
 * Who runs the work (D183): it runs on that person's own machines, with their AI account, by
 * itself. Owners pick anyone in the team; the person it's assigned to can hand it back.
 */
export function RunsOn({
  value,
  askedBy,
  onChange,
  pending = false,
  inheritedLabel,
  projectId,
}: {
  /** The person it's assigned to; null = whoever asked (or the goal's choice). */
  value: string | null;
  /** Who asked for it: their machine runs it when nobody is assigned. */
  askedBy: string | null;
  onChange: (assigneeId: string | null) => void;
  pending?: boolean;
  /** Text for "not assigned here", e.g. "Same as the goal". Defaults to who asked. */
  inheritedLabel?: string;
  /** Only people who can open this project (D217) can run its work. */
  projectId?: string | null;
}) {
  const owner = useIsOwner();
  const { lookup, members, me, ready } = usePeople();
  if (!ready) return null;
  const nameOf = (id: string) => (id === me ? 'Me' : lookup(id).name);
  const fallback = inheritedLabel ?? (askedBy ? `${nameOf(askedBy)} (asked for it)` : 'Who asked');

  if (!owner) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Laptop className="h-3.5 w-3.5 text-muted-foreground" />
        <span className="text-muted-foreground">Runs on</span>
        <span className="font-medium">{value ? nameOf(value) : fallback}</span>
        {value && value === me && (
          <Button
            size="sm"
            variant="ghost"
            className="h-7"
            disabled={pending}
            onClick={() => onChange(null)}
          >
            <Undo2 className="h-3.5 w-3.5" />
            Hand it back
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Laptop className="h-3.5 w-3.5 text-muted-foreground" />
      <span className="text-muted-foreground">Runs on</span>
      <Pick
        size="sm"
        aria-label="Whose machine runs it"
        className="h-8 w-auto min-w-40"
        disabled={pending}
        value={value ?? ASKER}
        onChange={(v) => onChange(v === ASKER ? null : v)}
        options={[
          { value: ASKER, label: fallback },
          ...members
            .filter((m) => m.id !== askedBy || inheritedLabel)
            .filter((m) => !projectId || !m.projectIds || m.projectIds.includes(projectId))
            .map((m) => ({ value: m.id, label: m.id === me ? 'Me' : `${m.name}’s machine` })),
        ]}
      />
    </div>
  );
}

/**
 * Who asked and, when it's someone else, whose machine runs it (D183): two small photos for
 * task and goal lists, "asked by → runs on".
 */
export function AssignedPair({
  askedBy,
  assigneeId,
}: {
  askedBy: string | null;
  assigneeId: string | null;
}) {
  const { lookup, members } = usePeople();
  const other = assigneeId && assigneeId !== askedBy ? assigneeId : null;
  if (members.length < 2 || (!askedBy && !other)) return null;
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      {askedBy && <PersonAvatar userId={askedBy} label="Asked by" />}
      {other && (
        <>
          {askedBy && <ArrowRight className="h-3 w-3 text-muted-foreground" aria-hidden />}
          <span className="relative inline-flex">
            <PersonAvatar
              userId={other}
              label={`Assigned to ${lookup(other).name}: runs on their machine`}
            />
            <span className="absolute -right-1 -bottom-1 flex h-3.5 w-3.5 items-center justify-center rounded-full border bg-background">
              <Laptop className="h-2 w-2 text-success" />
            </span>
          </span>
        </>
      )}
    </span>
  );
}
