import { useId, useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import type { CreatedPasswordReset, TeamMember } from '@worklyn/shared';
import { PasswordInput } from '@/components/forms/password-input';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/api';
import { useShareableOrigin } from '@/lib/queries';
import { CopyLink, OnlyHere } from './copy-link';

/** A link for a teammate who forgot their password (D250). The owner gives their own again. */
export function ResetLink({ m, onDone }: { m: TeamMember; onDone: () => void }) {
  const id = useId();
  const [password, setPassword] = useState('');
  const { origin } = useShareableOrigin();
  const make = useMutation({
    mutationFn: () =>
      api<CreatedPasswordReset>('POST', `/api/team/members/${m.id}/password-reset`, { password }),
    onSettled: () => setPassword(''),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (password) make.mutate();
  };
  return (
    <div className="mt-3 rounded-lg border bg-muted/20 p-3 text-xs">
      {make.data ? (
        <div className="flex flex-col gap-2">
          <CopyLink link={`${origin}/#reset=${make.data.token}`} />
          <p className="text-muted-foreground">
            Send it only to {m.name}, in a private message. It works once, for 1 hour. Their old
            password works until they use it.
            <OnlyHere />
          </p>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={onDone}>
            Done
          </Button>
        </div>
      ) : (
        <form onSubmit={submit}>
          <label htmlFor={id} className="font-medium">
            Your own password
          </label>
          <p className="mt-0.5 text-muted-foreground">
            To be sure it is you. You then get a link for {m.name} to choose a new password.
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <div className="min-w-0 flex-1 basis-48">
              <PasswordInput
                id={id}
                autoFocus
                autoComplete="current-password"
                value={password}
                aria-invalid={make.isError}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <Button type="button" size="sm" variant="ghost" onClick={onDone}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={!password || make.isPending}>
              {make.isPending && <Loader2 className="size-3.5 animate-spin" />}
              Make link
            </Button>
          </div>
          {make.isError && (
            <p role="alert" className="mt-2 text-destructive">
              {errorMessage(make.error)}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
