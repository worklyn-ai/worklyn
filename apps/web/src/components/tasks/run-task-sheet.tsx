import { projectOption } from '@/components/projects/project-mark';
import { useState, type FormEvent } from 'react';
import { motion } from 'motion/react';
import { Link2, Play } from 'lucide-react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { AGENT_ROLE_LABELS, taskInputSchema, type AgentRole } from '@worklyn/shared';
import { AgentAvatar } from '@/components/agent-avatar';
import { Field } from '@/components/forms/field';
import { StartFrom } from '@/components/forms/start-from';
import { SubmitButton } from '@/components/forms/submit-button';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { useCreateTask, useWorkProjects } from '@/lib/queries';
import { useAgentDirectory, useAgentLabel } from '@/lib/agent-directory';
import { cn } from '@/lib/utils';
import { copyText } from '@/lib/clipboard';
import { promptLink, type TaskDraft } from '@/lib/prompt-link';
import { Pick } from '@/components/ui/select';

const ROLES: Exclude<AgentRole, 'manager'>[] = ['backend', 'frontend', 'architect', 'qa'];

interface RunTaskSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Preselect a project (e.g. when opened from a project card). */
  projectId?: string;
  /** Filled in from a prompt link (D149); never started without a click. */
  draft?: Partial<TaskDraft> | null;
}

export function RunTaskSheet({ open, onOpenChange, projectId, draft }: RunTaskSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent panel="taskPanel" className="flex w-full flex-col gap-0 sm:max-w-lg">
        <RunTaskForm
          projectId={draft?.projectId ?? projectId}
          draft={draft ?? null}
          onClose={() => onOpenChange(false)}
        />
      </SheetContent>
    </Sheet>
  );
}

function RunTaskForm({
  projectId,
  draft,
  onClose,
}: {
  projectId?: string | undefined;
  draft: Partial<TaskDraft> | null;
  onClose: () => void;
}) {
  const projects = useWorkProjects();
  const create = useCreateTask();
  const navigate = useNavigate();
  const [values, setValues] = useState({
    projectId: projectId ?? '',
    role: (draft?.role ?? 'backend') as (typeof ROLES)[number],
    /** A custom agent (D73); '' = the role's built-in agent. */
    agentId: draft?.agentId ?? '',
    title: draft?.title ?? '',
    description: draft?.description ?? '',
  });
  const copyLink = async () => {
    const link = promptLink(window.location.origin, { ...values, projectId: selectedProject });
    if (await copyText(link)) toast.success('Link copied: it opens this form filled in');
    else toast.error('Could not copy the link');
  };
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [planFirst, setPlanFirst] = useState(false);
  // A project from a link counts only if this person can see it (D149).
  const known = projects.data?.some((p) => p.id === values.projectId);
  const selectedProject = (known && values.projectId) || projects.data?.[0]?.id || '';
  // Chosen for one project; another project starts from its own default again.
  const [from, setFrom] = useState({ projectId: '', branch: '' });
  const baseBranch = from.projectId === selectedProject ? from.branch : '';
  const directory = useAgentDirectory();
  const label = useAgentLabel();
  const choices = [
    ...ROLES.map((role) => ({ key: role, role, agentId: '', name: AGENT_ROLE_LABELS[role] })),
    ...directory.custom.map((a) => ({
      key: a.id,
      role: a.role as (typeof ROLES)[number],
      agentId: a.id,
      name: a.name,
    })),
  ];

  const set = <K extends keyof typeof values>(key: K, value: (typeof values)[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: '' }));
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const { agentId, ...rest } = values;
    const input = {
      ...rest,
      projectId: selectedProject,
      ...(agentId && { agentId }),
      ...(planFirst && { planFirst: true }),
      ...(baseBranch && { baseBranch }),
    };
    const result = validate(taskInputSchema, input);
    if (!result.ok) return setErrors(result.errors);
    create.mutate(input, {
      onSuccess: (task) => {
        toast.success('Task started', {
          description: `${label(task.role, task.agentId)} is on it.`,
        });
        onClose();
        void navigate(`/tasks/${task.id}`);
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
      <SheetHeader className="border-b">
        <SheetTitle>Run a task</SheetTitle>
        <SheetDescription>You review the result before anything merges.</SheetDescription>
        {draft && (
          <p className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs">
            Filled in from a link. Read it before you start: nothing runs until you click Start.
          </p>
        )}
      </SheetHeader>

      <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
        <div className="panel-body flex flex-1 flex-col gap-5 overflow-y-auto p-4">
          {!projectId && (
            <Field id="projectId" label="Project" error={errors.projectId}>
              <Pick
                id="projectId"
                value={selectedProject}
                onChange={(v) => set('projectId', v)}
                options={(projects.data ?? []).map((p) => projectOption(p))}
                placeholder={projects.data?.length === 0 ? 'No projects yet' : 'Choose a project'}
                className="w-full"
              />
            </Field>
          )}

          <div className="flex flex-col gap-2">
            <span className="text-[13px] font-medium">Agent</span>
            <div role="radiogroup" aria-label="Agent role" className="grid grid-cols-2 gap-2">
              {choices.map((c) => {
                const active = values.role === c.role && values.agentId === c.agentId;
                return (
                  <button
                    key={c.key}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setValues((v) => ({ ...v, role: c.role, agentId: c.agentId }))}
                    className={cn(
                      'relative flex items-center gap-3 rounded-xl border p-3 text-left transition-colors',
                      active ? 'border-primary/50' : 'hover:bg-accent/50',
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="role-pick"
                        className="absolute inset-0 rounded-xl bg-primary/10"
                        transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                      />
                    )}
                    <AgentAvatar
                      role={c.role}
                      agentId={c.agentId || null}
                      size={36}
                      state={active ? 'thinking' : 'idle'}
                    />
                    <span className="relative min-w-0 truncate text-sm font-medium">{c.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <Field id="title" label="Title" error={errors.title}>
            <Input
              id="title"
              value={values.title}
              aria-invalid={Boolean(errors.title)}
              onChange={(e) => set('title', e.target.value)}
              placeholder="Add pagination to the customer list"
              autoFocus
            />
          </Field>
          <Field
            id="description"
            label="What should the agent do?"
            error={errors.description}
            info="Be specific: what you expect, the files involved, and how to check it."
          >
            <Textarea
              id="description"
              value={values.description}
              aria-invalid={Boolean(errors.description)}
              onChange={(e) => set('description', e.target.value)}
              rows={8}
            />
          </Field>
          <StartFrom
            projectId={selectedProject}
            value={baseBranch}
            error={errors.baseBranch}
            onChange={(branch) => {
              setFrom({ projectId: selectedProject, branch });
              setErrors((e) => ({ ...e, baseBranch: '' }));
            }}
          />
          {/* Plan first (D155). */}
          <label className="flex cursor-pointer items-start gap-2 text-sm">
            <Checkbox
              checked={planFirst}
              onCheckedChange={(c) => setPlanFirst(c === true)}
              className="mt-0.5"
            />
            <span>
              Plan first
              <span className="block text-xs text-muted-foreground">
                It changes nothing until you approve its plan.
              </span>
            </span>
          </label>
        </div>

        <SheetFooter className="flex-row justify-end border-t">
          <Button
            type="button"
            variant="ghost"
            className="mr-auto"
            title="Copy a link that opens this form filled in"
            onClick={() => void copyLink()}
          >
            <Link2 className="h-4 w-4" />
            Copy link
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <SubmitButton pending={create.isPending}>
            <Play className="h-4 w-4" />
            Start task
          </SubmitButton>
        </SheetFooter>
      </form>
    </>
  );
}
