import { useState } from 'react';
import { Check } from 'lucide-react';
import { toast } from 'sonner';
import type { Request } from '@worklyn/shared';
import { Person } from '@/components/requests/request-people';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { errorMessage } from '@/lib/api';
import { useMe } from '@/lib/queries';
import { useActOnRequest } from '@/lib/requests';

/** Give it to someone, or take it (D253): each with how much they have open. */
export function GiveButton({ r }: { r: Request }) {
  const doIt = useActOnRequest(r.id);
  const me = useMe().data?.user.id;
  const [open, setOpen] = useState(false);
  const people = r.dev?.candidates ?? [];
  if (!r.can.give || !people.some((c) => c.person.id !== r.handler?.id)) return null;
  const give = (id: string, name: string) =>
    doIt.mutate(id === me ? { do: 'take' } : { do: 'give', userId: id }, {
      onSuccess: () => {
        setOpen(false);
        toast.success(id === me ? 'You handle it now' : `${name} handles it now`);
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
        {r.handler ? 'Change' : 'Give to…'}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-3 text-sm" aria-label="Who handles it">
        <p className="mb-2 text-xs text-muted-foreground">Who handles it?</p>
        <ul className="-mx-1 max-h-64 overflow-y-auto">
          {people.map(({ person, open: busy }) => {
            const now = person.id === r.handler?.id;
            return (
              <li key={person.id}>
                <button
                  type="button"
                  disabled={now || doIt.isPending}
                  onClick={() => give(person.id, person.name)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-left enabled:hover:bg-accent/50"
                >
                  <Person who={person} />
                  {person.id === me && <span className="text-xs text-muted-foreground">you</span>}
                  <span className="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                    {now ? <Check className="size-3.5" aria-label="Handles it now" /> : null}
                    {busy} open
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
