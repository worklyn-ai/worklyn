import { AppWindow } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { inAppLink, mayHaveApp } from '@/lib/app-window';

/** On an invite or worker link in a browser: the same link, in the Windows app (D236). */
export function OpenInApp({ link, main = false }: { link: string; main?: boolean }) {
  if (!mayHaveApp) return null;
  return (
    <Button asChild variant={main ? 'default' : 'outline'} className="h-9 w-full rounded-md">
      <a href={inAppLink(link)}>
        <AppWindow className="h-4 w-4" />
        Open in the Worklyn app
      </a>
    </Button>
  );
}
