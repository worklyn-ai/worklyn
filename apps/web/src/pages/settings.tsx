import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AiToolsCard } from '@/components/settings/ai-tools';
import { StorageHealthCard } from '@/components/settings/storage-health';
import { ThisBrowserCard } from '@/components/settings/this-browser';
import { ChatChangesCard } from '@/components/settings/chat-changes';
import { motion } from 'motion/react';
import {
  Check,
  CheckCircle2,
  ChevronRight,
  KeyRound,
  LogIn,
  Loader2,
  PlugZap,
  RefreshCw,
  TriangleAlert,
  Unplug,
} from 'lucide-react';
import { toast } from 'sonner';
import { useSearchParams } from 'react-router';
import { FLOW_DEFAULT_URL, flowSettingsInputSchema } from '@worklyn/shared';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { TeamSheet } from '@/components/team/team-sheet';
import { UserAvatar } from '@/components/user-avatar';
import { IntegrationsSection } from '@/components/settings/connectors';
import { CloneCard } from '@/components/clone/clone-card';
import { AiSettings } from '@/components/settings/ai-settings';
import { TelegramCard } from '@/components/settings/telegram';
import { Field } from '@/components/forms/field';
import { PasswordInput } from '@/components/forms/password-input';
import { SubmitButton } from '@/components/forms/submit-button';
import { timeAgo } from '@/components/tasks/task-status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Shimmer } from '@/components/ui/loading';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { errorMessage } from '@/lib/api';
import { serverFieldErrors, validate } from '@/lib/form';
import {
  useDisconnectFlow,
  useFlowSettings,
  useSaveFlowSettings,
  useStartFlowOAuth,
  useIsOwner,
  useTeam,
  useSyncFlowNow,
  useSetFlowChanges,
} from '@/lib/queries';

/** Sign in on Flow's own page (OAuth); Flow sends the browser back to Settings. */
function ConnectWithFlow({ initialUrl }: { initialUrl: string }) {
  const start = useStartFlowOAuth();
  const [url, setUrl] = useState(initialUrl || FLOW_DEFAULT_URL);
  const [advanced, setAdvanced] = useState(Boolean(initialUrl) && initialUrl !== FLOW_DEFAULT_URL);

  const go = () =>
    start.mutate(url.trim() || FLOW_DEFAULT_URL, {
      onSuccess: ({ authorizationUrl }) => window.location.assign(authorizationUrl),
      onError: (err) => toast.error(errorMessage(err)),
    });

  return (
    <div className="flex flex-col gap-3">
      <Button
        type="button"
        className="h-11 w-full rounded-xl text-[15px]"
        disabled={start.isPending}
        onClick={go}
      >
        {start.isPending ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <LogIn className="h-4 w-4" />
        )}
        {start.isPending ? 'Opening Flow…' : 'Connect with Flow'}
      </Button>
      <p className="text-xs text-muted-foreground">
        You sign in on Flow&apos;s page and come straight back. No token to copy; Worklyn keeps the
        sign-in encrypted and renews it on its own.
      </p>
      {advanced ? (
        <Field id="flowOAuthUrl" label="Flow MCP server URL">
          <Input
            id="flowOAuthUrl"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            className="font-mono text-[13px]"
            spellCheck={false}
          />
        </Field>
      ) : (
        <button
          type="button"
          onClick={() => setAdvanced(true)}
          className="w-fit text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          Using another Flow server?
        </button>
      )}
    </div>
  );
}

