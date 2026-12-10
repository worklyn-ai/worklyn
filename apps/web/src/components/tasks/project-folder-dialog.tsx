import { useState } from 'react';
import { FolderOpen, FolderSearch } from 'lucide-react';
import { FolderPicker } from '@/components/projects/folder-picker';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { cleanFolder } from '@/lib/editor';

/**
 * Asks once where a project is cloned on this computer (D126, D127): "Try it" puts branches
 * there, and Ctrl+click opens its files in your editor. Saved in this browser only.
 */
export function ProjectFolderDialog({
  open,
  projectName,
  current,
  editorName,
  onSave,
  onClose,
}: {
  open: boolean;
  projectName: string;
  current: string | null;
  editorName: string;
  onSave: (folder: string | null) => void;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FolderOpen className="h-4 w-4 text-muted-foreground" />
            Where is {projectName} on this computer?
          </DialogTitle>
          <DialogDescription>
            Your own clone of it. &quot;Try it&quot; puts task and goal branches there for you (your
            worker does it), and Ctrl+click in the console opens its files in {editorName}.
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so it starts from the saved folder each time. */}
        {open && <FolderForm current={current} onSave={onSave} />}
      </DialogContent>
    </Dialog>
  );
}

function FolderForm({
  current,
  onSave,
}: {
  current: string | null;
  onSave: (folder: string | null) => void;
}) {
  const [value, setValue] = useState(current ?? '');
  const [error, setError] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState(false);

  const save = () => {
    const folder = cleanFolder(value);
    if (!folder) {
      setError('Paste the full folder path, like D:\\projects\\my-app or /Users/me/my-app');
      return;
    }
    onSave(folder);
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      className="flex flex-col gap-2"
    >
      <div className="flex gap-2">
        <Input
          autoFocus
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
          placeholder="D:\projects\my-app"
          aria-label="Project folder"
          aria-invalid={error ? true : undefined}
          className="font-mono text-sm"
        />
        {/* Your own computer's folders, listed by your worker (D128). */}
        <Button type="button" variant="outline" onClick={() => setBrowsing(true)}>
          <FolderSearch className="h-4 w-4" />
          Browse…
        </Button>
      </div>
      <FolderPicker
        where="mine"
        open={browsing}
        onOpenChange={setBrowsing}
        initialPath={cleanFolder(value)}
        onPick={(picked) => {
          setValue(picked);
          setError(null);
        }}
      />
      {error && <p className="text-xs text-destructive">{error}</p>}
      <p className="text-xs text-muted-foreground">
        Saved in this browser only. Browse needs your worker running on this computer.
      </p>
      <DialogFooter className="mt-2">
        {current && (
          <Button type="button" variant="ghost" onClick={() => onSave(null)}>
            Forget it
          </Button>
        )}
        <Button type="submit">Save</Button>
      </DialogFooter>
    </form>
  );
}
