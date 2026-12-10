import { useState, type FormEvent } from 'react';
import { motion } from 'motion/react';
import { Check, Copy, KeyRound, Server, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { workerInputSchema, type EnrolledWorker } from '@worklyn/shared';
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
import { errorMessage } from '@/lib/api';
import { serverFieldErrors, validate } from '@/lib/form';
import { useCreateWorker, useServerInfo, useShareableOrigin, useMe, useTeam } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { Pick } from '@/components/ui/select';
import { copyText } from '@/lib/clipboard';

type Shell = 'bash' | 'powershell';

/**
 * Install from this server and connect, in one line (D65). The package is downloaded first and
 * installed from the file: newer npm refuses to install from a web address (EALLOWREMOTE).
 */
function installCommandFor(shell: Shell, server: string, token: string) {
  const pkg = `${server}/download/worklyn.tgz`;
  return shell === 'bash'
    ? `curl -fsSL ${pkg} -o /tmp/worklyn.tgz && npm install -g /tmp/worklyn.tgz && WORKLYN_WORKER_TOKEN=${token} worklyn worker --server ${server}`
    : `Invoke-WebRequest ${pkg} -OutFile "$env:TEMP\\worklyn.tgz"; npm install -g "$env:TEMP\\worklyn.tgz"; if ($?) { $env:WORKLYN_WORKER_TOKEN="${token}"; worklyn worker --server ${server} }`;
}

/** Run the worker in the background from sign-in (D143); the credential goes to a private file. */
function serviceCommandFor(shell: Shell, server: string, token: string) {
  return shell === 'bash'
    ? `WORKLYN_WORKER_TOKEN=${token} worklyn service install worker --server ${server}`
    : `$env:WORKLYN_WORKER_TOKEN="${token}"; worklyn service install worker --server ${server}`;
}

function commandFor(shell: Shell, server: string, token: string) {
  // The credential goes in an environment variable so it stays out of process listings.
  return shell === 'bash'
    ? `WORKLYN_WORKER_TOKEN=${token} npx worklyn worker --server ${server}`
    : `$env:WORKLYN_WORKER_TOKEN="${token}"; npx worklyn worker --server ${server}`;
}

function CopyBlock({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      if (!(await copyText(text))) throw new Error('not copied');
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Could not copy. Select the text and copy it manually.');
    }
  };
  return (
    <div className="group relative rounded-xl border bg-background/60">
      <pre className="overflow-x-auto p-3 pr-12 font-mono text-[12px] leading-relaxed break-all whitespace-pre-wrap">
        {text}
      </pre>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="absolute right-1.5 top-1.5 h-8 w-8"
        onClick={() => void copy()}
        aria-label="Copy command"
      >
        {copied ? <Check className="h-4 w-4 text-success" /> : <Copy className="h-4 w-4" />}
      </Button>
    </div>
  );
}

function Enrolled({ enrolled, onClose }: { enrolled: EnrolledWorker; onClose: () => void }) {
  const [shell, setShell] = useState<Shell>(
    navigator.platform.startsWith('Win') ? 'powershell' : 'bash',
  );
  const { origin, local, reachable } = useShareableOrigin();
  const info = useServerInfo().data;
  const command = info?.workerPackage
    ? installCommandFor(shell, origin, enrolled.token)
    : commandFor(shell, origin, enrolled.token);

  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle>Connect “{enrolled.worker.name}”</SheetTitle>
        <SheetDescription>
          Run this on the machine. It needs Node 22.16+, git and a coding AI: Claude Code, Codex or
          Gemini CLI.
        </SheetDescription>
      </SheetHeader>
      <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-4">
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex gap-3 rounded-xl border border-warning/40 p-3 text-sm"
        >
          <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <p>
            This credential is shown <strong>only once</strong>. Anyone with it can run tasks as
            this worker; revoke it from the Workers page if it leaks.
          </p>
        </motion.div>

        <div
          className="flex w-fit gap-1 rounded-lg border bg-background/40 p-1"
          role="radiogroup"
          aria-label="Shell"
        >
          {(['powershell', 'bash'] as const).map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={shell === s}
              onClick={() => setShell(s)}
              className={cn(
                'rounded-md px-3 py-1 text-xs font-medium transition-colors',
                shell === s
                  ? 'bg-card text-foreground ring-1 ring-border'
                  : 'text-muted-foreground',
              )}
            >
              {s === 'powershell' ? 'Windows (PowerShell)' : 'macOS / Linux'}
            </button>
          ))}
        </div>

        <CopyBlock text={command} />
        <p className="-mt-2 text-xs text-muted-foreground">
          {info?.workerPackage
            ? 'Installs Worklyn from this server, then connects. Later starts only need the part after the first ";". Updates install themselves: the worker follows this server’s version, so no reinstall.'
            : 'This Worklyn has no worker package to hand out yet, so the other machine can’t install from it (Worklyn isn’t on npm yet). On the PC that runs Worklyn: stop it, run pnpm build (it makes the package), start it again, then open Add machine again for the one-line install.'}
        </p>
        {info?.workerPackage && (
          <div className="flex flex-col gap-1.5">
            <p className="text-xs text-muted-foreground">
              Optional, after it connects once: keep it running without a terminal, starting at
              sign-in (D143). Stop the worker in the terminal first.
            </p>
            <CopyBlock text={serviceCommandFor(shell, origin, enrolled.token)} />
          </div>
        )}

        {(!reachable || local) && (
          <div className="flex gap-3 rounded-xl border p-3 text-sm text-muted-foreground">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
            <p>
              {!reachable ? (
                <>
                  Other machines can&apos;t reach this Worklyn yet: it only listens on this PC.
                  Restart it with <span className="font-mono">WORKLYN_HOST=0.0.0.0</span> and allow
                  it through the firewall.
                </>
              ) : (
                <>
                  Replace <span className="font-mono">{new URL(origin).host}</span> with this
                  PC&apos;s network address.
                </>
              )}{' '}
              Over the internet, use HTTPS or a VPN.
            </p>
          </div>
        )}
      </div>
      <SheetFooter className="flex-row justify-end border-t">
        <Button onClick={onClose}>Done</Button>
      </SheetFooter>
    </>
  );
}

