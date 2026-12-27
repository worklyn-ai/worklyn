import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { appWindow } from '@/lib/app-window';
import { copyText } from '@/lib/clipboard';
import { useShareableOrigin } from '@/lib/queries';

/** A link made for someone else, to copy and send. */
export function CopyLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      if (!(await copyText(link))) throw new Error('not copied');
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Could not copy. Select the link and copy it manually.');
    }
  };
  return (
    <div className="flex items-center gap-2 rounded-xl border bg-background/60 p-1.5 pl-3">
      <span className="min-w-0 flex-1 truncate font-mono text-[12px]" title={link}>
        {link}
      </span>
      <Button size="sm" variant="outline" onClick={() => void copy()}>
        {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  );
}

/** Said under a link that others can't open yet. */
export function OnlyHere() {
  const { local, reachable } = useShareableOrigin();
  if (!local && reachable) return null;
  return reachable
    ? ' This link uses localhost, which only works on this PC: open Worklyn by its network address and create the link there.'
    : appWindow
      ? ' Others can only open it once you let them: right-click the Worklyn icon near the clock and choose “Teammates can open it”. Then create the link again.'
      : ' Others can only open it once Worklyn listens on the network: restart it with WORKLYN_HOST=0.0.0.0 and allow it through the firewall.';
}
