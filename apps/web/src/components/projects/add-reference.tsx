import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { FolderGit2, FolderOpen, Globe, Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import type { Project } from '@worklyn/shared';
import { FolderPicker } from '@/components/projects/folder-picker';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { errorMessage } from '@/lib/api';
import { serverFieldErrors } from '@/lib/form';
import { useAddReference } from '@/lib/queries';
import { cn } from '@/lib/utils';

/** "https://github.com/your-org/legacy-app.git" or "C:\projects\legacy-app" → "legacy-app". */
export function nameFrom(source: string): string {
  const last =
    source
      .trim()
      .replace(/[\\/]+$/, '')
      .split(/[\\/:]/)
      .pop() ?? '';
  return last.replace(/\.git$/i, '').slice(0, 80);
}

/**
 * Add the project to read right where it's picked (D163): its folder on the Worklyn PC or
 * its git URL. It becomes a Worklyn project that never pushes (agents only read it) and is
 * picked at once.
 */
export function AddReference({
  onAdded,
  startOpen,
}: {
  onAdded: (project: Project) => void;
  /** Open from the start: there is nothing to pick yet. */
  startOpen: boolean;
}) {
  const [open, setOpen] = useState(startOpen);
  const [source, setSource] = useState<'folder' | 'git'>('folder');
  const [where, setWhere] = useState('');
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [error, setError] = useState('');
  const addRef = useAddReference();
  const pending = addRef.isPending;

  const setPlace = (v: string) => {
    setWhere(v);
    setError('');
    if (!nameTouched) setName(nameFrom(v));
  };

  const add = () => {
    const url = where.trim();
    if (!url) return setError(source === 'folder' ? 'Pick the folder' : 'Paste the URL');
    if (!name.trim()) return setError('Give it a name');
    // The server works out the rest: a git repository is read as it is (its branch found), a
    // plain folder through Worklyn's own copy of it.
    addRef.mutate(
      { name: name.trim(), source: url },
      {
        onSuccess: ({ project, copied }) => {
          toast.success(`${project.name} added`, {
            description: `${copied ? 'Not a git folder, so Worklyn keeps its own read-only copy (your folder is unchanged). ' : ''}Ticked as a reference. Press Start setup to save it.`,
          });
          setWhere('');
          setName('');
          setNameTouched(false);
          setOpen(false);
          onAdded(project);
        },
        onError: (err) => {
          const f = serverFieldErrors(err);
          setError(f.name ?? f.source ?? f.repoUrl ?? errorMessage(err));
        },
      },
    );
  };

  return (
    <div className="mt-2">
      {!open && (
        <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
          <Plus className="h-3.5 w-3.5" />
          Add a project to read
        </Button>
      )}
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden"
          >
            <div className="flex flex-col gap-2.5 rounded-lg border bg-muted/20 p-3">
              <p className="text-xs font-medium">Where is the project to read?</p>
              <div role="radiogroup" aria-label="Where it is" className="flex gap-1.5">
                {(
                  [
                    { value: 'folder', label: 'Folder on this PC', icon: FolderGit2 },
                    { value: 'git', label: 'Git URL', icon: Globe },
                  ] as const
                ).map(({ value, label, icon: Icon }) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={source === value}
                    onClick={() => {
                      setSource(value);
                      setPlace('');
                    }}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors',
                      source === value
                        ? 'border-primary/40 bg-primary/10 text-foreground'
                        : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                    )}
                  >
                    <Icon className="size-3.5" />
                    {label}
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <Input
                  value={where}
                  onChange={(e) => setPlace(e.target.value)}
                  className="font-mono text-[13px]"
                  placeholder={
                    source === 'folder'
                      ? 'C:\\projects\\legacy-app'
                      : 'https://github.com/your-org/legacy-app.git'
                  }
                  spellCheck={false}
                  aria-label={source === 'folder' ? 'Its folder' : 'Its git URL'}
                />
                {source === 'folder' && (
                  <Button type="button" variant="outline" onClick={() => setBrowsing(true)}>
                    <FolderOpen className="h-4 w-4" />
                    Browse…
                  </Button>
                )}
              </div>
              <Input
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setNameTouched(true);
                  setError('');
                }}
                placeholder="Its name in Worklyn, e.g. Legacy app"
                aria-label="Its name in Worklyn"
              />
              {error && (
                <p role="alert" className="text-xs text-destructive">
                  {error}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                {source === 'folder'
                  ? 'Any folder on the PC that runs Worklyn, git or not. A plain folder is read through Worklyn’s own copy, refreshed when work starts: nothing is written into your folder.'
                  : 'Worklyn’s server reads it with its own git sign-in.'}{' '}
                Agents only read it; it never pushes.
              </p>
              <div className="flex justify-end gap-2">
                {!startOpen && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
                    Cancel
                  </Button>
                )}
                <Button type="button" size="sm" onClick={add} disabled={pending}>
                  {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Add and read it
                </Button>
              </div>
            </div>
            <FolderPicker
              open={browsing}
              onOpenChange={setBrowsing}
              initialPath={where || null}
              // Any folder: legacy code is often not in git (D163).
              choose="folder"
              onPick={(folder) => setPlace(folder)}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
