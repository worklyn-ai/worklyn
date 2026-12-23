import { useEffect, useRef, useState, type FormEvent } from 'react';
import { motion } from 'motion/react';
import {
  CheckCircle2,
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
import {
  OwnersOnly,
  RowStatus,
  SettingsList,
  SettingsRow,
  ToggleRow,
} from '@/components/settings/settings-row';
import { Field } from '@/components/forms/field';
import { PasswordInput } from '@/components/forms/password-input';
import { SubmitButton } from '@/components/forms/submit-button';
import { timeAgo } from '@/components/tasks/task-status';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { Shimmer } from '@/components/ui/loading';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { errorMessage } from '@/lib/api';
import { serverFieldErrors, validate } from '@/lib/form';
import {
  useDisconnectFlow,
  useFlowSettings,
  useSaveFlowSettings,
  useStartFlowOAuth,
  useIsOwner,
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
        You sign in on Flow&apos;s page and come straight back.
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

/** Flow in the list of integrations, and its panel. */
export function FlowRow() {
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
      <SettingsRow
        icon={
          // Only the mark: the file's first 30 of 104 units.
          <span className="size-8 shrink-0 overflow-hidden rounded-[9px]">
            <img src="/integrations/flow.svg" alt="" className="h-8 w-auto max-w-none" />
          </span>
        }
        title="Flow"
        onOpen={() => setOpen(true)}
        status={
          s?.configured ? (
            <RowStatus tone={s.lastError ? 'danger' : 'success'}>
              {s.lastError ? 'Sync issue' : 'Connected'}
            </RowStatus>
          ) : null
        }
      />

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent panel="flowPanel" className="w-full gap-0 sm:max-w-md">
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
          <div className="panel-body flex flex-1 flex-col gap-6 overflow-y-auto p-4">
            <div>
              <h3 className="flex items-center gap-1 text-sm font-semibold">
                Connection
                <InfoTip about="the Flow connection" docs="integrations#flow">
                  Approved goal tasks appear in Flow, statuses stay in sync, and a comment says when
                  a result is ready. Link a project to Flow on its own page.
                </InfoTip>
              </h3>
              <p className="mt-1 text-xs text-muted-foreground">
                The team’s shared account. Each person should also connect their own under{' '}
                <strong>Your accounts</strong> (their name, bottom left).
              </p>
              {open && <FlowConnection />}
            </div>
            <FlowChanges />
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
    <div className="flex flex-col gap-2">
      <SettingsList>
        <ToggleRow
          title="Allow changes"
          note="Create, update and delete in Flow, as the person who asked. Off: agents only read."
          info="Chats follow “Changes from chat”. Agents delete only when told to, and every change is recorded."
          checked={on}
          disabled={!isOwner || settings.isPending || setChanges.isPending}
          onChange={(checked) =>
            setChanges.mutate(checked, {
              onSuccess: () =>
                toast.success(
                  checked ? 'Agents can make changes in Flow' : 'Agents only read Flow',
                ),
              onError: (err) => toast.error(errorMessage(err)),
            })
          }
        />
      </SettingsList>
      {!isOwner && <OwnersOnly />}
    </div>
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
