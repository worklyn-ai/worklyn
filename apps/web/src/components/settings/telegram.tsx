import { useEffect, useState, type FormEvent } from 'react';
import { Check, ExternalLink, Loader2, Send, TriangleAlert, Unplug } from 'lucide-react';
import { toast } from 'sonner';
import { telegramBotInputSchema, type TelegramSend } from '@worklyn/shared';
import { SettingsPane } from '@/components/settings/settings-row';
import { Field } from '@/components/forms/field';
import { PasswordInput } from '@/components/forms/password-input';
import { SubmitButton } from '@/components/forms/submit-button';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { Shimmer } from '@/components/ui/loading';
import { Pick } from '@/components/ui/select';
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

/** The Telegram mark: a paper plane on Telegram's blue. */
export function TelegramMark({ className }: { className?: string }) {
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

/** Settings → Telegram (D119). */
export function TelegramPane() {
  const [waiting, setWaiting] = useState(false);
  const status = useTelegram(waiting);
  return (
    <SettingsPane
      title="Telegram"
      description="Your Inbox in a chat, with buttons to approve."
      info="You can also start an automation by writing to the workspace’s bot."
      docs="telegram"
    >
      {status.isPending ? (
        <Shimmer className="h-24 w-full" />
      ) : (
        <>
          {/* Linking needs a bot: until then, only how to connect one. */}
          {status.data?.bot && <YourChat onWaiting={setWaiting} />}
          <WorkspaceBot />
        </>
      )}
    </SettingsPane>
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
    <div>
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
            Opens <strong>@{s.bot.username}</strong>. Press <strong>Start</strong> there. The link
            works once, for 15 minutes.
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
    <div>
      <h3 className="flex items-center gap-1 text-sm font-semibold">
        Workspace bot
        <InfoTip about="the workspace bot" docs="telegram#connect-the-bot-owners">
          One bot for the workspace. Its token is kept encrypted, and Worklyn asks Telegram for new
          messages, so it needs no public address.
        </InfoTip>
      </h3>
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
