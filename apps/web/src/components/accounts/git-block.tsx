import { useState, type FormEvent } from 'react';
import { motion } from 'motion/react';
import { CheckCircle2, ExternalLink, GitPullRequest, Laptop, Unplug } from 'lucide-react';
import { toast } from 'sonner';
import {
  GIT_PROVIDER_LABELS,
  gitConnectionInputSchema,
  type GitConnectionInput,
  type GitProvider,
} from '@worklyn/shared';
import { Field } from '@/components/forms/field';
import { PasswordInput } from '@/components/forms/password-input';
import { SubmitButton } from '@/components/forms/submit-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { errorMessage } from '@/lib/api';
import { serverFieldErrors, validate } from '@/lib/form';
import { useDisconnectMine, useMyConnections, useSaveGitConnection } from '@/lib/queries';
import { cn } from '@/lib/utils';

/* ---------- Your git account on any host (D80) ---------- */

const PROVIDERS: GitProvider[] = ['local', 'github', 'gitlab', 'gitea'];

const DEFAULT_HOST: Record<Exclude<GitProvider, 'local'>, string> = {
  github: 'https://github.com',
  gitlab: 'https://gitlab.com',
  gitea: '',
};

function tokenPage(provider: Exclude<GitProvider, 'local'>, host: string): string | null {
  const h = host.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/\S+$/.test(h)) return null;
  if (provider === 'github') return `${h}/settings/tokens/new?scopes=repo&description=Worklyn`;
  if (provider === 'gitlab')
    return `${h}/-/user_settings/personal_access_tokens?name=Worklyn&scopes=api,write_repository`;
  return `${h}/user/settings/applications`;
}

const SCOPES: Record<Exclude<GitProvider, 'local'>, string> = {
  github: 'scope “repo”',
  gitlab: 'scopes “api” and “write_repository”',
  gitea: 'repository read and write',
};