function FlowForm({ initialUrl, onDone }: { initialUrl: string; onDone?: () => void }) {
  const save = useSaveFlowSettings();
  const [url, setUrl] = useState(initialUrl);
  const [token, setToken] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const result = validate(flowSettingsInputSchema, { url, token });
    if (!result.ok) return setErrors(result.errors);
    setErrors({});
    save.mutate(
      { url, token },
      {
        onSuccess: (s) => {
          toast.success('Connected to Flow', { description: s.account ?? undefined });
          setToken('');
          onDone?.();
        },
        onError: (err) => {
          setErrors(serverFieldErrors(err));
          setFormError(errorMessage(err));
        },
      },
    );
  };

  return (
    <form onSubmit={onSubmit} noValidate className="mt-5 flex flex-col gap-4">
      <Field id="flowUrl" label="Flow MCP server URL" error={errors.url}>
        <Input
          id="flowUrl"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://…/mcp"
          className="font-mono text-[13px]"
          spellCheck={false}
        />
      </Field>
      <Field
        id="flowToken"
        label="Access token"
        error={errors.token}
        hint="Stored encrypted on this server. Tasks are created in Flow as this account."
      >
        <PasswordInput
          id="flowToken"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          autoComplete="off"
          className="font-mono text-[13px]"
        />
      </Field>
      {formError && (
        <p role="alert" className="text-sm text-destructive">
          {formError}
        </p>
      )}
      <SubmitButton pending={save.isPending} className="w-fit">
        <PlugZap className="h-4 w-4" />
        Test & connect
      </SubmitButton>
    </form>
  );
}

const FLOW_FEATURES = [
  'Goal tasks are created in your Flow project when you approve a plan',
  'Statuses stay in sync as agents work, wait for review and merge',
  'A comment is posted when a result is ready for review',
];

function FlowStatus({ configured, error }: { configured: boolean; error: boolean }) {
  if (!configured) {
    return <span className="text-xs text-muted-foreground">Not connected</span>;
  }
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 text-xs',
        error ? 'text-destructive' : 'text-success',
      )}
    >
      <span className={cn('h-1.5 w-1.5 rounded-full', error ? 'bg-destructive' : 'bg-success')} />
      {error ? 'Sync issue' : 'Connected'}
    </span>
  );
}

