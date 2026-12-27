import { projectOption } from '@/components/projects/project-mark';
import { useState, type FormEvent } from 'react';
import { Target } from 'lucide-react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { goalInputSchema } from '@worklyn/shared';
import { AgentAvatar } from '@/components/agent-avatar';
import { Field } from '@/components/forms/field';
import { StartFrom } from '@/components/forms/start-from';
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
import { useChatCommands, useCreateGoal, useCreateTask, useWorkProjects } from '@/lib/queries';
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
      <SheetContent panel="goalPanel" className="flex w-full flex-col gap-0 sm:max-w-lg">
        <NewGoalForm onClose={() => onOpenChange(false)} />
      </SheetContent>
    </Sheet>
  );
}

function NewGoalForm({ onClose }: { onClose: () => void }) {
  const projects = useWorkProjects();
  const create = useCreateGoal();
  const createTask = useCreateTask();
  // Plan with a workflow (D177): a skill session instead of the Manager's plan.
  const [workflow, setWorkflow] = useState('');
  const navigate = useNavigate();
  const [values, setValues] = useState({ projectId: '', title: '', prompt: '' });
  // Chosen for one project; another project starts from its own default again.
  const [from, setFrom] = useState({ projectId: '', branch: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const projectId = values.projectId || projects.data?.[0]?.id || '';
  const baseBranch = from.projectId === projectId ? from.branch : '';
  const commands = useChatCommands(projectId || null);
  const workflows = (commands.data ?? []).filter((c) => c.available);

  const set = (key: keyof typeof values, value: string) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: '' }));
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const input = { ...values, projectId, ...(baseBranch && { baseBranch }) };
    if (workflow) {
      if (!values.title.trim()) return setErrors({ title: 'Required' });
      createTask.mutate(
        {
          projectId,
          ...(baseBranch && { baseBranch }),
          role: 'architect',
          title: values.title.trim().slice(0, 120),
          description: `/${workflow} ${values.title.trim()}${values.prompt.trim() ? `\n\n${values.prompt.trim()}` : ''}`,
        },
        {
          onSuccess: (task) => {
            toast.success(`Started /${workflow}`, {
              description: 'It asks you its questions in the task’s chat.',
            });
            onClose();
            void navigate(`/tasks/${task.id}`);
          },
          onError: (err) => toast.error(errorMessage(err)),
        },
      );
      return;
    }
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
          <SheetDescription>You approve a plan before work starts.</SheetDescription>
        </div>
      </SheetHeader>
      <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
        <div className="panel-body flex flex-1 flex-col gap-5 overflow-y-auto p-4">
          <Field id="projectId" label="Project" error={errors.projectId}>
            <Pick
              id="projectId"
              value={projectId}
              onChange={(v) => set('projectId', v)}
              options={(projects.data ?? []).map((p) => projectOption(p))}
              placeholder="Choose a project"
              className="w-full"
            />
          </Field>
          <Field
            id="workflow"
            label="Plan with"
            hint={
              workflow
                ? 'It runs on its own branch and asks you its questions.'
                : 'It splits the goal into tasks for you to approve.'
            }
          >
            <Pick
              id="workflow"
              value={workflow}
              onChange={setWorkflow}
              options={[
                { value: '', label: 'The Manager' },
                ...workflows.map((c) => ({
                  value: c.command,
                  label: c.source === 'builtin' ? 'Guided kickoff (built in)' : `/${c.command}`,
                })),
              ]}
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
            info="The outcome, the limits, and how you will judge it done."
          >
            <Textarea
              id="prompt"
              value={values.prompt}
              onChange={(e) => set('prompt', e.target.value)}
              rows={10}
            />
          </Field>
          <StartFrom
            projectId={projectId}
            value={baseBranch}
            error={errors.baseBranch}
            onChange={(branch) => {
              setFrom({ projectId, branch });
              setErrors((e) => ({ ...e, baseBranch: '' }));
            }}
          />
        </div>
        <SheetFooter className="flex-row justify-end border-t">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <SubmitButton pending={create.isPending || createTask.isPending}>
            <Target className="h-4 w-4" />
            {workflow ? 'Start' : 'Plan it'}
          </SubmitButton>
        </SheetFooter>
      </form>
    </>
  );
}
