import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, HardDrive, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import type { CleanupResult, Diagnostics } from '@worklyn/shared';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { api, errorMessage } from '@/lib/api';
import { useIsOwner } from '@/lib/queries';

export function formatBytes(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

const uptime = (s: number) =>
  s >= 86_400
    ? `${Math.floor(s / 86_400)} d`
    : s >= 3600
      ? `${Math.floor(s / 3600)} h`
      : `${Math.floor(s / 60)} min`;

/** Storage and health (D151): owners see what the server keeps and can clean up. */
export function StorageHealthCard() {
  const isOwner = useIsOwner();
  const [open, setOpen] = useState(false);
  if (!isOwner) return null;
  return (
    <>
      <SpotlightCard
        role="button"
        tabIndex={0}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className="group flex cursor-pointer flex-col gap-4 p-5 transition-colors outline-none hover:border-foreground/20 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="flex items-center justify-between gap-3">
          <span className="text-lg font-semibold tracking-tight">Storage &amp; health</span>
          <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
        </div>
        <p className="text-sm text-muted-foreground">
          What this server keeps, free disk space, and a cleanup of old run logs.
        </p>
        <div className="mt-auto flex items-center border-t pt-3 text-xs text-muted-foreground">
          <HardDrive className="h-4 w-4" />
        </div>
      </SpotlightCard>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="flex w-full flex-col gap-0 sm:max-w-lg">
          <SheetHeader className="border-b">
            <SheetTitle>Storage &amp; health</SheetTitle>
            <SheetDescription>
              Machines also clean up by themselves: run folders after 7 days, and checkouts unused
              for 30 days with nothing unsaved.
            </SheetDescription>
          </SheetHeader>
          <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-4">
            {open && <HealthBody />}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

function HealthBody() {
  const qc = useQueryClient();
  const info = useQuery({
    queryKey: ['admin', 'diagnostics'],
    queryFn: () => api<Diagnostics>('GET', '/api/admin/diagnostics'),
  });
  const [days, setDays] = useState<30 | 90 | 180>(90);
  const clean = useMutation({
    mutationFn: () => api<CleanupResult>('POST', '/api/admin/cleanup', { eventsDays: days }),
    onSuccess: (r) => {
      toast.success('Cleaned up', {
        description: `${r.events.toLocaleString()} log lines removed · database ${formatBytes(r.bytesBefore)} → ${formatBytes(r.bytesAfter)}`,
      });
      void qc.invalidateQueries({ queryKey: ['admin', 'diagnostics'] });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  if (info.isPending) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 py-16 text-sm text-muted-foreground">
        <Loader2 className="size-5 animate-spin" />
        Measuring…
      </div>
    );
  }
  if (info.isError) return <p className="text-sm text-destructive">{errorMessage(info.error)}</p>;
  const d = info.data;
  const rows: [string, string][] = [
    ['Worklyn', d.version],
    ['Node.js', d.node],
    ['System', d.platform],
    ['Running for', uptime(d.uptimeSec)],
    ['Data folder', d.dataDir],
    ['Database', `${d.database.dialect} · ${formatBytes(d.database.bytes)}`],
    ['Free disk', formatBytes(d.freeBytes)],
    [
      'Records',
      `${d.counts.tasks.toLocaleString()} tasks · ${d.counts.executions.toLocaleString()} runs · ${d.counts.events.toLocaleString()} log lines`,
    ],
  ];
  return (
    <>
      <dl className="divide-y rounded-lg border text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex gap-3 px-4 py-2">
            <dt className="w-28 shrink-0 text-muted-foreground">{k}</dt>
            <dd className="min-w-0 flex-1 [overflow-wrap:anywhere]">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="space-y-1.5">
        <p className="text-xs font-medium text-muted-foreground">In the data folder</p>
        <ul className="divide-y rounded-lg border text-sm">
          {d.folders.map((f) => (
            <li key={f.name} className="flex justify-between px-4 py-1.5">
              <span className="font-mono text-xs">{f.name}</span>
              <span className="text-xs">
                {f.partial ? 'over ' : ''}
                {formatBytes(f.bytes)}
              </span>
            </li>
          ))}
        </ul>
      </div>
      <div className="space-y-2 rounded-lg border p-4">
        <p className="text-sm font-medium">Clean up</p>
        <p className="text-xs text-muted-foreground">
          Removes the step-by-step log of runs on merged, accepted or cancelled tasks that ended
          before the age you pick (their summaries and changes stay), plus expired sign-ins and
          guest links, then compacts the database. Worklyn may pause for a few seconds.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {([30, 90, 180] as const).map((n) => (
            <Button
              key={n}
              size="sm"
              variant={days === n ? 'default' : 'outline'}
              onClick={() => setDays(n)}
            >
              Older than {n} days
            </Button>
          ))}
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={clean.isPending}
          onClick={() => clean.mutate()}
        >
          {clean.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Clean up now
        </Button>
      </div>
    </>
  );
}
