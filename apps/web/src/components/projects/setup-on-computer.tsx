import { useState } from 'react';
import {
  Check,
  Download,
  ExternalLink,
  FolderOpen,
  FolderSearch,
  Laptop,
  Loader2,
  Terminal,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import type { Project } from '@worklyn/shared';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { FolderPicker } from '@/components/projects/folder-picker';
import { Command } from '@/components/tasks/command-block';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { errorMessage } from '@/lib/api';
import { EDITORS, editorUrl, setProjectFolder, useEditor, useProjectFolder } from '@/lib/editor';
import { useCheckMyFolder, useCloneMyFolder, useProjectSource } from '@/lib/queries';

/*
 * Set a project up on YOUR computer (D132). Agents work on the server; to run and test their
 * work, each person needs the project on their own computer too. Either point at a clone you
 * already have (your worker checks it is this project), or get a copy from the Worklyn server
 * (fast, on the local network, no GitHub/GitLab sign-in needed). Saved per browser, like
 * Ctrl+click and Try it (D126, D127).
 */

const dismissKey = (id: string) => `worklyn.setupDismissed.${id}`;

export function SetupOnComputer({ project }: { project: Project }) {
  const folder = useProjectFolder(project.id);
  const [dismissed, setDismissed] = useState(
    () => localStorage.getItem(dismissKey(project.id)) === '1',
  );
  const [open, setOpen] = useState(false);
  const editor = useEditor();
  const editorName = EDITORS.find((e) => e.id === editor)?.name ?? 'your editor';

  // Set up: one quiet line, with what you can do from here.
  if (folder && !open) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-4 py-2.5 text-sm">
        <Check className="size-4 text-success" aria-hidden />
        <span className="text-muted-foreground">On this computer:</span>
        <span className="min-w-0 truncate font-mono text-xs" title={folder}>
          {folder}
        </span>
        <span className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="sm" asChild>
            <a href={editorUrl(editor, folder)}>
              <ExternalLink className="size-3.5" />
              Open in {editorName}
            </a>
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
            Change
          </Button>
        </span>
      </div>
    );
  }

  // Not wanted now: a small way back in.
  if (dismissed && !open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex w-fit items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
      >
        <Laptop className="size-3.5" />
        Set this project up on this computer
      </button>
    );
  }

  return (
    <SetupCard
      project={project}
      current={folder}
      onDone={() => setOpen(false)}
      onDismiss={() => {
        localStorage.setItem(dismissKey(project.id), '1');
        setDismissed(true);
        setOpen(false);
      }}
    />
  );
}

function SetupCard({
  project,
  current,
  onDone,
  onDismiss,
}: {
  project: Project;
  current: string | null;
  onDone: () => void;
  onDismiss: () => void;
}) {
  const source = useProjectSource(project.id);
  const check = useCheckMyFolder();
  const clone = useCloneMyFolder();
  const [mode, setMode] = useState<'choose' | 'copy'>('choose');
  const [browsing, setBrowsing] = useState<'existing' | 'parent' | null>(null);
  const [parent, setParent] = useState('');
  const [name, setName] = useState('');
  const [terminal, setTerminal] = useState(false);
  const busy = check.isPending || clone.isPending;
  const folderName = name || source.data?.name || 'project';

  const saved = (folder: string, how: string) => {
    setProjectFolder(project.id, folder);
    toast.success(how, { description: folder });
    onDone();
  };

  const chooseExisting = (folder: string) =>
    check.mutate(
      { projectId: project.id, folder },
      {
        onSuccess: (r) => saved(r.folder, `${project.name} is set up on this computer`),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );

  const getCopy = () =>
    clone.mutate(
      { projectId: project.id, parent, name: folderName },
      {
        onSuccess: (r) => saved(r.folder, `Got a copy of ${project.name}`),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );

  return (
    <SpotlightCard className="relative flex flex-col gap-4 p-5">
      <button
        type="button"
        onClick={current ? onDone : onDismiss}
        aria-label={current ? 'Close' : 'Not now'}
        title={current ? 'Close' : 'Not now'}
        className="absolute top-3 right-3 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        <X className="size-4" />
      </button>
      <div className="flex items-start gap-3 pr-8">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full border">
          <Laptop className="size-4 text-muted-foreground" />
        </span>
        <div>
          <p className="font-semibold">Set up {project.name} on this computer</p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Agents work on the server. To run and test their work, you need the project here too.
            Each person does this once, on their own computer: your worker does the work.
          </p>
        </div>
      </div>

      {mode === 'choose' ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={busy} onClick={() => setBrowsing('existing')}>
            {check.isPending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <FolderOpen className="size-4" />
            )}
            I already have it: choose its folder
          </Button>
          <Button disabled={busy} onClick={() => setMode('copy')}>
            <Download className="size-4" />
            Get a copy here
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3 rounded-xl border p-4">
          <p className="text-sm">
            Your worker copies the project from Worklyn: fast on your network, and no GitHub or
            GitLab sign-in needed.
            {source.data?.upstream
              ? ' Afterwards, pull, push and pull requests go to the real repository with your own account.'
              : ''}
          </p>
          <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
            Put it in
            <div className="flex gap-2">
              <Input
                value={parent}
                onChange={(e) => setParent(e.target.value)}
                placeholder="D:\projects"
                className="font-mono text-sm"
                aria-label="Folder to put the copy in"
              />
              <Button type="button" variant="outline" onClick={() => setBrowsing('parent')}>
                <FolderSearch className="size-4" />
                Browse…
              </Button>
            </div>
          </label>
          <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
            New folder name
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={source.data?.name ?? 'project'}
              className="font-mono text-sm"
              aria-label="New folder name"
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={busy || !parent.trim()} onClick={getCopy}>
              {clone.isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Download className="size-4" />
              )}
              {clone.isPending ? 'Getting a copy…' : 'Get a copy'}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setMode('choose')}>
              Back
            </Button>
            {clone.isPending && (
              <span className="text-xs text-muted-foreground">
                A big project can take a few minutes.
              </span>
            )}
          </div>
        </div>
      )}

      <div>
        <button
          type="button"
          onClick={() => setTerminal((t) => !t)}
          aria-expanded={terminal}
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <Terminal className="size-3.5" />
          {terminal ? 'Hide' : 'Or do it yourself in a terminal'}
        </button>
        {terminal && (
          <div className="mt-2 flex flex-col gap-2 text-xs text-muted-foreground">
            {source.data?.upstream ? (
              <>
                <p>
                  Clone it with your own access to the repository, then choose its folder above:
                </p>
                <Command text={`git clone ${source.data.upstream} ${folderName}`} />
              </>
            ) : (
              <p>
                This project lives in a folder on the Worklyn PC, so there is no address to clone
                from. Use “Get a copy here”.
              </p>
            )}
            <p>Worklyn projects are Git repositories (GitHub, GitLab, Gitea, a private server).</p>
          </div>
        )}
      </div>

      <FolderPicker
        where="mine"
        choose={browsing === 'parent' ? 'folder' : 'repo'}
        open={browsing !== null}
        onOpenChange={(o) => !o && setBrowsing(null)}
        initialPath={null}
        onPick={(picked) => {
          if (browsing === 'existing') chooseExisting(picked);
          else setParent(picked);
          setBrowsing(null);
        }}
      />
    </SpotlightCard>
  );
}