function FlowCard() {
  const settings = useFlowSettings();
  const [params, setParams] = useSearchParams();
  // A personal sign-in (mine=1) returns to "Your accounts" instead.
  const [open, setOpen] = useState(
    () => (params.has('flow') || params.has('flow_error')) && !params.has('mine'),
  );
  const reported = useRef(false);

  useEffect(() => {
    if (reported.current) return;
    if (params.has('mine')) return;
    const ok = params.get('flow') === 'connected';
    const error = params.get('flow_error');
    if (!ok && !error) return;
    reported.current = true;
    if (ok) toast.success('Connected to Flow');
    else toast.error('Could not connect to Flow', { description: error ?? undefined });
    setParams({}, { replace: true });
  }, [params, setParams]);
  const s = settings.data;

  return (
    <>
      <SpotlightCard
        role="button"
        tabIndex={0}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className="group flex cursor-pointer flex-col gap-4 p-5 transition-colors outline-none hover:border-foreground/20 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="flex items-center justify-between gap-3">
          <img
            src="/integrations/flow.svg"
            alt="Flow"
            width={88}
            height={26}
            className="h-6 w-auto"
          />
          <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
        </div>
        <p className="text-sm text-muted-foreground">
          Team connection: links projects to Flow, and is the fallback for anyone who hasn’t
          connected their own Flow.
        </p>
        <div className="mt-auto flex items-center justify-between border-t pt-3">
          {settings.isPending ? (
            <Shimmer className="h-3 w-20" />
          ) : (
            <FlowStatus configured={!!s?.configured} error={!!s?.lastError} />
          )}
          <span className="text-xs font-medium text-foreground/80">
            {s?.configured ? 'Manage' : 'Connect'}
          </span>
        </div>
      </SpotlightCard>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="w-full gap-0 sm:max-w-md">
          <SheetHeader className="border-b">
            <SheetTitle>
              <img
                src="/integrations/flow.svg"
                alt="Flow"
                width={104}
                height={30}
                className="h-7 w-auto"
              />
            </SheetTitle>
            <SheetDescription>
              Keep your team’s Flow project in step with what the agents are doing.
            </SheetDescription>
          </SheetHeader>
          <div className="flex flex-1 flex-col gap-6 overflow-y-auto p-4">
            <ul className="flex flex-col gap-2.5">
              {FLOW_FEATURES.map((f) => (
                <li key={f} className="flex gap-2.5 text-sm text-muted-foreground">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-foreground/70" />
                  {f}
                </li>
              ))}
            </ul>
            <div className="border-t pt-5">
              <h3 className="text-sm font-semibold">Connection</h3>
              <p className="mt-1 text-xs text-muted-foreground">
                The team’s shared account, set up once by an owner. Link each Worklyn project to its
                Flow project ID on the Projects page. It is only a fallback: each person should also
                connect their own Flow under <strong>Your accounts</strong> (their name, bottom
                left), so their tasks and their agents’ Flow lookups use their own account.
              </p>
              {open && <FlowConnection />}
            </div>
            <div className="border-t pt-5">
              <h3 className="text-sm font-semibold">What agents can do</h3>
              <p className="mt-1 text-xs text-muted-foreground">
                Agents use Flow like any connected service. Tell an agent what to do in Flow in its
                instructions or in a task, for example “comment on the Flow task when you finish”.
              </p>
              <FlowChanges />
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

/** Agents may make changes in Flow (D112): one switch for the workspace, like a connector's. */
function FlowChanges() {
  const isOwner = useIsOwner();
  const settings = useFlowSettings();
  const setChanges = useSetFlowChanges();
  const on = settings.data?.allowChanges ?? false;
  return (
    <label
      className={cn(
        'mt-4 flex items-start gap-3 rounded-xl border p-3 transition-colors',
        isOwner && 'cursor-pointer hover:bg-accent/30',
      )}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-sm font-medium">Allow changes</span>
        <span className="text-xs text-muted-foreground">
          Tasks can use every Flow tool (comment, post, assign, create, update and delete), as the
          person who asked. Chats follow “Changes from chat” in Settings. Agents delete only when
          told to, and every change is recorded. Off: agents only read Flow.
        </span>
        {!isOwner && (
          <span className="text-xs text-muted-foreground">
            Only workspace owners can change this.
          </span>
        )}
      </span>
      <Switch
        className="mt-0.5"
        checked={on}
        disabled={!isOwner || settings.isPending || setChanges.isPending}
        aria-label="Allow agents to make changes in Flow"
        onCheckedChange={(checked) =>
          setChanges.mutate(checked, {
            onSuccess: () =>
              toast.success(checked ? 'Agents can make changes in Flow' : 'Agents only read Flow'),
            onError: (err) => toast.error(errorMessage(err)),
          })
        }
      />
    </label>
  );
}

function FlowConnection() {
  const isOwner = useIsOwner();
  const settings = useFlowSettings();
  const disconnect = useDisconnectFlow();
  const sync = useSyncFlowNow();
  const [editing, setEditing] = useState(false);
  const [useToken, setUseToken] = useState(false);
  const s = settings.data;

  return (
    <div>
      <div>
        <div className="min-w-0">
          {settings.isPending ? (
            <Shimmer className="mt-4 h-10 w-64 rounded-lg" />
          ) : !isOwner ? (
            <p className="mt-4 text-sm text-muted-foreground">
              {s?.configured
                ? `Connected${s.account ? ` as ${s.account}` : ''}.`
                : 'Not connected yet.'}{' '}
              Only workspace owners can change the Flow connection.
            </p>
          ) : s?.configured && !editing ? (
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              className="mt-5 space-y-3"
            >
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                <span className="inline-flex items-center gap-1.5 text-success">
                  <CheckCircle2 className="h-4 w-4" />
                  Connected{s.account ? ` as ${s.account}` : ''}
                </span>
                <span className="text-xs text-muted-foreground">
                  {s.authMethod === 'oauth' ? 'Signed in with Flow' : 'Access token'}
                </span>
                <span className="truncate font-mono text-xs text-muted-foreground">{s.url}</span>
              </div>
              <div className="text-xs text-muted-foreground">
                {s.lastSyncAt ? `Last synced ${timeAgo(s.lastSyncAt)}` : 'Not synced yet'}
              </div>
              {s.lastError && (
                <div className="flex gap-2 rounded-lg border border-destructive/40 p-3 text-sm text-destructive">
                  <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{s.lastError} Agents keep working; Worklyn retries automatically.</span>
                </div>
              )}
              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={sync.isPending}
                  onClick={() =>
                    sync.mutate(undefined, {
                      onSuccess: () => toast.success('Synced with Flow'),
                      onError: (err) => toast.error(errorMessage(err)),
                    })
                  }
                >
                  {sync.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  Sync now
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setUseToken(s.authMethod === 'token');
                    setEditing(true);
                  }}
                >
                  {s.authMethod === 'oauth' ? 'Reconnect' : 'Change token'}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground hover:text-destructive"
                  onClick={() =>
                    disconnect.mutate(undefined, {
                      onSuccess: () => toast.success('Disconnected from Flow'),
                      onError: (err) => toast.error(errorMessage(err)),
                    })
                  }
                >
                  <Unplug className="h-3.5 w-3.5" />
                  Disconnect
                </Button>
              </div>
            </motion.div>
          ) : (
            <div className="mt-5 flex flex-col gap-5">
              <ConnectWithFlow initialUrl={s?.url ?? ''} />
              <div className="border-t pt-4">
                {useToken ? (
                  <>
                    <h4 className="flex items-center gap-1.5 text-[13px] font-medium">
                      <KeyRound className="h-3.5 w-3.5" /> Access token
                    </h4>
                    <FlowForm initialUrl={s?.url ?? ''} onDone={() => setEditing(false)} />
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setUseToken(true)}
                    className="inline-flex items-center gap-1.5 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    Use an access token instead
                  </button>
                )}
              </div>
              {editing && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-fit"
                  onClick={() => setEditing(false)}
                >
                  Cancel
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function TeamCard() {
  const team = useTeam();
  const [open, setOpen] = useState(false);
  const members = team.data?.members ?? [];
  return (
    <>
      <SpotlightCard
        role="button"
        tabIndex={0}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className="group flex cursor-pointer flex-col gap-4 p-5 transition-colors outline-none hover:border-foreground/20 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="flex items-center justify-between gap-3">
          <span className="text-lg font-semibold tracking-tight">Team</span>
          <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
        </div>
        <p className="text-sm text-muted-foreground">
          Invite teammates with their own sign-in. Everyone sees every agent at work.
        </p>
        <div className="mt-auto flex items-center justify-between border-t pt-3">
          <div className="flex -space-x-2">
            {members.slice(0, 5).map((m) => (
              <span key={m.id} title={m.name} className="rounded-full ring-2 ring-background">
                <UserAvatar
                  name={m.name}
                  url={m.avatarUrl}
                  className="size-7 bg-background text-[10px]"
                />
              </span>
            ))}
          </div>
          <span className="text-xs text-muted-foreground">
            {members.length} {members.length === 1 ? 'person' : 'people'}
          </span>
        </div>
      </SpotlightCard>
      <TeamSheet open={open} onOpenChange={setOpen} />
    </>
  );
}

export function SettingsPage() {
  return (
    <div className="flex flex-col gap-8">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-1 text-muted-foreground">
          Integrations and preferences for your workspace.
        </p>
      </header>
      <AiSettings />
      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-medium text-muted-foreground">Workspace</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <TeamCard />
          <CloneCard />
          <TelegramCard />
          <AiToolsCard />
          <ChatChangesCard />
          <StorageHealthCard />
          <ThisBrowserCard />
        </div>
      </section>
      <IntegrationsSection flowCard={<FlowCard key="flow" />} />
    </div>
  );
}
