import { Laptop, Undo2 } from 'lucide-react';
import { Pick } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { useIsOwner } from '@/lib/queries';
import { usePeople } from './people';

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
}: {
  /** The person it's assigned to; null = whoever asked (or the goal's choice). */
  value: string | null;
  /** Who asked for it: their machine runs it when nobody is assigned. */
  askedBy: string | null;
  onChange: (assigneeId: string | null) => void;
  pending?: boolean;
  /** Text for "not assigned here", e.g. "Same as the goal". Defaults to who asked. */
  inheritedLabel?: string;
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
            .map((m) => ({ value: m.id, label: m.id === me ? 'Me' : `${m.name}’s machine` })),
        ]}
      />
    </div>
  );
}
