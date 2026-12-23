import { useState } from 'react';
import { Check, Copy, KeyRound, Loader2, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import type { Automation } from '@worklyn/shared';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { errorMessage } from '@/lib/api';
import { useNewWebhookSecret } from '@/lib/queries';
import { copyText } from '@/lib/clipboard';

function CopyValue({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2 rounded-lg border bg-muted/40 py-1 pr-1 pl-3">
      <code className="min-w-0 flex-1 truncate font-mono text-xs" title={value}>
        {value}
      </code>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="h-7 shrink-0"
        aria-label={`Copy ${label}`}
        onClick={() => {
          void copyText(value).then((ok) => {
            if (!ok) return;
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  );
}

/** Its address on this computer only: services on the internet can't call it. */
const LOCAL_ONLY = /^(localhost|127(\.\d+){3}|\[::1\]|::1|.+\.localhost)$/i.test(
  window.location.hostname,
);

/**
 * A webhook that starts the automation (D115): its address, an optional filter, and a secret
 * the caller proves it knows. The secret is shown once; a new one replaces it at once.
 */
export function WebhookPanel({
  automation,
  filter,
  onFilter,
}: {
  automation: Automation | null;
  filter: string;
  onFilter: (value: string) => void;
}) {
  const newSecret = useNewWebhookSecret();
  const [secret, setSecret] = useState<string | null>(null);
  const saved = automation?.webhook;

  return (
    <div className="flex flex-col gap-3 rounded-xl border p-4">
      <div>
        <div className="flex items-center gap-1">
          <p className="text-sm font-medium">Only when it contains (optional)</p>
          <InfoTip about="the filter">
            Text in the event name or the body, like <span className="font-mono">opened</span>.
            Empty: every call.
          </InfoTip>
        </div>
        <Input
          aria-label="Only when it contains"
          value={filter}
          maxLength={200}
          placeholder="pull_request"
          spellCheck={false}
          className="mt-2 font-mono text-[13px]"
          onChange={(e) => onFilter(e.target.value)}
        />
      </div>

      {saved ? (
        <div className="flex flex-col gap-3 border-t pt-3">
          <div>
            <div className="mb-2 flex items-center gap-1">
              <p className="text-sm font-medium">Address</p>
              <InfoTip about="the address">
                Paste it as the webhook URL in GitHub, GitLab, Gitea or any service.
              </InfoTip>
            </div>
            <CopyValue value={`${window.location.origin}${saved.path}`} label="the address" />
            {LOCAL_ONLY && (
              <p className="mt-2 flex gap-1.5 text-xs text-amber-700 dark:text-warning">
                <TriangleAlert className="mt-px size-3.5 shrink-0" />
                It only works on this computer. Services on the internet need a public address
                (WORKLYN_PUBLIC_URL or a tunnel).
              </p>
            )}
          </div>
          <div>
            <div className="flex items-center gap-1">
              <p className="text-sm font-medium">Secret</p>
              <InfoTip about="the secret">
                Use it as the webhook secret (GitHub, Gitea) or the secret token (GitLab), or send{' '}
                <span className="font-mono">Authorization: Bearer</span> with it.
              </InfoTip>
            </div>
            <p className="mb-2 text-xs text-muted-foreground">Calls without it are refused.</p>
            {secret ? (
              <>
                <CopyValue value={secret} label="the secret" />
                <p className="mt-1.5 text-xs text-muted-foreground">
                  Shown only now: copy it before you close this.
                </p>
              </>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={newSecret.isPending}
                onClick={() =>
                  newSecret.mutate(saved.path.split('/').pop()!, {
                    onSuccess: (r) => setSecret(r.secret),
                    onError: (err) => toast.error(errorMessage(err)),
                  })
                }
              >
                {newSecret.isPending ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <KeyRound className="size-3.5" />
                )}
                {saved.hasSecret ? 'Make a new secret' : 'Create the secret'}
              </Button>
            )}
            {saved.hasSecret && !secret && (
              <p className="mt-1.5 text-xs text-muted-foreground">
                A new one replaces the old one straight away.
              </p>
            )}
          </div>
        </div>
      ) : (
        <p className="border-t pt-3 text-xs text-muted-foreground">
          Save it to get its address and secret.
        </p>
      )}
    </div>
  );
}
