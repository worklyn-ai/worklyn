import { Bell, BellOff, MonitorDown } from 'lucide-react';
import { toast } from 'sonner';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { Button } from '@/components/ui/button';
import {
  canNotify,
  disableNotifications,
  enableNotifications,
  useNotifyEnabled,
} from '@/lib/notify';

/** Notifications and installing Worklyn as an app, for this browser (D153). */
export function ThisBrowserCard() {
  const on = useNotifyEnabled();
  const secure = canNotify();
  return (
    <SpotlightCard className="flex flex-col gap-3 p-5">
      <span className="text-lg font-semibold tracking-tight">This browser</span>
      {secure ? (
        <>
          <p className="text-sm text-muted-foreground">
            Get a notification when a result, plan or conflict waits for you and Worklyn isn&apos;t
            in front. Install it as an app from the browser&apos;s address bar (the install icon) or
            its menu.
          </p>
          <div className="mt-auto flex items-center gap-2 border-t pt-3">
            {on ? (
              <Button size="sm" variant="outline" onClick={disableNotifications}>
                <BellOff className="h-3.5 w-3.5" />
                Turn notifications off
              </Button>
            ) : (
              <Button
                size="sm"
                onClick={() =>
                  void enableNotifications().then((ok) =>
                    ok
                      ? toast.success('Notifications on for this browser')
                      : toast.error(
                          'The browser blocked notifications: allow them in site settings',
                        ),
                  )
                }
              >
                <Bell className="h-3.5 w-3.5" />
                Turn notifications on
              </Button>
            )}
          </div>
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Browsers only allow notifications and installing as an app over HTTPS (or on the
            server&apos;s own computer). The tab title still shows how many things wait for you, and
            Telegram can alert you when Worklyn is closed.
          </p>
          <div className="mt-auto flex items-center gap-2 border-t pt-3 text-xs text-muted-foreground">
            <MonitorDown className="h-4 w-4" />
            Set up HTTPS to turn these on
          </div>
        </>
      )}
    </SpotlightCard>
  );
}
