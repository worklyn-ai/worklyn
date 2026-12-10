import { useState, type FormEvent, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  CheckCircle2,
  GitBranch,
  KeyRound,
  Laptop,
  Loader2,
  LogIn,
  ShieldCheck,
  TriangleAlert,
  Unplug,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  catalogEntry,
  FLOW_DEFAULT_URL,
  SIGN_IN_TOOLS,
  type MyConnections,
  type SignIn,
} from '@worklyn/shared';
import { GitBlock } from '@/components/accounts/git-block';
import { PasswordInput } from '@/components/forms/password-input';
import { ConnectorTile } from '@/components/settings/connectors';
import { timeAgo } from '@/components/tasks/task-status';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { errorMessage } from '@/lib/api';
import {
  useDisconnectMine,
  useDisconnectMyService,
  useMyConnections,
  useSaveMyServiceToken,
  useStartMyFlow,
  useStartMyService,
} from '@/lib/queries';
import { cn } from '@/lib/utils';

function Section({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h3 className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground/80">
          {title}
        </h3>
        <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
      </div>
      {children}
    </section>
  );
}

/** A tool's mark: its logo when bundled (GitHub, GitLab), else a git icon. */
function ToolMark({ tool }: { tool: string }) {
  if (tool === 'github' || tool === 'gitlab') {
    return (
      <span
        aria-hidden
        className="size-4 shrink-0 bg-foreground/80"
        style={{
          mask: `url(/integrations/${tool}.svg) center / contain no-repeat`,
          WebkitMask: `url(/integrations/${tool}.svg) center / contain no-repeat`,
        }}
      />
    );
  }
  return <GitBranch className="size-4 shrink-0 text-foreground/70" aria-hidden />;
}

function SignInRow({ s }: { s: SignIn }) {
  return (
    <li className="flex items-center gap-3 px-4 py-2.5">
      <ToolMark tool={s.tool} />
      <span className="w-16 shrink-0 text-sm font-medium">{SIGN_IN_TOOLS[s.tool] ?? s.tool}</span>
      <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
        {s.account}
        {s.host && <span className="text-muted-foreground/70"> · {s.host}</span>}
      </span>
      {s.canPush ? (
        <span className="inline-flex shrink-0 items-center gap-1 text-xs text-success">
          <CheckCircle2 className="size-3.5" aria-hidden />
          Can push
        </span>
      ) : (
        <span className="shrink-0 text-xs text-muted-foreground">No push login</span>
      )}
    </li>
  );
}

