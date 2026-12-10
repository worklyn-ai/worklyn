import { useState, type FormEvent } from 'react';
import { loginInputSchema } from '@worklyn/shared';
import { ArrowRight } from 'lucide-react';
import { Field } from '@/components/forms/field';
import { PasswordInput } from '@/components/forms/password-input';
import { SubmitButton } from '@/components/forms/submit-button';
import { Input } from '@/components/ui/input';
import { errorMessage } from '@/lib/api';
import { validate } from '@/lib/form';
import { useLogin } from '@/lib/queries';
import { AuthLayout } from './auth-layout';

export function LoginPage() {
  const login = useLogin();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const result = validate(loginInputSchema, { email, password });
    if (!result.ok) return setErrors(result.errors);
    setErrors({});
    login.mutate({ email, password }, { onError: (err) => setFormError(errorMessage(err)) });
  };

  return (
    <AuthLayout title="Welcome back" subtitle="Sign in to your Worklyn workspace.">
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <Field id="email" label="Email" error={errors.email}>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            autoFocus
            value={email}
            aria-invalid={Boolean(errors.email)}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field id="password" label="Password" error={errors.password}>
          <PasswordInput
            id="password"
            autoComplete="current-password"
            value={password}
            aria-invalid={Boolean(errors.password)}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        {formError && (
          <p role="alert" className="text-sm text-destructive">
            {formError}
          </p>
        )}
        <SubmitButton pending={login.isPending} className="group mt-3 h-9 w-full rounded-md">
          Sign in
          <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
        </SubmitButton>
      </form>
    </AuthLayout>
  );
}
