import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { OpenInApp } from '@/components/open-in-app';
import { Button } from '@/components/ui/button';
import { copyText } from '@/lib/clipboard';
import { mayHaveApp } from '@/lib/app-window';
import { AuthLayout } from './auth/auth-layout';

/**
 * A worker link in a browser (D236): the Windows app takes it from here. What makes it work is
 * after the #, so it never reaches a server's log.
 */
export function WorkerLinkPage() {
  const [copied, setCopied] = useState(false);
  const link = window.location.href;
  if (!/^#wkr_[\w-]{20,200}$/.test(window.location.hash)) {
    return (
      <AuthLayout
        title="This link is not complete"
        subtitle="Ask the person who sent it to copy the whole link again."
      >
        {null}
      </AuthLayout>
    );
  }
  const copy = async () => {
    if (!(await copyText(link))) return void toast.error('Could not copy the link.');
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <AuthLayout
      title="Let your computer help"
      subtitle={`The Worklyn at ${window.location.host} would like to run its agents on your computer.`}
    >
      <div className="flex flex-col gap-4 text-sm">
        <p className="text-muted-foreground">
          They work there while the app is open, with your files and the AI accounts signed in on
          it. Say yes only to people you trust. You can stop any time.
        </p>
        <OpenInApp link={link} main />
        <Button
          variant={mayHaveApp ? 'outline' : 'default'}
          className="h-9 w-full rounded-md"
          onClick={() => void copy()}
        >
          {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          Copy the link
        </Button>
        <p className="text-xs text-muted-foreground">
          Or paste it in the Worklyn app for Windows or Linux: Join my team. On a Mac, ask for the
          terminal command instead.
        </p>
      </div>
    </AuthLayout>
  );
}