/** Your computers running Worklyn now, and what they are signed in to (D113). */
function Computers({ computers }: { computers: MyConnections['computers'] }) {
  if (computers.length === 0) {
    return (
      <div className="flex gap-3 rounded-xl border border-dashed p-4">
        <Laptop className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
        <div className="text-sm">
          <p className="font-medium">None of your computers is running Worklyn</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Run <span className="rounded bg-muted px-1 font-mono">worklyn worker</span> on your
            computer and its git, GitHub and GitLab sign-ins are used for your work, with nothing to
            paste here.
          </p>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {computers.map((c) => (
        <div key={c.workerId} className="overflow-hidden rounded-xl border">
          <div className="flex items-center gap-2.5 border-b bg-muted/30 px-4 py-2.5">
            <Laptop className="size-4 text-muted-foreground" aria-hidden />
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{c.name}</span>
            <span className="inline-flex items-center gap-1.5 text-xs text-success">
              <span className="size-1.5 rounded-full bg-success" />
              Online
            </span>
          </div>
          {c.signIns.length ? (
            <ul className="divide-y">
              {c.signIns.map((s) => (
                <SignInRow key={`${s.tool}-${s.host}-${s.account}`} s={s} />
              ))}
            </ul>
          ) : (
            <p className="px-4 py-3 text-xs text-muted-foreground">
              Not signed in to git, GitHub or GitLab yet. Sign in on this computer (for example{' '}
              <span className="font-mono">gh auth login</span>) and it shows up here.
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

/** One service: the team's account, or yours (D113). */
function ServiceRow({
  tile,
  name,
  mine,
  detail,
  onSignIn,
  signingIn,
  onToken,
  onDisconnect,
  disconnecting,
}: {
  tile: ReactNode;
  name: string;
  mine: { account: string | null; lastError: string | null } | null;
  detail?: string | null;
  onSignIn?: () => void;
  signingIn?: boolean;
  onToken?: (token: string) => Promise<boolean>;
  onDisconnect: () => void;
  disconnecting: boolean;
}) {
  const [pasting, setPasting] = useState(false);
  const [token, setToken] = useState('');
  const [saving, setSaving] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!onToken || !token.trim()) return;
    setSaving(true);
    const ok = await onToken(token.trim());
    setSaving(false);
    if (ok) {
      setToken('');
      setPasting(false);
    }
  };
  return (
    <li className="px-4 py-3">
      <div className="flex items-center gap-3">
        {tile}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{name}</p>
          <p className={cn('truncate text-xs', mine ? 'text-success' : 'text-muted-foreground')}>
            {mine ? `Your account${mine.account ? ` · ${mine.account}` : ''}` : 'Team account'}
            {detail && <span className="text-muted-foreground"> · {detail}</span>}
          </p>
        </div>
        {mine ? (
          <Button
            size="sm"
            variant="ghost"
            className="text-muted-foreground hover:text-destructive"
            disabled={disconnecting}
            onClick={onDisconnect}
          >
            <Unplug className="size-3.5" />
            Disconnect
          </Button>
        ) : onSignIn ? (
          <Button size="sm" variant="outline" disabled={signingIn} onClick={onSignIn}>
            {signingIn ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <LogIn className="size-3.5" />
            )}
            Use my own
          </Button>
        ) : (
          <Button size="sm" variant="outline" onClick={() => setPasting((p) => !p)}>
            <KeyRound className="size-3.5" />
            Use my own
          </Button>
        )}
      </div>
      {mine?.lastError && (
        <p className="mt-2 flex gap-1.5 text-xs text-destructive">
          <TriangleAlert className="mt-px size-3.5 shrink-0" />
          {mine.lastError}
        </p>
      )}
      <AnimatePresence initial={false}>
        {pasting && !mine && (
          <motion.form
            onSubmit={submit}
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <div className="flex gap-2 pt-3">
              <PasswordInput
                aria-label={`Your ${name} access token`}
                placeholder="Paste your access token"
                value={token}
                autoComplete="off"
                onChange={(e) => setToken(e.target.value)}
                className="font-mono text-[13px]"
              />
              <Button type="submit" size="sm" className="h-9" disabled={!token.trim() || saving}>
                {saving && <Loader2 className="size-3.5 animate-spin" />}
                Save
              </Button>
            </div>
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              Checked with {name} first, then stored encrypted. Only your own work uses it.
            </p>
          </motion.form>
        )}
      </AnimatePresence>
    </li>
  );
}

function Services({ c }: { c: MyConnections }) {
  const startFlow = useStartMyFlow();
  const disconnectMine = useDisconnectMine();
  const start = useStartMyService();
  const saveToken = useSaveMyServiceToken();
  const disconnect = useDisconnectMyService();
  const [starting, setStarting] = useState<string | null>(null);

  const go = (url: string) => window.location.assign(url);
  return (
    <ul className="divide-y overflow-hidden rounded-xl border">
      {c.usesFlow && (
        <ServiceRow
          tile={
            <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] border bg-background">
              <img src="/integrations/flow.svg" alt="" className="h-3.5 w-auto" />
            </span>
          }
          name="Flow"
          mine={c.flow.connected ? { account: c.flow.account, lastError: c.flow.lastError } : null}
          detail={
            c.flow.connected && c.flow.lastSyncAt ? `synced ${timeAgo(c.flow.lastSyncAt)}` : null
          }
          signingIn={startFlow.isPending}
          onSignIn={() =>
            startFlow.mutate(c.flow.url ?? FLOW_DEFAULT_URL, {
              onSuccess: ({ authorizationUrl }) => go(authorizationUrl),
              onError: (err) => toast.error(errorMessage(err)),
            })
          }
          disconnecting={disconnectMine.isPending}
          onDisconnect={() =>
            disconnectMine.mutate('flow', {
              onSuccess: () => toast.success('Flow uses the team account again'),
              onError: (err) => toast.error(errorMessage(err)),
            })
          }
        />
      )}
      {c.services.map((s) => {
        const entry = catalogEntry(s.catalogId);
        return (
          <ServiceRow
            key={s.id}
            tile={
              <ConnectorTile
                entry={{ id: s.catalogId, name: s.name, color: entry?.color ?? '#64748b' }}
              />
            }
            name={s.name}
            mine={s.mine}
            {...(s.auth === 'oauth'
              ? {
                  signingIn: starting === s.id,
                  onSignIn: () => {
                    setStarting(s.id);
                    start.mutate(s.id, {
                      onSuccess: ({ authorizationUrl }) => go(authorizationUrl),
                      onError: (err) => {
                        setStarting(null);
                        toast.error(errorMessage(err));
                      },
                    });
                  },
                }
              : {
                  onToken: (token: string) =>
                    saveToken.mutateAsync({ id: s.id, token }).then(
                      () => {
                        toast.success(`Your ${s.name} account is connected`);
                        return true;
                      },
                      (err: unknown) => {
                        toast.error(errorMessage(err));
                        return false;
                      },
                    ),
                })}
            disconnecting={disconnect.isPending}
            onDisconnect={() =>
              disconnect.mutate(s.id, {
                onSuccess: () => toast.success(`${s.name} uses the team account again`),
                onError: (err) => toast.error(errorMessage(err)),
              })
            }
          />
        );
      })}
    </ul>
  );
}

/**
 * Your accounts (D66, D80, D113): work you start runs as you. Your computer's own sign-ins
 * come first, so usually there is nothing to set up; saved accounts are for when it is off.
 */
export function MyAccountsSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const mine = useMyConnections();
  const c = mine.data;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col gap-0 sm:max-w-lg">
        <SheetHeader className="border-b">
          <SheetTitle>Your accounts</SheetTitle>
          <SheetDescription>
            Work you start runs as you. Worklyn uses what your computer is already signed in to, so
            most of the time there is nothing to set up.
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-1 flex-col gap-7 overflow-y-auto px-5 py-6">
          {!c ? (
            <div className="flex flex-1 items-center justify-center">
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
            </div>
          ) : (
            <>
              <Section
                title="Your computers"
                hint="Used first: pull requests you open are pushed with these sign-ins."
              >
                <Computers computers={c.computers} />
              </Section>
              <Section
                title="Saved accounts"
                hint="For when your computer is off, or a host it isn’t signed in to."
              >
                <GitBlock />
              </Section>
              {(c.usesFlow || c.services.length > 0) && (
                <Section
                  title="Services"
                  hint="Agents use the team’s account. Use your own so your work happens as you."
                >
                  <Services c={c} />
                </Section>
              )}
              <p className="mt-auto flex gap-2 text-xs text-muted-foreground">
                <ShieldCheck className="size-4 shrink-0" aria-hidden />
                Only you see and change these. Your computer’s passwords and keys never leave it;
                saved tokens are stored encrypted, and only work you ask for uses them.
              </p>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