export function GitBlock() {
  const mine = useMyConnections();
  const save = useSaveGitConnection();
  const disconnect = useDisconnectMine();
  const git = mine.data?.git;
  const [editing, setEditing] = useState(false);
  const [provider, setProvider] = useState<GitProvider>(git?.provider ?? 'local');
  const [host, setHost] = useState('');
  const [token, setToken] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const tokenProvider = provider === 'local' ? null : provider;
  const hostValue = tokenProvider ? host || DEFAULT_HOST[tokenProvider] : '';

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const input: GitConnectionInput =
      provider === 'local'
        ? { provider: 'local' }
        : provider === 'github'
          ? {
              provider,
              token,
              ...(hostValue && hostValue !== DEFAULT_HOST.github && { url: hostValue }),
            }
          : { provider, token, url: hostValue };
    const result = validate(gitConnectionInputSchema, input);
    if (!result.ok) return setErrors(result.errors);
    setErrors({});
    save.mutate(input, {
      onSuccess: (c) => {
        toast.success(
          c.git.provider === 'local'
            ? "Pushes will use this computer's git"
            : `Connected to ${GIT_PROVIDER_LABELS[c.git.provider ?? 'github']} as ${c.git.login}`,
        );
        setToken('');
        setEditing(false);
      },
      onError: (err) => setErrors({ token: errorMessage(err), ...serverFieldErrors(err) }),
    });
  };

  const page = tokenProvider ? tokenPage(tokenProvider, hostValue) : null;

  return (
    <section className="rounded-xl border p-4">
      <div className="flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-2 font-semibold">
          <GitPullRequest className="h-5 w-5" strokeWidth={1.75} />
          Git
        </span>
        {git?.connected && (
          <span className="inline-flex items-center gap-1.5 text-sm text-success">
            <CheckCircle2 className="h-4 w-4" />
            {git.provider === 'local'
              ? "This computer's git"
              : `${GIT_PROVIDER_LABELS[git.provider ?? 'github']} · ${git.login}`}
          </span>
        )}
      </div>
      <p className="mt-1.5 text-xs text-muted-foreground">
        Optional: used when your computer is off, or isn’t signed in to the project’s host. Pull
        requests you open are then pushed from here, as you.
      </p>

      {git?.connected && !editing ? (
        <>
          {git.host && <p className="mt-2 font-mono text-xs text-muted-foreground">{git.host}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setProvider(git.provider ?? 'local');
                setHost(git.host ?? '');
                setEditing(true);
              }}
            >
              Change
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-muted-foreground hover:text-destructive"
              disabled={disconnect.isPending}
              onClick={() =>
                disconnect.mutate('git', {
                  onSuccess: () => toast.success('Your git account is disconnected'),
                  onError: (err) => toast.error(errorMessage(err)),
                })
              }
            >
              <Unplug className="h-3.5 w-3.5" />
              Disconnect
            </Button>
          </div>
        </>
      ) : !editing ? (
        <Button size="sm" variant="outline" className="mt-3" onClick={() => setEditing(true)}>
          Save a git account
        </Button>
      ) : (
        <form onSubmit={onSubmit} noValidate className="mt-3 flex flex-col gap-4">
          <div role="radiogroup" aria-label="Git account" className="grid grid-cols-2 gap-2">
            {PROVIDERS.map((p) => (
              <button
                key={p}
                type="button"
                role="radio"
                aria-checked={provider === p}
                onClick={() => {
                  setProvider(p);
                  setHost('');
                  setErrors({});
                }}
                className={cn(
                  'relative flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-sm transition-colors',
                  provider === p ? 'border-primary/50' : 'hover:bg-accent/50',
                )}
              >
                {provider === p && (
                  <motion.span
                    layoutId="git-provider"
                    className="absolute inset-0 rounded-xl bg-primary/10"
                    transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                  />
                )}
                {p === 'local' && <Laptop className="relative h-4 w-4 text-muted-foreground" />}
                <span className="relative font-medium">{GIT_PROVIDER_LABELS[p]}</span>
              </button>
            ))}
          </div>

          {provider === 'local' ? (
            <div className="flex flex-col gap-2 text-xs text-muted-foreground">
              <p>
                No token: when you open a pull or merge request, <strong>your own worker</strong>{' '}
                pushes with the git login already on your computer (credential manager or SSH key),
                and opens it with <span className="font-mono">gh</span> or{' '}
                <span className="font-mono">glab</span> if installed, otherwise gives you a link.
              </p>
              <p>
                Keep your worker running (<span className="font-mono">worklyn worker</span>) and
                make sure <span className="font-mono">git push</span> to the project works on your
                computer.
              </p>
            </div>
          ) : (
            <>
              <Field
                id="gitHost"
                label={provider === 'gitea' ? 'Server address' : 'Server address (optional)'}
                error={errors.url}
                hint={
                  provider === 'github'
                    ? 'Leave as is for github.com; change it for GitHub Enterprise.'
                    : provider === 'gitlab'
                      ? 'Leave as is for gitlab.com; change it for your own GitLab.'
                      : 'The web address of your Gitea or Forgejo, like https://git.example.com'
                }
              >
                <Input
                  id="gitHost"
                  value={hostValue}
                  onChange={(e) => setHost(e.target.value)}
                  placeholder="https://git.example.com"
                  className="font-mono text-[13px]"
                  spellCheck={false}
                />
              </Field>
              <ol className="flex flex-col gap-1 text-xs text-muted-foreground">
                <li>
                  1.{' '}
                  {page ? (
                    <a
                      href={page}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-2"
                    >
                      Open the token page <ExternalLink className="h-3 w-3" />
                    </a>
                  ) : (
                    'Open your account’s token page'
                  )}{' '}
                  and create a token with {SCOPES[tokenProvider!]}.
                </li>
                <li>2. Paste it here. It is checked with the server and stored encrypted.</li>
              </ol>
              <Field id="gitToken" label="Personal access token" error={errors.token}>
                <PasswordInput
                  id="gitToken"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  autoComplete="off"
                  className="font-mono text-[13px]"
                />
              </Field>
            </>
          )}
          <div className="flex gap-2">
            <SubmitButton pending={save.isPending} className="w-fit">
              {provider === 'local' ? "Use this computer's git" : 'Connect'}
            </SubmitButton>
            {editing && (
              <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            )}
          </div>
        </form>
      )}
    </section>
  );
}
