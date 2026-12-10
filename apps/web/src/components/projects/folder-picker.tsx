import { useState } from 'react';
import { ArrowUp, Check, Folder, FolderGit2, HardDrive, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { errorMessage } from '@/lib/api';
import { useLocalFolders } from '@/lib/queries';
import { cn } from '@/lib/utils';

/* ---------- Pick a git folder on the Worklyn PC (D79) ---------- */

export function FolderPicker({
  open,
  onOpenChange,
  initialPath,
  onPick,
  where = 'server',
  choose = 'repo',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialPath: string | null;
  onPick: (path: string) => void;
  /** The Worklyn PC (adding a local project), or your own computer via your worker (D128). */
  where?: 'server' | 'mine';
  /** A git repository (default), or any folder, e.g. where to put a new copy (D132). */
  choose?: 'repo' | 'folder';
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[80vh] flex-col gap-0 p-0 sm:max-w-lg">
        {open && (
          <Browser
            where={where}
            choose={choose}
            initialPath={initialPath}
            onPick={(p) => {
              onPick(p);
              onOpenChange(false);
            }}
            onCancel={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function Browser({
  where,
  choose,
  initialPath,
  onPick,
  onCancel,
}: {
  where: 'server' | 'mine';
  choose: 'repo' | 'folder';
  initialPath: string | null;
  onPick: (path: string) => void;
  onCancel: () => void;
}) {
  const [path, setPath] = useState<string | null>(initialPath);
  const [selected, setSelected] = useState<string | null>(null);
  const listing = useLocalFolders(path, where);
  const data = listing.data;
  // A typed path that doesn't exist, or (on your computer) no worker running.
  const failed = listing.isError;
  // Any folder: the one you are in. A repository: the one you clicked, or are in.
  const chosen =
    choose === 'folder' ? (data?.path ?? null) : (selected ?? (data?.isGitRepo ? data.path : null));

  const go = (p: string | null) => {
    setSelected(null);
    setPath(p);
  };

  return (
    <>
      <DialogHeader className="border-b p-4">
        <DialogTitle>
          {choose === 'folder' ? 'Choose a folder' : 'Choose a project folder'}
        </DialogTitle>
        <DialogDescription>
          {where === 'mine'
            ? `Folders on your computer${data ? ` (${data.host})` : ''}, listed by your worker.`
            : `Folders on the PC that runs Worklyn${data ? ` (${data.host})` : ''}.`}{' '}
          {choose === 'folder'
            ? 'Open the folder you want, then press Use this folder.'
            : 'Pick a git repository: it is marked with a branch icon.'}
        </DialogDescription>
      </DialogHeader>

      <div className="flex items-center gap-2 border-b px-4 py-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={path === null}
          onClick={() => go(data?.parent ?? null)}
          aria-label="Up one folder"
        >
          <ArrowUp className="h-3.5 w-3.5" />
        </Button>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
          {path ?? 'This PC'}
        </span>
      </div>

      <div className="min-h-64 flex-1 overflow-y-auto p-2">
        {listing.isPending ? (
          <div className="flex h-40 items-center justify-center text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
        ) : failed ? (
          <div className="flex flex-col items-start gap-2 p-3 text-sm">
            <p className="text-destructive">{errorMessage(listing.error)}</p>
            {path !== null && (
              <Button type="button" variant="outline" size="sm" onClick={() => go(null)}>
                Start from the top
              </Button>
            )}
          </div>
        ) : data && data.folders.length === 0 ? (
          <p className="p-3 text-sm text-muted-foreground">No folders here.</p>
        ) : (
          <ul className="flex flex-col">
            {data?.folders.map((f) => {
              const Icon = path === null ? HardDrive : f.isGitRepo ? FolderGit2 : Folder;
              const active = chosen === f.path;
              return (
                <li key={f.path}>
                  <button
                    type="button"
                    onClick={() =>
                      choose === 'repo' && f.isGitRepo ? setSelected(f.path) : go(f.path)
                    }
                    onDoubleClick={() => go(f.path)}
                    className={cn(
                      'flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors',
                      active ? 'bg-accent' : 'hover:bg-accent/50',
                    )}
                  >
                    <Icon
                      className={cn(
                        'h-4 w-4 shrink-0',
                        f.isGitRepo ? 'text-primary' : 'text-muted-foreground',
                      )}
                      strokeWidth={1.75}
                    />
                    <span className="min-w-0 flex-1 truncate">{f.name}</span>
                    {f.isGitRepo && (
                      <span className="text-[11px] text-muted-foreground">git repo</span>
                    )}
                    {active && <Check className="h-4 w-4 text-primary" />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <DialogFooter className="items-center border-t p-4 sm:justify-between">
        <span className="truncate text-xs text-muted-foreground">
          {chosen ? (
            <span className="font-mono">{chosen}</span>
          ) : choose === 'folder' ? (
            'Open the folder to use, then choose it.'
          ) : (
            'Click a git repository to choose it; double-click to open a folder.'
          )}
        </span>
        <div className="flex shrink-0 gap-2">
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="button" disabled={!chosen} onClick={() => chosen && onPick(chosen)}>
            Use this folder
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}
