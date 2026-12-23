import type { ChatChanges } from '@worklyn/shared';
import { toast } from 'sonner';
import { ChoiceList, OwnersOnly, SettingsPane } from '@/components/settings/settings-row';
import { errorMessage } from '@/lib/api';
import { useChatChanges, useIsOwner, useSetChatChanges } from '@/lib/queries';

export const CHAT_CHANGES: { value: ChatChanges; label: string; hint: string }[] = [
  {
    value: 'auto',
    label: 'AI decides',
    hint: 'Small, clear changes happen in the chat. Bigger work and deleting become a task.',
  },
  { value: 'suggest', label: 'Always a task', hint: 'Chats only read.' },
  { value: 'direct', label: 'Directly', hint: 'Chats make any change you clearly ask for.' },
];

/**
 * Changes from chat (D169): whether a chat changes Flow and the connected services itself or
 * suggests a task, where an owner allowed changes in that service.
 */
export function ChatChangesPane() {
  const isOwner = useIsOwner();
  const current = useChatChanges();
  const set = useSetChatChanges();
  return (
    <SettingsPane
      title="Changes from chat"
      description="When you ask a chat to change something in a connected service."
      info="Only for services where changes are allowed, in Integrations. A suggested task is created with one click, so you can follow it."
      docs="integrations#safe-by-default"
    >
      <ChoiceList
        label="Changes from chat"
        options={CHAT_CHANGES}
        value={current.data?.chatChanges ?? 'auto'}
        disabled={!isOwner || current.isPending || set.isPending}
        onPick={(c) =>
          set.mutate(c.value, {
            onSuccess: () => toast.success(`Changes from chat: ${c.label}`),
            onError: (err) => toast.error(errorMessage(err)),
          })
        }
      />
      {!isOwner && <OwnersOnly />}
    </SettingsPane>
  );
}
