import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ChevronDown, ChevronUp, SquareTerminal } from 'lucide-react';
import { AgentAvatar, ROLE_STYLE } from '@/components/agent-avatar';
import { useAgentLabel } from '@/lib/agent-directory';
import { appWindow } from '@/lib/app-window';
import { keysHere } from '@/lib/keyboard-shortcuts';
import { useTaskCounts } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { dayOf, lanesOf, useRecentWork, type Lane } from './crew';

const KEY = 'worklyn.pulse';
const HOUR = 3_600_000;
const clock = (t: number) =>
  new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** What runs along the bottom: a thin line, or opened to show more. Ctrl+J does both. */
export function BottomBar({
  label,
  hint,
  counts,
  line,
  children,
}: {
  label: string;
  /** For a screen reader: what opening it shows. */
  hint: string;
  counts: ReactNode;
  /** Everything in one thin line, while it is closed. */
  line: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(() => localStorage.getItem(KEY) === '1');
  const toggle = useCallback(
    () =>
      setOpen((o) => {
        localStorage.setItem(KEY, o ? '0' : '1');
        return !o;
      }),
    [],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'j')
        return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggle]);

  return (
    <footer className="shrink-0 px-2 pb-1.5">
      {open && (
        <div className="mt-1 max-h-56 animate-in overflow-y-auto duration-200 fade-in-0 slide-in-from-bottom-2">
          {children}
        </div>
      )}
      <div className="flex h-7 items-center gap-3 px-2 text-xs text-muted-foreground">
        {counts}
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-label={hint}
          className="flex h-full min-w-0 flex-1 items-center gap-3 transition-colors outline-none hover:text-foreground focus-visible:text-foreground"
        >
          <span className="relative h-1.5 min-w-0 flex-1 overflow-hidden rounded-full">
            {!open && line}
          </span>
          {label}
          <kbd className="font-mono text-[10px]">{keysHere('Ctrl J')}</kbd>
          {open ? <ChevronDown className="size-3.5" /> : <ChevronUp className="size-3.5" />}
        </button>
        {appWindow?.terminal && (
          <button
            type="button"
            onClick={() => appWindow?.terminal?.()}
            className="flex h-full shrink-0 items-center gap-1.5 transition-colors outline-none hover:text-foreground focus-visible:text-foreground"
          >
            <SquareTerminal className="size-3.5" />
            Terminal
            <kbd className="font-mono text-[10px]">Ctrl `</kbd>
          </button>
        )}
      </div>
    </footer>
  );
}

/** How many there are of something, and the way to them. */
export function Count({ to, dot, n, what }: { to: string; dot: string; n: number; what: string }) {
  return (
    <Link
      to={to}
      className="flex shrink-0 items-center gap-1.5 transition-colors hover:text-foreground"
    >
      <span className={cn('size-1.5 rounded-full', dot, n === 0 && 'opacity-30')} />
      {n} {what}
    </Link>
  );
}

/** The team's day along the bottom: a thin line, or a row for each agent. */
export function Pulse() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const work = useRecentWork();
  const lanes = useMemo(() => lanesOf(work, now), [work, now]);
  const day = dayOf(lanes, now);
  const at = (t: number) => `${((t - day.from) / (day.to - day.from)) * 100}%`;
  const counts = useTaskCounts().data ?? {};
  const running = counts.running ?? 0;
  const waiting = counts.ready ?? 0;
  const review = counts.review ?? 0;

  return (
    <BottomBar
      label="Today"
      hint="Today, hour by hour"
      counts={
        <>
          <Count to="/tasks?status=running" dot="bg-running" n={running} what="working" />
          {waiting > 0 && (
            <Count to="/tasks?status=running" dot="bg-foreground/40" n={waiting} what="waiting" />
          )}
          <Count to="/tasks?status=review" dot="bg-warning" n={review} what="to review" />
        </>
      }
      line={
        <>
          <span className="absolute inset-0 bg-foreground/7" />
          {lanes.flatMap((l) =>
            l.runs.map((r) => (
              <span
                key={r.task.id}
                className="absolute inset-y-0 min-w-1 rounded-full opacity-80"
                style={{
                  left: at(r.from),
                  width: `calc(${at(r.to)} - ${at(r.from)})`,
                  background: ROLE_STYLE[l.role].glow,
                }}
              />
            )),
          )}
        </>
      }
    >
      {lanes.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted-foreground">
          No work yet today. It shows up here as soon as an agent starts.
        </p>
      ) : (
        <Rows lanes={lanes} day={day} now={now} at={at} />
      )}
    </BottomBar>
  );
}

function Rows({
  lanes,
  day,
  now,
  at,
}: {
  lanes: Lane[];
  day: { from: number; to: number };
  now: number;
  at: (t: number) => string;
}) {
  const label = useAgentLabel();
  const every = day.to - day.from > 13 * HOUR ? 3 : 2;
  const hours: number[] = [];
  for (let t = day.from; t < day.to; t += every * HOUR) hours.push(t);
  return (
    <div className="flex">
      <div className="w-36 shrink-0 pt-5">
        {lanes.map((l) => (
          <div key={l.key} className="flex h-8 items-center gap-2 border-t px-2 text-xs">
            <AgentAvatar role={l.role} agentId={l.agentId} size={22} />
            <span className="truncate">{label(l.role, l.agentId)}</span>
          </div>
        ))}
      </div>
      <div className="relative min-w-0 flex-1 overflow-hidden">
        <div className="relative h-5 text-[10px] text-muted-foreground">
          {hours.map((t) => (
            <span key={t} className="absolute" style={{ left: at(t) }}>
              {clock(t)}
            </span>
          ))}
        </div>
        {lanes.map((l) => (
          <div key={l.key} className="relative h-8 border-t">
            {l.runs.map((r) => (
              <Link
                key={r.task.id}
                to={`/tasks/${r.task.id}`}
                title={`${r.task.title}, ${clock(r.from)} to ${r.live ? 'now' : clock(r.to)}`}
                style={{
                  left: at(r.from),
                  width: `calc(${at(r.to)} - ${at(r.from)})`,
                  backgroundColor: `color-mix(in oklab, ${ROLE_STYLE[l.role].glow} ${r.live ? 42 : 20}%, var(--desk))`,
                }}
                className="absolute top-1 h-6 min-w-1.5 truncate rounded-md text-[11px] leading-6 transition-[filter] hover:z-10 hover:brightness-115"
              >
                <span className="px-2">{r.task.title}</span>
              </Link>
            ))}
          </div>
        ))}
        <span
          aria-hidden
          className="pointer-events-none absolute top-5 bottom-0 w-px bg-ember"
          style={{ left: at(now) }}
        />
      </div>
    </div>
  );
}
