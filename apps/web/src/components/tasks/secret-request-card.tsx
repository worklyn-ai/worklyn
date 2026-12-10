import { useState } from 'react';
import { Check, KeyRound, Loader2, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { neededSecrets, type Task } from '@worklyn/shared';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { errorMessage } from '@/lib/api';
import { useIsOwner, useProjectSecrets, useReworkTask, useSetProjectSecret } from '@/lib/queries';

/**
 * The agent stopped because it needs a secret (D147): add it here (owners), then run again.
 * Shown while the result can be sent back.
 */
export function SecretRequestCard({ task }: { task: Task }) {
  const asked = neededSecrets(task.latestExecution?.summary);
  const secrets = useProjectSecrets(asked.length ? task.projectId : undefined);
  const isOwner = useIsOwner();
  const rework = useReworkTask();
  if (!asked.length || task.kind !== 'work') return null;
  if (!['review', 'failed', 'merge_conflict'].includes(task.status)) return null;
  const have = new Set((secrets.data ?? []).map((s) => s.name));
  const missing = asked.filter((n) => !have.has(n));

  const runAgain = () =>
    rework.mutate(
      {
        id: task.id,
        comment: `The secrets you asked for are set now as environment variables: ${asked.join(', ')}. Continue the work.`,
      },
      {
        onSuccess: () => toast.success('Running again with the secrets'),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );

  return (
    <SpotlightCard className="flex flex-col gap-3 border-warning/40 p-5">
      <div className="flex items-center gap-2">
        <KeyRound className="h-4 w-4 text-warning" />
        <h2 className="text-sm font-semibold">
          The agent needs {asked.length === 1 ? 'a secret' : 'secrets'}
        </h2>
      </div>
      <p className="text-xs text-muted-foreground">
        Its answer above says why. Saved for this project, encrypted, and given to agents as
        environment variables; never shown in prompts or the log.
      </p>
      <ul className="flex flex-col gap-2">
        {asked.map((name) => (
          <SecretRow
            key={name}
            projectId={task.projectId}
            name={name}
            set={have.has(name)}
            canSet={isOwner}
          />
        ))}
      </ul>
      {!isOwner && missing.length > 0 && (
        <p className="text-xs text-muted-foreground">Ask a workspace owner to add it.</p>
      )}
      <Button
        className="w-fit"
        disabled={missing.length > 0 || rework.isPending}
        onClick={runAgain}
      >
        {rework.isPending ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <RotateCcw className="h-4 w-4" />
        )}
        Run again
      </Button>
    </SpotlightCard>
  );
}

function SecretRow({
  projectId,
  name,
  set,
  canSet,
}: {
  projectId: string;
  name: string;
  set: boolean;
  canSet: boolean;
}) {
  const save = useSetProjectSecret(projectId);
  const [value, setValue] = useState('');
  return (
    <li className="flex flex-wrap items-center gap-2">
      <span className="font-mono text-xs">{name}</span>
      {set ? (
        <span className="flex items-center gap-1 text-xs text-success">
          <Check className="h-3.5 w-3.5" /> Set
        </span>
      ) : canSet ? (
        <form
          className="flex min-w-0 flex-1 gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!value) return;
            save.mutate(
              { name, value },
              {
                onSuccess: () => {
                  setValue('');
                  toast.success(`${name} saved`);
                },
                onError: (err) => toast.error(errorMessage(err)),
              },
            );
          }}
        >
          <Input
            type="password"
            autoComplete="off"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Value"
            aria-label={`Value for ${name}`}
            className="h-8"
          />
          <Button size="sm" type="submit" disabled={!value || save.isPending}>
            Save
          </Button>
        </form>
      ) : (
        <span className="text-xs text-muted-foreground">Not set</span>
      )}
    </li>
  );
}
