import { useState } from 'react';
import { ArrowUpCircle, ExternalLink } from 'lucide-react';
import { LATEST_COMMAND, STORE_PAGE } from '@worklyn/shared';
import { Command } from '@/components/tasks/command-block';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useIsOwner, useServerInfo } from '@/lib/queries';
import { cn } from '@/lib/utils';

/** "A newer Worklyn is out" (D188): under the version in the sidebar, with how to update. */
export function UpdateNote({ compact = false }: { compact?: boolean }) {
  const info = useServerInfo().data;
  const owner = useIsOwner();
  const [open, setOpen] = useState(false);
  if (!info?.update) return null;
  const npx = info.updateSteps.startsWith(LATEST_COMMAND);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Worklyn v${info.update} is out`}
        title={compact ? `Worklyn v${info.update} is out` : undefined}
        className={cn(
          'flex items-center gap-2 rounded-md text-xs text-ember transition-colors hover:bg-accent/50',
          compact ? 'h-6 w-10 justify-center' : 'px-2 py-1',
        )}
      >
        <ArrowUpCircle className="h-3.5 w-3.5" strokeWidth={1.75} />
        {!compact && <span>v{info.update} is out</span>}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Worklyn v{info.update} is out</DialogTitle>
            <DialogDescription>
              This server runs v{info.version}.{' '}
              <a
                href="https://www.worklyn.team/changelog"
                target="_blank"
                rel="noreferrer"
                className="underline underline-offset-2"
              >
                What’s new
              </a>
            </DialogDescription>
          </DialogHeader>
          {owner ? (
            <div className="flex flex-col gap-2 text-sm">
              <p className="text-muted-foreground">
                On the computer that runs Worklyn: {info.updateSteps}. Your data is kept.
              </p>
              {npx && <Command text={`${LATEST_COMMAND} stop\n${LATEST_COMMAND}`} />}
              {info.updatePage && (
                <Button asChild className="mt-2 self-start">
                  <a href={info.updatePage} target="_blank" rel="noreferrer">
                    <ExternalLink />
                    {info.updatePage === STORE_PAGE ? 'Open Microsoft Store' : 'Download'}
                  </a>
                </Button>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              Ask the person who runs this Worklyn to update it. Your work and data stay as they
              are.
            </p>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
