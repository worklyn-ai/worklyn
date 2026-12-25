import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { ArrowRight, Loader2, TriangleAlert } from 'lucide-react';
import { inviteAcceptSchema } from '@worklyn/shared';
import { Field } from '@/components/forms/field';
import { PasswordInput } from '@/components/forms/password-input';
import { OpenInApp } from '@/components/open-in-app';
import { SubmitButton } from '@/components/forms/submit-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { errorMessage } from '@/lib/api';
import { serverFieldErrors, validate } from '@/lib/form';
import { useAcceptInvite, useInvitePreview, useLogout, useMe } from '@/lib/queries';
import { AuthLayout } from './auth-layout';

/** The token from /invite/<token>. */
export function inviteTokenFromPath(pathname: string): string | null {
  const m = /^\/invite\/([A-Za-z0-9_-]{10,200})\/?$/.exec(pathname);
  return m ? m[1]! : null;
}

const ROLE_TEXT = {
  member: 'You can create goals, approve plans and review the agents’ work.',
  business: 'You can ask for what you need in plain words, follow it, and try the result.',
  client: 'You can ask for what you need, follow it, and try the result.',
  owner: 'You can also manage projects, workers, integrations, the team, and ship to git.',
} as const;

export function InvitePage({ token }: { token: string }) {
  const navigate = useNavigate();
  const preview = useInvitePreview(token);
  const me = useMe();
  const logout = useLogout();
  const accept = useAcceptInvite();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  if (preview.isPending) {
    return (
      <AuthLayout title="Opening your invite…" subtitle="One moment.">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </AuthLayout>
    );
  }
  if (preview.isError) {
    return (
      <AuthLayout title="This invite can’t be used" subtitle={errorMessage(preview.error)}>
        <div className="flex gap-2 rounded-xl border p-3 text-sm text-muted-foreground">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          Ask the workspace owner to send you a new invite link.
        </div>
        <Button variant="outline" className="mt-4" onClick={() => navigate('/', { replace: true })}>
          Go to sign in
        </Button>
      </AuthLayout>
    );
  }

  const p = preview.data;
  const title = `Join ${p.organizationName}`;
  const subtitle = `${p.invitedBy ? `${p.invitedBy} invited you` : 'You were invited'} as ${
    {
      owner: 'an owner',
      member: 'a member',
      business: 'a business teammate',
      client: `a client from ${p.client}`,
    }[p.role]
  }. ${ROLE_TEXT[p.role]}`;

  if (me.data) {
    return (
      <AuthLayout title={title} subtitle={subtitle}>
        <p className="text-sm text-muted-foreground">
          You’re signed in as{' '}
          <span className="font-medium text-foreground">{me.data.user.email}</span>. Sign out to
          create your own account with this invite.
        </p>
        <Button className="mt-5" disabled={logout.isPending} onClick={() => logout.mutate()}>
          Sign out and continue
        </Button>
      </AuthLayout>
    );
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const result = validate(inviteAcceptSchema, { name, email, password });
    if (!result.ok) return setErrors(result.errors);
    setErrors({});
    accept.mutate(
      { token, input: { name, email, password } },
      {
        onSuccess: () => navigate('/', { replace: true }),
        onError: (err) => {
          setErrors(serverFieldErrors(err));
          setFormError(errorMessage(err));
        },
      },
    );
  };

  return (
    <AuthLayout title={title} subtitle={subtitle}>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <Field id="name" label="Your name" error={errors.name}>
          <Input id="name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </Field>
        <Field id="email" label="Email" error={errors.email}>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field
          id="password"
          label="Password"
          error={errors.password}
          hint="At least 10 characters."
        >
          <PasswordInput
            id="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        {formError && !Object.values(errors).some(Boolean) && (
          <p role="alert" className="text-sm text-destructive">
            {formError}
          </p>
        )}
        <SubmitButton pending={accept.isPending} className="group mt-3 h-9 w-full rounded-md">
          Join workspace
          <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
        </SubmitButton>
        <OpenInApp link={window.location.href} />
      </form>
    </AuthLayout>
  );
}
