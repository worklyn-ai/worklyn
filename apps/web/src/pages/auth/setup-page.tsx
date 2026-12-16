import { useState, type FormEvent } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { setupInputSchema } from '@worklyn/shared';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Field } from '@/components/forms/field';
import { PasswordInput } from '@/components/forms/password-input';
import { SubmitButton } from '@/components/forms/submit-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { errorMessage } from '@/lib/api';
import { serverFieldErrors, validate } from '@/lib/form';
import { useSetup } from '@/lib/queries';
import { AuthLayout } from './auth-layout';

type Key = 'organizationName' | 'name' | 'email' | 'password';

/** Creating the workspace, one short step at a time, each sliding in after the last (D190). */
const STEPS: { title: string; subtitle: string; keys: Key[] }[] = [
  {
    title: 'Name your workspace',
    subtitle: 'You are the first person here, so you become its owner.',
    keys: ['organizationName'],
  },
  {
    title: 'Who are you?',
    subtitle: 'Your teammates see your name on the work you ask for.',
    keys: ['name', 'email'],
  },
  {
    title: 'Choose a password',
    subtitle: 'You sign in with your email and this password.',
    keys: ['password'],
  },
];

export function SetupPage() {
  const setup = useSetup();
  const still = useReducedMotion() ?? false;
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState(1);
  const [values, setValues] = useState({ organizationName: '', name: '', email: '', password: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const set = (key: Key) => (e: { target: { value: string } }) => {
    setValues((v) => ({ ...v, [key]: e.target.value }));
    setErrors((errs) => ({ ...errs, [key]: '' }));
  };

  /** Errors for these fields only, from the full rules. */
  const check = (keys: Key[]) => {
    const result = validate(setupInputSchema, values);
    if (result.ok) return {};
    return Object.fromEntries(
      Object.entries(result.errors).filter(([k]) => keys.includes(k as Key)),
    );
  };

  const go = (to: number) => {
    setDir(to > step ? 1 : -1);
    setStep(to);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const found = check(STEPS[step]!.keys);
    if (Object.keys(found).length) return setErrors(found);
    if (step < STEPS.length - 1) return go(step + 1);
    setup.mutate(values, {
      onError: (err) => {
        const fields = serverFieldErrors(err);
        setErrors(fields);
        setFormError(errorMessage(err));
        // Back to the first step with a problem.
        const back = STEPS.findIndex((s) => s.keys.some((k) => fields[k]));
        if (back >= 0 && back !== step) go(back);
      },
    });
  };

  const field = (key: Key) => ({
    id: key,
    value: values[key],
    onChange: set(key),
    'aria-invalid': Boolean(errors[key]),
  });

  const s = STEPS[step]!;
  const last = step === STEPS.length - 1;

  return (
    <AuthLayout title="Create your workspace" subtitle={`Step ${step + 1} of ${STEPS.length}`}>
      <div className="mb-6 flex gap-1.5" aria-hidden>
        {STEPS.map((_, i) => (
          <span key={i} className="h-1 flex-1 overflow-hidden rounded-full bg-foreground/10">
            <motion.span
              className="block h-full rounded-full bg-ember"
              initial={false}
              animate={{ width: i <= step ? '100%' : '0%' }}
              transition={{ duration: still ? 0 : 0.45, ease: 'easeOut' }}
            />
          </span>
        ))}
      </div>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <AnimatePresence mode="wait" custom={dir} initial={false}>
          <motion.div
            key={step}
            initial={still ? false : { opacity: 0, x: dir * 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={still ? { opacity: 0 } : { opacity: 0, x: dir * -24 }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            className="flex flex-col gap-4"
          >
            <div>
              <h2 className="text-base font-semibold tracking-tight">{s.title}</h2>
              <p className="text-sm text-muted-foreground">{s.subtitle}</p>
            </div>
            {step === 0 && (
              <Field id="organizationName" label="Workspace name" error={errors.organizationName}>
                <Input {...field('organizationName')} placeholder="Acme Engineering" autoFocus />
              </Field>
            )}
            {step === 1 && (
              <>
                <Field id="name" label="Your name" error={errors.name}>
                  <Input {...field('name')} autoComplete="name" autoFocus />
                </Field>
                <Field id="email" label="Email" error={errors.email}>
                  <Input {...field('email')} type="email" autoComplete="email" />
                </Field>
              </>
            )}
            {step === 2 && (
              <Field
                id="password"
                label="Password"
                error={errors.password}
                hint="At least 10 characters."
              >
                <PasswordInput {...field('password')} autoComplete="new-password" autoFocus />
              </Field>
            )}
          </motion.div>
        </AnimatePresence>
        {formError && !Object.values(errors).some(Boolean) && (
          <p role="alert" className="text-sm text-destructive">
            {formError}
          </p>
        )}
        <div className="mt-3 flex gap-2">
          {step > 0 && (
            <Button
              type="button"
              variant="outline"
              className="h-9 rounded-md"
              onClick={() => go(step - 1)}
            >
              <ArrowLeft className="h-4 w-4" />
              Back
            </Button>
          )}
          <SubmitButton pending={setup.isPending} className="group h-9 flex-1 rounded-md">
            {last ? 'Create workspace' : 'Continue'}
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </SubmitButton>
        </div>
      </form>
    </AuthLayout>
  );
}
