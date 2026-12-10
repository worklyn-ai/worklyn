import { useState, type FormEvent } from 'react';
import { Sparkles } from 'lucide-react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { goalInputSchema } from '@worklyn/shared';
import { AgentAvatar } from '@/components/agent-avatar';
import { Field } from '@/components/forms/field';
import { SubmitButton } from '@/components/forms/submit-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage } from '@/lib/api';
import { serverFieldErrors, validate } from '@/lib/form';
import { useCreateGoal, useWorkProjects } from '@/lib/queries';
import { Pick } from '@/components/ui/select';

export function NewGoalSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col gap-0 sm:max-w-lg">
        <NewGoalForm onClose={() => onOpenChange(false)} />
      </SheetContent>
    </Sheet>
  );
}

function NewGoalForm({ onClose }: { onClose: () => void }) {
  const projects = useWorkProjects();
  const create = useCreateGoal();
  const navigate = useNavigate();
  const [values, setValues] = useState({ projectId: '', title: '', prompt: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const projectId = values.projectId || projects.data?.[0]?.id || '';

  const set = (key: keyof typeof values, value: string) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: '' }));
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const input = { ...values, projectId };
    const result = validate(goalInputSchema, input);
    if (!result.ok) return setErrors(result.errors);
    create.mutate(input, {
      onSuccess: (goal) => {
        toast.success('The Manager is planning', { description: 'You will review the plan next.' });
        onClose();
        void navigate(`/goals/${goal.id}`);
      },
      onError: (err) => {
        const fields = serverFieldErrors(err);
        setErrors(fields);
        if (Object.keys(fields).length === 0) toast.error(errorMessage(err));
      },
    });
  };

  return (
    <>
      <SheetHeader className="flex-row items-center gap-3 border-b">
        <AgentAvatar role="manager" size={40} state="thinking" />
        <div>
          <SheetTitle>New goal</SheetTitle>
          <SheetDescription>
            The Manager reads the repo and proposes a plan for you to approve.
          </SheetDescription>
        </div>
      </SheetHeader>
      <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
        <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-4">
          <Field id="projectId" label="Project" error={errors.projectId}>
            <Pick
              id="projectId"
              value={projectId}
              onChange={(v) => set('projectId', v)}
              options={(projects.data ?? []).map((p) => ({ value: p.id, label: p.name }))}
              placeholder="Choose a project"
              className="w-full"
            />
          </Field>
          <Field id="title" label="Goal" error={errors.title}>
            <Input
              id="title"
              value={values.title}
              onChange={(e) => set('title', e.target.value)}
              placeholder="Customer search with filters"
              autoFocus
            />
          </Field>
          <Field
            id="prompt"
            label="Describe what you want"
            error={errors.prompt}
            hint="Outcome, constraints, and how you will judge it done. The Manager turns this into tasks."
          >
            <Textarea
              id="prompt"
              value={values.prompt}
              onChange={(e) => set('prompt', e.target.value)}
              rows={10}
            />
          </Field>
        </div>
        <SheetFooter className="flex-row justify-end border-t">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <SubmitButton pending={create.isPending}>
            <Sparkles className="h-4 w-4" />
            Plan it
          </SubmitButton>
        </SheetFooter>
      </form>
    </>
  );
}
