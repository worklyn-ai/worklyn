import { BellRing } from 'lucide-react';
import { toast } from 'sonner';
import { SettingsRow } from '@/components/settings/settings-row';
import { Switch } from '@/components/ui/switch';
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
    <SettingsRow
      icon={<BellRing className="h-4 w-4" strokeWidth={1.75} />}
      title="This browser"
      description={
        secure
          ? 'Alerts when a result, plan or conflict waits for you. Install as an app from the address bar.'
          : 'Alerts and installing as an app need HTTPS, or the server’s own computer.'
      }
      status={secure ? (on ? 'On' : 'Off') : 'Needs HTTPS'}
      action={
        secure ? (
          <Switch
            aria-label="Notifications in this browser"
            checked={on}
            onCheckedChange={(next) => {
              if (!next) return disableNotifications();
              void enableNotifications().then((ok) =>
                ok
                  ? toast.success('Notifications on for this browser')
                  : toast.error('The browser blocked notifications: allow them in site settings'),
              );
            }}
          />
        ) : null
      }
    />
  );
}
