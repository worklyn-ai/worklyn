import { useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  ChevronRight,
  ExternalLink,
  Loader2,
  Send,
  TriangleAlert,
  Unplug,
} from 'lucide-react';
import { toast } from 'sonner';
import { telegramBotInputSchema, type TelegramSend } from '@worklyn/shared';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { Field } from '@/components/forms/field';
import { PasswordInput } from '@/components/forms/password-input';
import { SubmitButton } from '@/components/forms/submit-button';
import { Button } from '@/components/ui/button';
import { Shimmer } from '@/components/ui/loading';
import { Pick } from '@/components/ui/select';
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
  useConnectTelegram,
  useDisconnectTelegram,
  useIsOwner,
  useLinkTelegram,
  useTelegram,
  useTelegramSend,
  useUnlinkTelegram,
} from '@/lib/queries';
import { cn } from '@/lib/utils';

const SEND: { value: TelegramSend; label: string }[] = [
  { value: 'important', label: 'Only what needs me' },
  { value: 'all', label: 'Everything in my Inbox' },
  { value: 'none', label: 'Nothing for now' },
];

const FEATURES = [
  'Your Inbox arrives in a chat with the workspace’s bot',
  'Approve or decline a flow with one button, wherever you are',
  'Write to the bot to start an automation that waits for a message',
];

/** The Telegram mark: a paper plane on Telegram's blue. */
function TelegramMark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'grid shrink-0 place-items-center rounded-xl bg-[#229ED9] text-white shadow-sm',
        className,
      )}
    >
      <Send className="size-[55%] -translate-x-[6%] translate-y-[4%]" />
    </span>
  );
}

