import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Loader2, Share2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { CreatedShareLink, ShareLink } from '@worklyn/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { api, errorMessage } from '@/lib/api';
import { copyText } from '@/lib/clipboard';

const DAYS = [1, 7, 30] as const;
const linkFor = (token: string) => `${window.location.origin}/share/${token}`;

/** Share one task or goal read-only with someone outside the team (D150). */
export function ShareButton({ kind, id }: { kind: 'tasks' | 'goals'; id: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Share2 className="h-3.5 w-3.5" />
        Share
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          {open && <ShareBody kind={kind} id={id} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function ShareBody({ kind, id }: { kind: 'tasks' | 'goals'; id: string }) {
  const key = [kind, id, 'share'];
  const qc = useQueryClient();
  const links = useQuery({
    queryKey: key,
    queryFn: () => api<ShareLink[]>('GET', `/api/${kind}/${id}/share`),
  });
  const [made, setMade] = useState<CreatedShareLink | null>(null);
  const create = useMutation({
    mutationFn: (days: number) =>
      api<CreatedShareLink>('POST', `/api/${kind}/${id}/share`, { days }),
    onSuccess: async (l) => {
      setMade(l);
      void qc.invalidateQueries({ queryKey: key });
      if (await copyText(linkFor(l.token))) toast.success('Link copied');
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  const remove = useMutation({
    mutationFn: (linkId: string) => api<null>('DELETE', `/api/share-links/${linkId}`),
    onSuccess: () => {
      toast.success('Link removed: it stops working now');
      void qc.invalidateQueries({ queryKey: key });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  return (
    <>
      <DialogHeader>
        <DialogTitle>Share read-only</DialogTitle>
        <DialogDescription>
          Anyone with the link sees this {kind === 'goals' ? 'goal' : 'task'}&apos;s request, the
          agent&apos;s summary and the changes, without signing in, until it expires. Nothing else
          in Worklyn.
        </DialogDescription>
      </DialogHeader>
      {made ? (
        <div className="flex items-center gap-2 rounded-md border p-2">
          <code className="min-w-0 flex-1 truncate text-xs">{linkFor(made.token)}</code>
          <Button
            size="sm"
            variant="ghost"
            aria-label="Copy link"
            onClick={() =>
              void copyText(linkFor(made.token)).then((ok) =>
                ok ? toast.success('Link copied') : toast.error('Could not copy'),
              )
            }
          >
            <Copy className="h-3.5 w-3.5" />
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">Make a link that works for</span>
          {DAYS.map((d) => (
            <Button
              key={d}
              size="sm"
              variant="outline"
              disabled={create.isPending}
              onClick={() => create.mutate(d)}
            >
              {create.isPending && create.variables === d && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              )}
              {d === 1 ? '1 day' : `${d} days`}
            </Button>
          ))}
        </div>
      )}
      {(links.data ?? []).length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">Working links</p>
          <ul className="divide-y rounded-md border">
            {links.data!.map((l) => (
              <li key={l.id} className="flex items-center gap-2 px-3 py-2 text-xs">
                <span className="min-w-0 flex-1">
                  {l.createdBy ?? 'Someone'} · until {new Date(l.expiresAt).toLocaleDateString()} ·{' '}
                  {l.views} {l.views === 1 ? 'view' : 'views'}
                </span>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7"
                  aria-label="Remove link"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(l.id)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
