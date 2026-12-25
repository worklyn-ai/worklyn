import { useState } from 'react';
import { Check, Loader2, Plus, UserPlus, Users } from 'lucide-react';
import { toast } from 'sonner';
import type { Request, RequestSummary } from '@worklyn/shared';
import { Person } from '@/components/requests/request-people';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { UserAvatar } from '@/components/user-avatar';
import { errorMessage } from '@/lib/api';
import { useActOnRequest } from '@/lib/requests';

/** "I need this too" (D221): one press, and one press back. */
export function JoinButton({ r }: { r: Pick<RequestSummary, 'id' | 'joined'> }) {
  const doIt = useActOnRequest(r.id);
  return (
    <Button
      size="sm"
      variant={r.joined ? 'ghost' : 'outline'}
      aria-pressed={r.joined}
      title={r.joined ? 'Press if you don’t need it any more' : undefined}
      disabled={doIt.isPending}
      onClick={() =>
        doIt.mutate(
          { do: r.joined ? 'leave' : 'join' },
          {
            onSuccess: (now) =>
              toast.success(now.joined ? 'You will hear how it goes' : 'You left it'),
            onError: (err) => toast.error(errorMessage(err)),
          },
        )
      }
    >
      {doIt.isPending ? (
        <Loader2 className="size-3.5 animate-spin" />
      ) : r.joined ? (
        <Check className="size-3.5" />
      ) : (
        <Plus className="size-3.5" />
      )}
      {r.joined ? 'You need this too' : 'I need this too'}
    </Button>
  );
}

/** How many others need it. */
export function Also({ r }: { r: Pick<RequestSummary, 'also'> }) {
  if (!r.also) return null;
  const text = `${r.also} more ${r.also === 1 ? 'person needs' : 'people need'} this`;
  return (
    <span className="inline-flex shrink-0 items-center gap-1 tabular-nums" title={text}>
      <Users className="size-3.5" aria-hidden />
      <span aria-hidden>+{r.also}</span>
      <span className="sr-only">{text}</span>
    </span>
  );
}

/** Who answers for it, and the others who work on it (D222). */
export function Crew({
  r,
  max = 3,
}: {
  r: Pick<RequestSummary, 'handler' | 'team'>;
  max?: number;
}) {
  const { handler, team } = r;
  if (!handler) return null;
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <Person who={handler} />
      {team.length > 0 && (
        <span
          className="flex shrink-0 items-center gap-0.5"
          title={`With ${team.map((p) => p.name).join(', ')}`}
        >
          {team.slice(0, max).map((p) => (
            <UserAvatar key={p.id} name={p.name} url={p.avatarUrl} className="size-5 text-[9px]" />
          ))}
          <span className="sr-only">With {team.map((p) => p.name).join(', ')}</span>
          {team.length > max && (
            <span className="ml-1 text-xs text-muted-foreground" aria-hidden>
              +{team.length - max}
            </span>
          )}
        </span>
      )}
    </span>
  );
}

/** Choose who helps. Whoever has a task of it is there without being chosen. */
export function TeamPicker({ r }: { r: Request }) {
  const doIt = useActOnRequest(r.id);
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const mates = (r.dev?.mates ?? []).filter((m) => m.id !== r.handler?.id);
  if (!r.can.team || !r.dev || !mates.length) return null;
  const { helpers } = r.dev;
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        if (o) setChosen(helpers);
        setOpen(o);
      }}
    >
      <PopoverTrigger className="inline-flex items-center gap-1 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
        <UserPlus className="size-3.5" />
        Team
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-3 text-sm" aria-label="Who helps">
        <p className="mb-2 text-xs text-muted-foreground">Who helps with this?</p>
        <ul className="-mx-1 max-h-64 overflow-y-auto">
          {mates.map((m) => (
            <li key={m.id}>
              <label className="flex cursor-pointer items-center gap-2.5 rounded-lg px-1 py-1.5 hover:bg-accent/50">
                <Checkbox
                  checked={chosen.includes(m.id)}
                  onCheckedChange={(on) =>
                    setChosen((c) => (on === true ? [...c, m.id] : c.filter((x) => x !== m.id)))
                  }
                />
                <Person who={m} />
              </label>
            </li>
          ))}
        </ul>
        <Button
          size="sm"
          className="mt-3 w-full"
          disabled={doIt.isPending}
          onClick={() =>
            doIt.mutate(
              { do: 'team', userIds: chosen },
              {
                onSuccess: () => {
                  setOpen(false);
                  toast.success('Team saved');
                },
                onError: (err) => toast.error(errorMessage(err)),
              },
            )
          }
        >
          Save
        </Button>
      </PopoverContent>
    </Popover>
  );
}
