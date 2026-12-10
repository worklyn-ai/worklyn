import { useState, type FormEvent } from 'react';
import { setupInputSchema } from '@worklyn/shared';
import { ArrowRight } from 'lucide-react';
import { Field } from '@/components/forms/field';
import { PasswordInput } from '@/components/forms/password-input';
import { SubmitButton } from '@/components/forms/submit-button';
import { Input } from '@/components/ui/input';
import { errorMessage } from '@/lib/api';
import { serverFieldErrors, validate } from '@/lib/form';
import { useSetup } from '@/lib/queries';
import { AuthLayout } from './auth-layout';

export function SetupPage() {
  const setup = useSetup();
  const [values, setValues] = useState({ organizationName: '', name: '', email: '', password: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const set = (key: keyof typeof values) => (e: { target: { value: string } }) => {
    setValues((v) => ({ ...v, [key]: e.target.value }));
    setErrors((errs) => ({ ...errs, [key]: '' }));
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const result = validate(setupInputSchema, values);
    if (!result.ok) return setErrors(result.errors);
    setup.mutate(values, {
      onError: (err) => {
        setErrors(serverFieldErrors(err));
        setFormError(errorMessage(err));
      },
    });
  };

  const field = (key: keyof typeof values) => ({
    id: key,
    value: values[key],
    onChange: set(key),
    'aria-invalid': Boolean(errors[key]),
  });

  return (
    <AuthLayout
      title="Create your workspace"
      subtitle="You are the first person here, so you become the owner."
    >
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <Field id="organizationName" label="Workspace name" error={errors.organizationName}>
          <Input {...field('organizationName')} placeholder="Acme Engineering" autoFocus />
        </Field>
        <Field id="name" label="Your name" error={errors.name}>
          <Input {...field('name')} autoComplete="name" />
        </Field>
        <Field id="email" label="Email" error={errors.email}>
          <Input {...field('email')} type="email" autoComplete="email" />
        </Field>
        <Field
          id="password"
          label="Password"
          error={errors.password}
          hint="At least 10 characters."
        >
          <PasswordInput {...field('password')} autoComplete="new-password" />
        </Field>
        {formError && !Object.values(errors).some(Boolean) && (
          <p role="alert" className="text-sm text-destructive">
            {formError}
          </p>
        )}
        <SubmitButton pending={setup.isPending} className="group mt-3 h-9 w-full rounded-md">
          Create workspace
          <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
        </SubmitButton>
      </form>
    </AuthLayout>
  );
}
