import { useState } from 'react';
import { FolderInput, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import type { ProjectScripts, TryResult } from '@worklyn/shared';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api';
import { EDITORS, setProjectFolder, useEditor, useProjectFolder } from '@/lib/editor';
import { useTryGoal, useTryTask } from '@/lib/queries';
import { ProjectFolderDialog } from './project-folder-dialog';
import { Command } from './command-block';

/** Whether this browser runs on the Worklyn server's own computer. */
const onServerComputer = () => ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

/**
 * "Put it in my folder" (D127), for a task or a whole goal: the branch goes into YOUR clone of
 * the project, fetched there by your own worker, so each person gets their own path. On the
 * server's computer, a local project's folder is used as before unless you set your own.
 */
export function TryInMyFolder({
  kind,
  id,
  projectId,
  projectName,
  projectLocal,
  label,
  scripts = null,
}: {
  kind: 'task' | 'goal';
  id: string;
  projectId: string;
  projectName: string;
  /** The project points at a folder on the server's computer (D67). */
  projectLocal: boolean;
  label: string;
  /** The project's approved commands (D144): how to set it up and run it. */
  scripts?: ProjectScripts | null;
}) {
  const tryTask = useTryTask();
  const tryGoal = useTryGoal();
  const pending = tryTask.isPending || tryGoal.isPending;
  const myFolder = useProjectFolder(projectId);
  const editor = useEditor();
  const editorName = EDITORS.find((e) => e.id === editor)?.name ?? 'your editor';
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState<TryResult | null>(null);

  const run = (folder: string | null) => {
    const mutation = kind === 'task' ? tryTask : tryGoal;
    mutation.mutate(
      { id, folder },
      {
        onSuccess: (r) => {
          setResult(r);
          toast.success(
            r.yours ? 'The branch is in your folder' : 'The branch is in the project folder',
          );
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  const start = () => {
    if (myFolder) run(myFolder);
    else if (projectLocal && onServerComputer()) run(null);
    else setAsking(true);
  };

  return (
    <div className="flex flex-col gap-2">
      {result ? (
        <>
          <p className="text-xs text-muted-foreground">
            {result.yours
              ? 'The branch is in your folder. Run it like any branch:'
              : 'The branch is in the project folder on this computer. Run it like any branch:'}
          </p>
          {/* Then set it up and run it with the project's approved commands (D144). */}
          <Command
            text={[
              `cd "${result.folder}"`,
              `git checkout ${result.branch}`,
              ...(scripts?.setup ? [scripts.setup] : []),
              ...(scripts?.dev ? [scripts.dev] : []),
            ].join('\n')}
          />
          {scripts?.previewUrl && (
            <a
              href={scripts.previewUrl}
              target="_blank"
              rel="noreferrer"
              className="w-fit text-xs text-primary hover:underline"
            >
              Then open {scripts.previewUrl}
            </a>
          )}
        </>
      ) : (
        <Button variant="outline" className="w-fit" disabled={pending} onClick={start}>
          {pending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <FolderInput className="h-4 w-4" />
          )}
          {label}
        </Button>
      )}
      <button
        type="button"
        onClick={() => setAsking(true)}
        className="w-fit text-left text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
      >
        {myFolder
          ? `Your folder: ${myFolder} (change)`
          : `Set where ${projectName} is on this computer`}
      </button>
      <ProjectFolderDialog
        open={asking}
        projectName={projectName}
        current={myFolder}
        editorName={editorName}
        onClose={() => setAsking(false)}
        onSave={(folder) => {
          setProjectFolder(projectId, folder);
          setAsking(false);
          if (folder) run(folder);
        }}
      />
    </div>
  );
}
