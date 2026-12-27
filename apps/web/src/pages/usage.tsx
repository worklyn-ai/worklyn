import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ArrowLeft, ArrowUpRight, Ban, CircleAlert, Coins, Hash, Laptop, Zap } from 'lucide-react';
import type { EngineId, Usage, UsageTotals } from '@worklyn/shared';
import { AiLogo } from '@/components/ai/ai-logo';
import { PlanLimitsCard } from '@/components/ai/plan-limits';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { CardsLoading } from '@/components/ui/loading';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { errorMessage } from '@/lib/api';
import { useIsOwner, useMe, useUsage, useWorkers } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { Pager, usePages } from '@/components/ui/pager';

/*
 * Usage (D131): what the AI ran and what it cost, from Worklyn's own records, below how much of
 * each AI's plan is used (D199), which the AIs themselves say. Yours: work that ran on your machines, with your AI
 * account. Owners also see the team.
 */

type Range = 'today' | 'week' | 'month';
const RANGES: { id: Range; label: string; days: number }[] = [
  { id: 'today', label: 'Today', days: 1 },
  { id: 'week', label: 'Last 7 days', days: 7 },
  { id: 'month', label: 'Last 30 days', days: 30 },
];

/** Local midnight `days - 1` days ago, as an instant. */
function sinceFor(range: Range): string {
  const days = RANGES.find((r) => r.id === range)!.days;
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - (days - 1));
  return d.toISOString();
}