/** Settings → Workspace: Telegram (D119). */
export function TelegramCard() {
  const [open, setOpen] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const status = useTelegram(waiting && open);
  const s = status.data;
  const label = !s?.bot ? 'Not set up' : s.me.linked ? 'Linked' : 'Not linked';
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
          <span className="flex items-center gap-2.5">
            <TelegramMark className="size-7" />
            <span className="text-lg font-semibold tracking-tight">Telegram</span>
          </span>
          <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
        </div>
        <p className="text-sm text-muted-foreground">
          Your Inbox in a chat: approve flows with a button, and start automations with a message.
        </p>
        <div className="mt-auto flex items-center justify-between border-t pt-3">
          {status.isPending ? (
            <Shimmer className="h-3 w-20" />
          ) : (
            <span
              className={cn(
                'inline-flex items-center gap-1.5 text-xs',
                s?.bot?.lastError
                  ? 'text-destructive'
                  : s?.me.linked
                    ? 'text-success'
                    : 'text-muted-foreground',
              )}
            >
              {(s?.me.linked || s?.bot?.lastError) && (
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    s.bot?.lastError ? 'bg-destructive' : 'bg-success',
                  )}
                />
              )}
              {s?.bot?.lastError ? 'Bot issue' : label}
            </span>
          )}
          <span className="text-xs font-medium text-foreground/80">
            {s?.me.linked ? 'Manage' : s?.bot ? 'Link' : 'Set up'}
          </span>
        </div>
      </SpotlightCard>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="w-full gap-0 sm:max-w-md">
          <SheetHeader className="border-b">
            <SheetTitle className="flex items-center gap-2.5">
              <TelegramMark className="size-8" />
              Telegram
            </SheetTitle>
            <SheetDescription>
              Keep up with your agents from your phone, without opening Worklyn.
            </SheetDescription>
          </SheetHeader>
          <div className="flex flex-1 flex-col gap-6 overflow-y-auto p-4">
            <ul className="flex flex-col gap-2.5">
              {FEATURES.map((f) => (
                <li key={f} className="flex gap-2.5 text-sm text-muted-foreground">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-foreground/70" />
                  {f}
                </li>
              ))}
            </ul>
            {status.isPending ? (
              <Shimmer className="h-24 w-full" />
            ) : (
              <>
                {/* Linking needs a bot: until then, only how to connect one. */}
                {s?.bot && <YourChat onWaiting={setWaiting} />}
                <WorkspaceBot />
              </>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

/** Each person links their own chat with a one-time link, and picks what arrives there. */
function YourChat({ onWaiting }: { onWaiting: (waiting: boolean) => void }) {
  const status = useTelegram();
  const linkMe = useLinkTelegram();
  const setSend = useTelegramSend();
  const unlink = useUnlinkTelegram();
  const s = status.data;
  const pending = !!s && s.me.pending && !s.me.linked;
  // Linked (or the link expired): stop looking every couple of seconds.
  useEffect(() => {
    if (!pending) onWaiting(false);
  }, [pending, onWaiting]);
  if (!s) return null;

  const start = () =>
    linkMe.mutate(undefined, {
      onSuccess: ({ url }) => {
        onWaiting(true);
        window.open(url, '_blank', 'noopener,noreferrer');
      },
      onError: (err) => toast.error('Could not make a link', { description: errorMessage(err) }),
    });

  return (
    <div className="border-t pt-5">
      <h3 className="text-sm font-semibold">Your chat</h3>
      {!s.bot ? (
        <p className="mt-1 text-xs text-muted-foreground">
          Once an owner connects the workspace’s bot below, link your Telegram here.
        </p>
      ) : s.me.linked ? (
        <div className="mt-3 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/30 px-3 py-2.5">
            <span className="flex min-w-0 items-center gap-2 text-sm">
              <span className="grid size-5 place-items-center rounded-full bg-success/15 text-success">
                <Check className="size-3" />
              </span>
              <span className="truncate">
                Linked
                {s.me.username ? (
                  <>
                    {' '}
                    as <strong>{s.me.username}</strong>
                  </>
                ) : null}
              </span>
            </span>
            <Button
              variant="ghost"
              size="sm"
              disabled={unlink.isPending}
              onClick={() =>
                unlink.mutate(undefined, { onSuccess: () => toast.success('Telegram unlinked') })
              }
            >
              Unlink
            </Button>
          </div>
          <Field id="telegramSend" label="Send me" hint="Approvals always come with buttons.">
            <Pick
              id="telegramSend"
              value={s.me.send}
              onChange={(v) => setSend.mutate(v as TelegramSend)}
              options={SEND}
              className="w-full"
            />
          </Field>
        </div>
      ) : (
        <div className="mt-1 flex flex-col gap-3">
          <p className="text-xs text-muted-foreground">
            Opens a chat with <strong>@{s.bot.username}</strong>. Press <strong>Start</strong> there
            and this page updates by itself. The link works once, for 15 minutes.
          </p>
          {pending ? (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed px-3 py-2.5">
              <span className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                Waiting for Start in Telegram…
              </span>
              <Button variant="ghost" size="sm" onClick={start} disabled={linkMe.isPending}>
                Open again
              </Button>
            </div>
          ) : (
            <Button className="h-10 self-start" onClick={start} disabled={linkMe.isPending}>
              {linkMe.isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <ExternalLink className="size-4" />
              )}
              Link Telegram
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** The workspace's bot: an owner pastes its token once. */
function WorkspaceBot() {
  const isOwner = useIsOwner();
  const status = useTelegram();
  const connect = useConnectTelegram();
  const disconnect = useDisconnectTelegram();
  const [token, setToken] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const bot = status.data?.bot ?? null;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const result = validate(telegramBotInputSchema, { token });
    if (!result.ok) return setErrors(result.errors);
    setErrors({});
    connect.mutate(token.trim(), {
      onSuccess: (s) => {
        toast.success('Bot connected', { description: `@${s.bot?.username ?? ''}` });
        setToken('');
      },
      onError: (err) => {
        setErrors(serverFieldErrors(err));
        setFormError(errorMessage(err));
      },
    });
  };

  return (
    <div className="border-t pt-5">
      <h3 className="text-sm font-semibold">Workspace bot</h3>
      {bot ? (
        <div className="mt-3 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/30 px-3 py-2.5">
            <span className="flex min-w-0 items-center gap-2 text-sm">
              <TelegramMark className="size-5 rounded-md" />
              <strong className="truncate">@{bot.username}</strong>
            </span>
            {isOwner &&
              (confirm ? (
                <span className="flex items-center gap-1">
                  <Button variant="ghost" size="sm" onClick={() => setConfirm(false)}>
                    Keep
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={disconnect.isPending}
                    onClick={() =>
                      disconnect.mutate(undefined, {
                        onSuccess: () => {
                          setConfirm(false);
                          toast.success('Bot disconnected');
                        },
                      })
                    }
                  >
                    Disconnect
                  </Button>
                </span>
              ) : (
                <Button variant="ghost" size="sm" onClick={() => setConfirm(true)}>
                  <Unplug className="size-3.5" />
                  Disconnect
                </Button>
              ))}
          </div>
          {confirm && (
            <p className="text-xs text-muted-foreground">
              Everyone’s chats are unlinked too, and a new bot needs new links.
            </p>
          )}
          {bot.lastError && (
            <p className="flex gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              <TriangleAlert className="mt-px size-3.5 shrink-0" />
              <span>
                Telegram said: {bot.lastError}
                {isOwner && '. If the token was revoked, disconnect and connect the new one.'}
              </span>
            </p>
          )}
        </div>
      ) : isOwner ? (
        <form onSubmit={onSubmit} noValidate className="mt-1 flex flex-col gap-4">
          <ol className="flex list-decimal flex-col gap-1 pl-4 text-xs text-muted-foreground">
            <li>
              In Telegram, open{' '}
              <a
                href="https://t.me/BotFather"
                target="_blank"
                rel="noreferrer"
                className="font-medium text-foreground underline-offset-2 hover:underline"
              >
                @BotFather
              </a>{' '}
              and send <code className="rounded bg-muted px-1">/newbot</code>.
            </li>
            <li>Pick a name, then paste the token it gives you here.</li>
          </ol>
          <Field id="telegramToken" label="Bot token" error={errors.token}>
            <PasswordInput
              id="telegramToken"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="123456789:AA…"
              autoComplete="off"
              aria-invalid={!!errors.token}
            />
          </Field>
          {formError && !errors.token && <p className="text-xs text-destructive">{formError}</p>}
          <p className="text-xs text-muted-foreground">
            Kept encrypted. Worklyn asks Telegram for new messages, so it needs no public address.
          </p>
          <SubmitButton pending={connect.isPending} className="self-start">
            Connect bot
          </SubmitButton>
        </form>
      ) : (
        <p className="mt-1 text-xs text-muted-foreground">
          Not set up yet. Ask a workspace owner to connect a Telegram bot.
        </p>
      )}
    </div>
  );
}
