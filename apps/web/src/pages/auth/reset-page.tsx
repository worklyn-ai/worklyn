import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Loader2, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { passwordResetUseSchema, type PasswordResetPreview } from '@worklyn/shared';
import { Field } from '@/components/forms/field';
import { PasswordInput } from '@/components/forms/password-input';
import { SubmitButton } from '@/components/forms/submit-button';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/api';
import { serverFieldErrors, validate } from '@/lib/form';
import { AuthLayout } from './auth-layout';

/** Choosing a new password with a link (D250). Afterwards they sign in with it. */
export function ResetPage({
  token,
  onDone,
}: {
  token: string;
  /** With the email to sign in with, once the password is changed. */
  onDone: (email?: string) => void;
}) {
  const qc = useQueryClient();
  const preview = useQuery({
    queryKey: ['password-reset', token],
    queryFn: () => api<PasswordResetPreview>('POST', '/api/password-resets/preview', { token }),
    retry: false,
    gcTime: 0,
  });
  const change = useMutation({
    mutationFn: (password: string) =>
      api<{ email: string }>('POST', '/api/password-resets/use', { token, password }),
  });
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | undefined>();

  if (preview.isPending) {
    return (
      <AuthLayout title="Checking your link…" subtitle="">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </AuthLayout>
    );
  }
  if (preview.isError) {
    return (
      <AuthLayout title="This link can’t be used" subtitle={errorMessage(preview.error)}>
        <div className="flex gap-2 rounded-xl border p-3 text-sm text-muted-foreground">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          Your password has not changed.
        </div>
        <Button variant="outline" className="mt-4" onClick={() => onDone()}>
          Go to sign in
        </Button>
      </AuthLayout>
    );
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const result = validate(passwordResetUseSchema, { token, password });
    if (!result.ok) return setError(result.errors.password);
    setError(undefined);
    change.mutate(password, {
      onSuccess: async ({ email }) => {
        // Whoever was signed in on this page may be out now too.
        await qc.invalidateQueries({ queryKey: ['me'] });
        toast.success('Password changed. Sign in with the new one.');
        onDone(email);
      },
      onError: (err) => setError(serverFieldErrors(err).password ?? errorMessage(err)),
    });
  };

  const p = preview.data;
  return (
    <AuthLayout title="Choose a new password" subtitle={`For ${p.name} in ${p.organizationName}.`}>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {/* So a password manager knows which account this is for. */}
        <input type="email" autoComplete="username" value={p.email} readOnly hidden />
        <Field id="password" label="New password" error={error} hint="At least 10 characters.">
          <PasswordInput
            id="password"
            autoComplete="new-password"
            autoFocus
            value={password}
            aria-invalid={Boolean(error)}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <p className="text-xs text-muted-foreground">
          {p.email} is then signed out everywhere, and AI tools connected with a token stop.
        </p>
        <SubmitButton pending={change.isPending} className="group mt-3 h-9 w-full rounded-md">
          Save new password
          <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
        </SubmitButton>
      </form>
    </AuthLayout>
  );
}
