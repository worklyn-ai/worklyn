import { useState } from 'react';
import { UserRound } from 'lucide-react';
import { toast } from 'sonner';
import { REQUEST_LANGUAGES, type AskingSettingsInput, type RequestLanguage } from '@worklyn/shared';
import { ProfileSheet } from '@/components/accounts/profile-sheet';
import {
  ChoiceList,
  SettingsList,
  SettingsRow,
  ToggleRow,
} from '@/components/settings/settings-row';
import { ListLoading } from '@/components/ui/loading';
import { Pick } from '@/components/ui/select';
import { errorMessage } from '@/lib/api';
import { useIsClient } from '@/lib/business-view';
import { useMe } from '@/lib/queries';
import { useAskingSettings, useSetAskingSettings } from '@/lib/requests';
import { useTheme } from '@/lib/theme';

const NEWS = [
  { value: 'all', label: 'Everything about my requests', hint: 'Accepted, being built, new dates' },
  {
    value: 'needs',
    label: 'Only what waits for me',
    hint: 'Questions, messages, and what is ready to try',
  },
] as const;

/** Only when the owner set a limit (D223). */
const left = (n: number) =>
  n > 0
    ? `You can send ${n} more ${n === 1 ? 'message' : 'messages'} to the AI today.`
    : 'You reached the limit for messages to the AI. You can go on later.';

/** Settings for people who don't build (D220): themselves, their news, and the AI's language. */
export function BusinessSettingsPage() {
  const me = useMe().data?.user;
  const client = useIsClient();
  const asking = useAskingSettings();
  const save = useSetAskingSettings();
  const { resolved, setTheme } = useTheme();
  const [profile, setProfile] = useState(false);
  const a = asking.data;
  const set = (input: AskingSettingsInput) =>
    save.mutate(input, {
      onSuccess: () => toast.success('Saved'),
      onError: (err) => toast.error(errorMessage(err)),
    });

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8">
      <h1 className="text-3xl font-semibold tracking-tight">Settings</h1>
      <SettingsList label="You">
        <SettingsRow
          icon={<UserRound className="size-4 text-muted-foreground" />}
          title="Name, photo and password"
          status={me?.name}
          onOpen={() => setProfile(true)}
        />
        <ToggleRow
          title="Dark theme"
          checked={resolved === 'dark'}
          onChange={(on) => setTheme(on ? 'dark' : 'light')}
        />
      </SettingsList>
      {asking.isPending ? (
        <ListLoading rows={2} />
      ) : !a ? (
        <p className="text-sm text-destructive">{errorMessage(asking.error)}</p>
      ) : (
        <>
          <section className="flex flex-col gap-2">
            <h2 className="px-1 text-xs font-medium text-muted-foreground">News in your Inbox</h2>
            <ChoiceList
              label="News in your Inbox"
              options={NEWS}
              value={a.news}
              disabled={save.isPending}
              onPick={(o) => set({ news: o.value })}
            />
          </section>
          {!client && (
            <SettingsList label="The AI">
              <div role="listitem" className="flex items-center gap-3 px-3.5 py-3">
                <span className="min-w-0 flex-1 text-sm font-medium">It answers in</span>
                <Pick
                  size="sm"
                  aria-label="Language of the answers"
                  value={a.language ?? ''}
                  onChange={(v) => set({ language: (v || null) as RequestLanguage | null })}
                  options={[
                    { value: '', label: 'The language I write in' },
                    ...Object.entries(REQUEST_LANGUAGES).map(([value, label]) => ({
                      value,
                      label,
                    })),
                  ]}
                  className="w-52"
                />
              </div>
              {a.limit !== null && (
                <p role="listitem" className="px-3.5 py-3 text-sm text-muted-foreground">
                  {left(a.limit - a.asked)}
                </p>
              )}
            </SettingsList>
          )}
        </>
      )}
      <ProfileSheet open={profile} onOpenChange={setProfile} />
    </div>
  );
}