function NewWorkerForm({ onCreated }: { onCreated: (e: EnrolledWorker) => void }) {
  const create = useCreateWorker();
  const team = useTeam();
  const me = useMe();
  const [name, setName] = useState('');
  const [owner, setOwner] = useState<string>('me');
  const [concurrency, setConcurrency] = useState('2');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const input = {
      name,
      maxConcurrency: Number(concurrency),
      ownerUserId: owner === 'me' ? (me.data?.user.id ?? null) : owner === 'shared' ? null : owner,
    };
    const result = validate(workerInputSchema, input);
    if (!result.ok) return setErrors(result.errors);
    create.mutate(input, {
      onSuccess: onCreated,
      onError: (err) => {
        setErrors(serverFieldErrors(err));
        toast.error(errorMessage(err));
      },
    });
  };

  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle>Add a worker</SheetTitle>
        <SheetDescription>
          Another machine that runs agents. It connects out to this server; no ports to open on it.
        </SheetDescription>
      </SheetHeader>
      <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
        <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-4">
          <Field id="name" label="Name" error={errors.name}>
            <Input
              id="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Build server"
              autoFocus
            />
          </Field>
          <Field
            id="workerOwner"
            label="Whose machine is it?"
            hint="Their goals and chats run here first, with the AI account signed in on this machine."
          >
            <Pick
              id="workerOwner"
              value={owner}
              onChange={setOwner}
              className="w-full"
              options={[
                { value: 'me', label: 'Mine' },
                ...(team.data?.members ?? [])
                  .filter((m) => m.id !== me.data?.user.id)
                  .map((m) => ({ value: m.id, label: m.name })),
                { value: 'shared', label: 'Shared by the team' },
              ]}
            />
          </Field>
          <Field
            id="maxConcurrency"
            label="Tasks at once"
            error={errors.maxConcurrency}
            hint="How many agents this machine runs in parallel."
          >
            <Input
              id="maxConcurrency"
              type="number"
              min={1}
              max={8}
              value={concurrency}
              onChange={(e) => setConcurrency(e.target.value)}
            />
          </Field>
        </div>
        <SheetFooter className="flex-row justify-end border-t">
          <SubmitButton pending={create.isPending}>
            <Server className="h-4 w-4" />
            Create worker
          </SubmitButton>
        </SheetFooter>
      </form>
    </>
  );
}

export function AddWorkerSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col gap-0 sm:max-w-lg">
        <AddWorkerFlow onClose={() => onOpenChange(false)} />
      </SheetContent>
    </Sheet>
  );
}

function AddWorkerFlow({ onClose }: { onClose: () => void }) {
  const [enrolled, setEnrolled] = useState<EnrolledWorker | null>(null);
  return enrolled ? (
    <Enrolled enrolled={enrolled} onClose={onClose} />
  ) : (
    <NewWorkerForm onCreated={setEnrolled} />
  );
}
