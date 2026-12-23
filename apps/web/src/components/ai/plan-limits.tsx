import { useEffect, useState } from 'react';
import { RotateCw } from 'lucide-react';
import { ENGINES, type EngineId, type PlanLimit, type PlanWindow } from '@worklyn/shared';
import { AiLogo } from '@/components/ai/ai-logo';
import { InfoTip } from '@/components/ui/info-tip';
import { errorMessage } from '@/lib/api';
import { agoText, hasReset, limitTone, resetText, windowLabel } from '@/lib/plan-limits';
import { useMe, usePlanLimits } from '@/lib/queries';
import { cn } from '@/lib/utils';

/** The time, moving on while the page is open: "20 seconds ago" and resets stay true. */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function Bar({ window: w, now }: { window: PlanWindow; now: number }) {
  const reset = hasReset(w, now);
  const percent = Math.round(w.usedPercent);
  const tone = limitTone(w.usedPercent);
  return (
    <div
      role="meter"
      aria-label={windowLabel(w)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={reset ? 0 : percent}
      aria-valuetext={reset ? 'Not known yet' : `${percent}% used`}
      className="h-2 w-full overflow-hidden rounded-full bg-muted"
    >
      {!reset && percent > 0 && (
        <div
          className={cn(
            'h-full rounded-full transition-[width] duration-500',
            tone === 'normal' && 'bg-primary/80',
            tone === 'warning' && 'bg-warning',
            tone === 'critical' && 'bg-destructive',
          )}
          style={{ width: `${Math.max(1, percent)}%` }}
        />
      )}
    </div>
  );
}

const used = (w: PlanWindow, now: number) =>
  hasReset(w, now) ? '–' : `${Math.round(w.usedPercent)}% used`;

/** Why there is no bar, said plainly. */
const noBar = (l: PlanLimit) =>
  l.status === 'offline'
    ? 'Not connected, and never read before'
    : l.status === 'old'
      ? 'Update Worklyn on this machine to see it'
      : l.at
        ? 'No plan limits on this account'
        : 'It could not be read';

function Account({ limit: l, now }: { limit: PlanLimit; now: number }) {
  return (
    <li className="px-4 py-3.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
        <AiLogo engine={l.engine} className="size-4" />
        <span className="font-medium">{ENGINES[l.engine].name}</span>
        {l.plan && <span className="text-xs text-muted-foreground">{l.plan}</span>}
        <span className="ml-auto text-xs text-muted-foreground">
          {l.machines.join(', ')}
          {l.status === 'offline' && ' · Offline'}
          {l.at && l.windows.length > 0 && ` · Updated ${agoText(l.at, now)}`}
        </span>
      </div>
      {l.windows.length === 0 ? (
        <p className="mt-1.5 text-xs text-muted-foreground">{noBar(l)}</p>
      ) : (
        <div className="mt-3 flex flex-col gap-3">
          {l.windows.map((w, i) => (
            <div
              key={i}
              className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1.5 sm:grid-cols-[13rem_1fr_5rem]"
            >
              <div className="min-w-0">
                <p className="truncate text-sm">{windowLabel(w)}</p>
                <p className="text-xs text-muted-foreground">{resetText(w, now)}</p>
              </div>
              <span className="text-right text-sm text-muted-foreground tabular-nums sm:order-last">
                {used(w, now)}
              </span>
              <div className="col-span-2 sm:col-span-1">
                <Bar window={w} now={now} />
              </div>
            </div>
          ))}
        </div>
      )}
    </li>
  );
}

/** How much of each AI plan is used (D199): yours, or everyone's for owners. */
export function PlanLimitsCard({ view }: { view: 'me' | 'team' }) {
  const { last, refresh, refreshing } = usePlanLimits(view);
  const me = useMe().data?.user.id;
  const now = useNow();
  const people = last.data?.people ?? [];
  return (
    <section aria-label="Plan limits" className="flex flex-col gap-2.5">
      <div className="flex items-center gap-1.5">
        <h2 className="text-sm font-medium">Plan limits</h2>
        <InfoTip about="plan limits">
          How much of each AI plan is used, on the whole account: work outside Worklyn counts too.
          Claude Code, Codex and GitHub Copilot can say. Reading it uses none of your plan.
        </InfoTip>
        <button
          type="button"
          onClick={refresh}
          disabled={refreshing}
          aria-label="Refresh plan limits"
          className="ml-auto grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <RotateCw className={cn('size-3.5', refreshing && 'animate-spin')} />
        </button>
      </div>
      {last.isError ? (
        <p className="text-sm text-destructive">{errorMessage(last.error)}</p>
      ) : people.length === 0 ? (
        !last.isPending && (
          <p className="text-xs text-muted-foreground">
            {view === 'team' ? 'No machine' : 'No machine of yours'} has Claude Code, Codex or
            GitHub Copilot yet.
          </p>
        )
      ) : (
        people.map(({ person, limits }) => (
          <div key={person?.id ?? 'shared'} className="flex flex-col gap-1.5">
            {view === 'team' && (
              <h3 className="px-1 text-xs text-muted-foreground">
                {person ? `${person.name}${person.id === me ? ' (you)' : ''}` : 'Shared machines'}
              </h3>
            )}
            <ul className="divide-y overflow-hidden rounded-2xl border bg-card">
              {limits.map((l) => (
                <Account key={l.key} limit={l} now={now} />
              ))}
            </ul>
          </div>
        ))
      )}
      {view === 'me' && people.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Workspace owners can see these limits and your plan’s name, not which account it is.
        </p>
      )}
    </section>
  );
}

/** The same, small, for one AI in the AI menu: your own accounts only. */
export function PlanLimitsLines({ engine }: { engine: EngineId }) {
  const { last } = usePlanLimits('me');
  const now = useNow();
  const mine = (last.data?.people ?? [])
    .flatMap((p) => p.limits)
    .filter((l) => l.engine === engine && l.windows.length > 0)
    .slice(0, 2);
  if (!mine.length) return null;
  return (
    <div className="mt-2 ml-[30px] flex flex-col gap-2 border-l pl-2.5">
      {mine.flatMap((l) =>
        l.windows.slice(0, 3).map((w, i) => (
          <div key={`${l.key}:${i}`} title={resetText(w, now) ?? undefined}>
            <div className="mb-1 flex justify-between gap-2 text-[11px] text-muted-foreground">
              <span className="truncate">
                {windowLabel(w)}
                {mine.length > 1 && ` · ${l.machines[0]}`}
              </span>
              <span className="shrink-0 tabular-nums">{used(w, now)}</span>
            </div>
            <Bar window={w} now={now} />
          </div>
        )),
      )}
    </div>
  );
}
