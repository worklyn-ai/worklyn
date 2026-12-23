import { toast } from 'sonner';
import { SettingsList, SettingsPane, ToggleRow } from '@/components/settings/settings-row';
import {
  canNotify,
  disableNotifications,
  enableNotifications,
  useNotifyEnabled,
} from '@/lib/notify';

/** Notifications for this browser (D153). */
export function NotificationsPane() {
  const on = useNotifyEnabled();
  const secure = canNotify();
  return (
    <SettingsPane
      title="Notifications"
      description="Know when a result, plan or conflict waits for you."
      info="Each browser has its own switch. To install Worklyn as an app, use the install button in the browser’s address bar."
    >
      <SettingsList>
        <ToggleRow
          title="In this browser"
          note={secure ? undefined : 'Needs HTTPS, or the server’s own computer.'}
          checked={on}
          disabled={!secure}
          onChange={(next) => {
            if (!next) return disableNotifications();
            void enableNotifications().then((ok) =>
              ok
                ? toast.success('Notifications on for this browser')
                : toast.error('The browser blocked notifications: allow them in site settings'),
            );
          }}
        />
      </SettingsList>
    </SettingsPane>
  );
}
