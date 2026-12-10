import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { FileDiff, Loader2 } from 'lucide-react';
import type { SharedTask, SharedView } from '@worklyn/shared';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

/** A read-only guest view of one task or goal (D150): no account, no navigation. */
export function SharePage() {
  const { token = '' } = useParams();
  const view = useQuery({
    queryKey: ['share', token],
    queryFn: () => api<SharedView>('GET', `/api/public/share/${encodeURIComponent(token)}`),
    retry: false,
  });

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b">
        <div className="mx-auto flex max-w-4xl items-center gap-2 px-6 py-3 text-sm">
          <img src="/favicon.svg" alt="" className="h-5 w-5" />
          <span className="font-semibold">Worklyn</span>
          <span className="text-muted-foreground">· shared, read-only</span>
        </div>
      </header>
      <main className="mx-auto flex max-w-4xl flex-col gap-6 px-6 py-8">
        {view.isPending && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        )}
        {view.isError && (
          <div className="rounded-lg border p-6">
            <h1 className="text-lg font-semibold">This link doesn&apos;t work</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              It may have expired or been removed. Ask the person who sent it for a new one.
            </p>
          </div>
        )}
        {view.data && <SharedContent v={view.data} />}
      </main>
    </div>
  );
}

function SharedContent({ v }: { v: SharedView }) {
  return (
    <>
      <div>
        <p className="text-xs text-muted-foreground">
          {v.workspace} · {v.project} · {v.kind === 'goal' ? 'Goal' : 'Task'}
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight [overflow-wrap:anywhere]">
          {v.title}
        </h1>
        <p className="mt-1 text-xs text-muted-foreground">
          {v.status.replace(/_/g, ' ')} · updated {new Date(v.updatedAt).toLocaleString()} · link
          works until {new Date(v.expiresAt).toLocaleDateString()}
        </p>
      </div>
      {v.task && <TaskBlock t={v.task} full />}
      {v.goal && (
        <>
          <section className="rounded-lg border p-4">
            <h2 className="text-sm font-semibold">What was asked</h2>
            <p className="mt-1 text-sm whitespace-pre-wrap">{v.goal.prompt}</p>
            <p className="mt-2 text-xs text-muted-foreground">
              {v.goal.progress.merged} of {v.goal.progress.total} tasks done
            </p>
          </section>
          {v.goal.tasks.map((t, i) => (
            <TaskBlock key={i} t={t} full={false} />
          ))}
        </>
      )}
    </>
  );
}

function TaskBlock({ t, full }: { t: SharedTask; full: boolean }) {
  return (
    <section className="flex flex-col gap-3 rounded-lg border p-4">
      {!full && (
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold [overflow-wrap:anywhere]">{t.title}</h2>
          <span className="text-xs text-muted-foreground">{t.status.replace(/_/g, ' ')}</span>
        </div>
      )}
      {full && (
        <div>
          <h2 className="text-sm font-semibold">What was asked</h2>
          <p className="mt-1 text-sm whitespace-pre-wrap">{t.description}</p>
        </div>
      )}
      {t.summary && (
        <div>
          <h3 className="text-xs font-medium text-muted-foreground">The agent&apos;s summary</h3>
          <p className="mt-1 text-sm whitespace-pre-wrap">{t.summary}</p>
        </div>
      )}
      {t.changes.length > 0 && (
        <ul className="flex flex-col gap-1">
          {t.changes.map((c) => (
            <li key={c.path} className="flex items-center gap-2 text-xs">
              <FileDiff className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate font-mono">{c.path}</span>
              <span className="font-mono text-success">+{c.additions}</span>
              <span className="font-mono text-destructive">−{c.deletions}</span>
            </li>
          ))}
        </ul>
      )}
      {t.patch && <Patch text={t.patch} />}
    </section>
  );
}

/** The diff, lines tinted; file headers shown as headings. */
function Patch({ text }: { text: string }) {
  const lines = text
    .split('\n')
    .filter((l) => !/^(index |--- |\+\+\+ |new file|deleted file)/.test(l));
  return (
    <pre className="max-h-[60vh] overflow-auto rounded-md border font-mono text-xs leading-5">
      {lines.map((l, i) => {
        const header = l.startsWith('diff --git ');
        return (
          <div
            key={i}
            className={cn(
              'px-3 whitespace-pre',
              header && 'mt-2 bg-muted/50 py-1 font-semibold first:mt-0',
              !header && l.startsWith('+') && 'bg-success/10',
              !header && l.startsWith('-') && 'bg-destructive/10',
              l.startsWith('@@') && 'text-muted-foreground',
            )}
          >
            {header ? l.replace(/^diff --git a\/(\S+) b\/.*$/, '$1') : l || ' '}
          </div>
        );
      })}
    </pre>
  );
}