// Never trust a value to be a number: a bad one shows as 0 instead of breaking the page.
const toNumber = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const money = (value: number) => {
  const usd = toNumber(value);
  return usd >= 100 ? `$${usd.toFixed(0)}` : `$${usd.toFixed(usd >= 10 ? 1 : 2)}`;
};
const compact = (value: number) => {
  const n = toNumber(value);
  return n >= 1e9
    ? `${(n / 1e9).toFixed(1)}B`
    : n >= 1e6
      ? `${(n / 1e6).toFixed(1)}M`
      : n >= 1e3
        ? `${(n / 1e3).toFixed(1)}K`
        : String(n);
};
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 rounded-lg border p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="tab"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
          className={cn(
            'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
            value === o.id
              ? 'bg-accent text-foreground'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Stat({
  icon: Icon,
  label,
  value,
  hint,
  tone,
}: {
  icon: typeof Coins;
  label: string;
  value: string;
  hint?: string;
  tone?: 'warning';
}) {
  return (
    <SpotlightCard className="p-4">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className={cn('size-3.5', tone === 'warning' && 'text-warning')} aria-hidden />
        {label}
      </div>
      <div className="mt-1.5 text-2xl font-semibold tracking-tight tabular-nums">{value}</div>
      {hint && <div className="mt-0.5 text-[11px] text-muted-foreground">{hint}</div>}
    </SpotlightCard>
  );
}

function Totals({ t }: { t: UsageTotals }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Stat icon={Coins} label="Cost" value={money(t.costUsd)} hint="As the AI reported it" />
      <Stat
        icon={Hash}
        label="Tokens"
        value={compact(t.tokensIn + t.tokensOut)}
        hint={`${compact(t.tokensIn)} in · ${compact(t.tokensOut)} out`}
      />
      <Stat icon={Zap} label="Runs" value={String(t.runs)} hint={`${t.failed} failed`} />
      <Stat
        icon={Ban}
        label="Stopped at the turn limit"
        value={String(t.turnLimit)}
        hint={t.turnLimit ? 'Give the agent more Max turns, or split the task' : 'None'}
        {...(t.turnLimit > 0 && { tone: 'warning' as const })}
      />
    </div>
  );
}

/** Cost per day: one series, one hue; every day of the range, empty days included. */
function DayChart({ usage, range }: { usage: Usage; range: Range }) {
  const days = useMemo(() => {
    const count = RANGES.find((r) => r.id === range)!.days;
    const byKey = new Map(usage.byDay.map((d) => [d.key, d]));
    const out: { key: string; label: string; cost: number; runs: number }[] = [];
    const start = new Date(usage.since);
    for (let i = 0; i < count; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const day = byKey.get(key);
      out.push({
        key,
        label: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
        cost: day?.costUsd ?? 0,
        runs: day?.runs ?? 0,
      });
    }
    return out;
  }, [usage, range]);
  const max = Math.max(...days.map((d) => d.cost), 0.01);
  return (
    <SpotlightCard className="p-4">
      <div className="text-sm font-medium">Cost per day</div>
      <div className="mt-4 flex h-40 items-end gap-[2px] border-b border-border/70">
        {days.map((d) => (
          <Tooltip key={d.key}>
            <TooltipTrigger asChild>
              {/* The hit target is the whole column, bigger than the bar. */}
              <div className="flex h-full min-w-0 flex-1 cursor-default items-end">
                <div
                  className="w-full rounded-t-[4px] bg-primary/80 transition-colors hover:bg-primary"
                  style={{ height: d.cost > 0 ? `${Math.max(3, (d.cost / max) * 100)}%` : '0%' }}
                />
              </div>
            </TooltipTrigger>
            <TooltipContent>
              {d.label}: {money(d.cost)} · {plural(d.runs, 'run')}
            </TooltipContent>
          </Tooltip>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-muted-foreground">
        <span>{days[0]?.label}</span>
        {days.length > 1 && <span>{days.at(-1)?.label}</span>}
      </div>
    </SpotlightCard>
  );
}

/** Where the money went: one row per AI, project, person or machine, costliest first. */
function Breakdown({
  title,
  rows,
  icon,
}: {
  title: string;
  rows: Usage['byProject'];
  icon?: (key: string) => React.ReactNode;
}) {
  const max = Math.max(...rows.map((r) => r.costUsd), 0.01);
  const { shown, pager } = usePages(rows, 8);
  return (
    <SpotlightCard className="p-4">
      <div className="text-sm font-medium">{title}</div>
      {rows.length === 0 ? (
        <p className="mt-3 text-xs text-muted-foreground">Nothing in this period.</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-2.5">
          {shown.map((r) => (
            <li key={r.key} className="text-sm">
              <div className="flex items-center gap-2">
                {icon?.(r.key)}
                <span className="min-w-0 flex-1 truncate">{r.label}</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {plural(r.runs, 'run')}
                  {r.turnLimit > 0 && (
                    <span className="text-amber-700 dark:text-warning">
                      {' '}
                      · {r.turnLimit} turn limit
                    </span>
                  )}
                </span>
                <span className="w-16 text-right font-medium tabular-nums">{money(r.costUsd)}</span>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-muted/60">
                <div
                  className="h-full rounded-full bg-primary/70"
                  style={{ width: `${Math.max(2, (r.costUsd / max) * 100)}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 empty:hidden">
        <Pager {...pager} />
      </div>
    </SpotlightCard>
  );
}

function TopRuns({ runs }: { runs: Usage['top'] }) {
  return (
    <SpotlightCard className="p-4">
      <div className="text-sm font-medium">Costliest runs</div>
      {runs.length === 0 ? (
        <p className="mt-3 text-xs text-muted-foreground">Nothing in this period.</p>
      ) : (
        <table className="mt-2 w-full text-sm">
          <thead>
            <tr className="text-left text-[11px] text-muted-foreground">
              <th className="py-1.5 font-normal">Task</th>
              <th className="py-1.5 text-right font-normal">Tokens</th>
              <th className="py-1.5 text-right font-normal">Cost</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r, i) => (
              <tr key={`${r.taskId}-${i}`} className="border-t border-border/60">
                <td className="max-w-0 py-2 pr-3">
                  <Link
                    to={`/tasks/${r.taskId}`}
                    className="group flex items-center gap-2 hover:text-primary"
                  >
                    {r.engine && (
                      <AiLogo engine={r.engine as EngineId} className="size-4 shrink-0" />
                    )}
                    <span className="truncate">{r.title}</span>
                    {r.turnLimit && (
                      <span className="shrink-0 rounded-full bg-warning/15 px-1.5 py-px text-[10px] text-amber-700 dark:text-warning">
                        turn limit
                      </span>
                    )}
                    {r.status === 'failed' && !r.turnLimit && (
                      <span className="shrink-0 rounded-full bg-destructive/10 px-1.5 py-px text-[10px] text-destructive">
                        failed
                      </span>
                    )}
                    <ArrowUpRight className="size-3 shrink-0 opacity-0 group-hover:opacity-100" />
                  </Link>
                </td>
                <td className="py-2 text-right text-xs text-muted-foreground tabular-nums">
                  {compact(r.tokens)}
                </td>
                <td className="py-2 text-right font-medium tabular-nums">{money(r.costUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </SpotlightCard>
  );
}

/** Your machines and whether their AI is paused at a usage limit right now. */
function MyMachines() {
  const me = useMe().data;
  const workers = useWorkers().data ?? [];
  const mine = workers.filter((w) => !!me && w.owner?.id === me.user.id);
  // "Now" once per page view: the workers list refreshes live when a pause ends.
  const [now] = useState(() => Date.now());
  if (!mine.length) {
    return (
      <p className="text-xs text-muted-foreground">
        No machine is yours yet. An owner sets that on the Workers page.
      </p>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      {mine.map((w) => {
        const paused = w.pausedUntil && Date.parse(w.pausedUntil) > now;
        return (
          <span
            key={w.id}
            className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs"
          >
            <Laptop className="size-3.5 text-muted-foreground" aria-hidden />
            {w.name}
            <span
              className={cn(
                'inline-flex items-center gap-1',
                paused
                  ? 'text-amber-700 dark:text-warning'
                  : w.online
                    ? 'text-success'
                    : 'text-muted-foreground',
              )}
            >
              <span
                aria-hidden
                className={cn(
                  'size-1.5 rounded-full',
                  paused ? 'bg-warning' : w.online ? 'bg-success' : 'bg-muted-foreground/50',
                )}
              />
              {paused
                ? `Paused at its usage limit until ${new Date(w.pausedUntil!).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                : w.online
                  ? 'OK'
                  : 'Offline'}
            </span>
          </span>
        );
      })}
    </div>
  );
}

export function UsagePage() {
  const owner = useIsOwner();
  const [range, setRange] = useState<Range>('week');
  const [view, setView] = useState<'me' | 'team'>('me');
  const since = useMemo(() => sinceFor(range), [range]);
  const usage = useUsage(since, owner ? view : 'me');
  const data = usage.data;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link
            to="/settings/ai"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-3" /> Coding AI
          </Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Usage</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {view === 'team'
              ? 'What every machine ran, with its own AI account.'
              : 'What ran on your machines, with your AI account.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {owner && (
            <Segmented
              label="Whose usage"
              value={view}
              onChange={setView}
              options={[
                { id: 'me', label: 'Mine' },
                { id: 'team', label: 'Team' },
              ]}
            />
          )}
          <Segmented
            label="Period"
            value={range}
            onChange={setRange}
            options={RANGES.map(({ id, label }) => ({ id, label }))}
          />
        </div>
      </div>

      <PlanLimitsCard view={owner ? view : 'me'} />

      {view === 'me' && <MyMachines />}

      {usage.isPending ? (
        <CardsLoading />
      ) : usage.isError ? (
        <p className="text-sm text-destructive">{errorMessage(usage.error)}</p>
      ) : data ? (
        <>
          <Totals t={data.totals} />
          {data.elsewhere && data.elsewhere.runs > 0 && (
            <p className="flex items-start gap-2 rounded-xl border p-3 text-xs text-muted-foreground">
              <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
              <span>
                Not counted above: {plural(data.elsewhere.runs, 'run')} you asked for ran on other
                machines, with their AI accounts ({money(data.elsewhere.costUsd)}).
              </span>
            </p>
          )}
          <DayChart usage={data} range={range} />
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {data.byPerson && <Breakdown title="By person (whose machine)" rows={data.byPerson} />}
            {data.byMachine && (
              <Breakdown
                title="By machine"
                rows={data.byMachine}
                icon={() => <Laptop className="size-3.5 text-muted-foreground" aria-hidden />}
              />
            )}
            <Breakdown
              title="By AI"
              rows={data.byEngine}
              icon={(key) =>
                key === 'unknown' ? null : <AiLogo engine={key as EngineId} className="size-4" />
              }
            />
            <Breakdown title="By project" rows={data.byProject} />
          </div>
          <TopRuns runs={data.top} />
        </>
      ) : null}
    </div>
  );
}
