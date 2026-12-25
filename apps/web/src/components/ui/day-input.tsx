import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { addDays, addMonths, dayOf, formatDay, monthDays } from '@/lib/due';
import { cn } from '@/lib/utils';

const WEEK = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const QUICK = [
  { label: 'Today', days: 0 },
  { label: 'Tomorrow', days: 1 },
  { label: 'In a week', days: 7 },
];

const longDay = (day: string) =>
  new Date(`${day}T12:00:00`).toLocaleDateString('en-GB', { dateStyle: 'full' });

/** A month to pick a day from, from today on. */
function Calendar({ value, onPick }: { value: string | null; onPick: (day: string) => void }) {
  const [today] = useState(dayOf);
  // The day the arrow keys are on; the month can be looked through without moving it.
  const [at, setAt] = useState(value && value >= today ? value : today);
  const [month, setMonth] = useState(at.slice(0, 7));
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    grid.current?.querySelector<HTMLElement>(`[data-day="${at}"]`)?.focus();
  }, [at]);

  const days = monthDays(Number(month.slice(0, 4)), Number(month.slice(5)) - 1);
  // Tab goes to one day, wherever the month is.
  const stop = days.includes(at) ? at : days.find((d) => d >= today && d.startsWith(month));
  const onKeyDown = (e: KeyboardEvent) => {
    const day = (e.target as HTMLElement).dataset.day;
    if (!day) return;
    const moves: Record<string, () => string> = {
      ArrowLeft: () => addDays(day, -1),
      ArrowRight: () => addDays(day, 1),
      ArrowUp: () => addDays(day, -7),
      ArrowDown: () => addDays(day, 7),
      PageUp: () => addMonths(day, -1),
      PageDown: () => addMonths(day, 1),
    };
    const to = moves[e.key]?.();
    if (!to) return;
    e.preventDefault();
    const next = to < today ? today : to;
    setMonth(next.slice(0, 7));
    setAt(next);
  };
  const turn = (by: number) => setMonth(addMonths(`${month}-01`, by).slice(0, 7));

  return (
    <div className="w-64 p-3">
      <div className="mb-2 flex items-center justify-between">
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-8"
          aria-label="Month before"
          disabled={month <= today.slice(0, 7)}
          onClick={() => turn(-1)}
        >
          <ChevronLeft className="size-4" />
        </Button>
        <span className="text-sm font-medium" aria-live="polite">
          {new Date(`${month}-01T12:00:00`).toLocaleDateString('en-GB', {
            month: 'long',
            year: 'numeric',
          })}
        </span>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-8"
          aria-label="Month after"
          onClick={() => turn(1)}
        >
          <ChevronRight className="size-4" />
        </Button>
      </div>
      <div className="grid grid-cols-7 text-center text-[11px] text-muted-foreground" aria-hidden>
        {WEEK.map((d) => (
          <span key={d} className="py-1">
            {d}
          </span>
        ))}
      </div>
      <div
        ref={grid}
        role="group"
        aria-label="Days"
        className="grid grid-cols-7 justify-items-center gap-y-0.5"
        onKeyDown={onKeyDown}
      >
        {days.map((day) => (
          <button
            key={day}
            type="button"
            data-day={day}
            tabIndex={day === stop ? 0 : -1}
            disabled={day < today}
            aria-label={longDay(day)}
            aria-pressed={day === value}
            {...(day === today && { 'aria-current': 'date' as const })}
            onClick={() => onPick(day)}
            className={cn(
              'grid size-8 place-items-center rounded-full text-[13px] tabular-nums transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-30',
              !day.startsWith(month) && 'text-muted-foreground',
              day === today && 'font-semibold text-ember',
              day === value &&
                'bg-foreground font-medium text-background hover:bg-foreground hover:text-background',
            )}
          >
            {Number(day.slice(8))}
          </button>
        ))}
      </div>
      <div className="mt-2 flex justify-between border-t pt-2">
        {QUICK.map((q) => (
          <Button
            key={q.label}
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs text-muted-foreground"
            onClick={() => onPick(addDays(today, q.days))}
          >
            {q.label}
          </Button>
        ))}
      </div>
    </div>
  );
}

/** Picks a day, from today on. */
export function DayInput({
  value,
  onDay,
  autoOpen = false,
  className,
  'aria-label': label,
}: {
  value: string | null;
  onDay: (day: string) => void;
  /** Where picking the day is the only thing to do. */
  autoOpen?: boolean;
  className?: string;
  'aria-label': string;
}) {
  const [open, setOpen] = useState(autoOpen);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        type="button"
        aria-label={value ? `${label}: ${longDay(value)}` : label}
        className={cn(
          'flex h-9 items-center justify-between gap-2 rounded-md border border-input bg-transparent px-3 text-sm whitespace-nowrap outline-none transition-colors hover:border-foreground/20 focus-visible:border-foreground/30 data-[state=open]:border-foreground/30 dark:bg-input/20',
          !value && 'text-muted-foreground',
          className,
        )}
      >
        {value ? formatDay(value) : 'Pick a day'}
        <CalendarDays className="size-3.5 shrink-0 opacity-60" />
      </PopoverTrigger>
      <PopoverContent align="start" onOpenAutoFocus={(e) => e.preventDefault()}>
        <Calendar
          value={value}
          onPick={(day) => {
            onDay(day);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
