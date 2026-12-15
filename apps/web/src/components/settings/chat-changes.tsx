import { MessageSquareShare } from 'lucide-react';
import { useState } from 'react';
import type { ChatChanges } from '@worklyn/shared';
import { toast } from 'sonner';
import { SettingsRow } from '@/components/settings/settings-row';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { errorMessage } from '@/lib/api';
import { useChatChanges, useIsOwner, useSetChatChanges } from '@/lib/queries';
import { cn } from '@/lib/utils';

const CHOICES: { value: ChatChanges; label: string; hint: string }[] = [
  {
    value: 'auto',
    label: 'AI decides',
    hint: 'Small, clear changes happen right in the chat (“comment on task 123”). Bigger work (many items, analysis first, deleting) becomes a task or goal you create with one click.',
  },
  {
    value: 'suggest',
    label: 'Always a task',
    hint: 'Chats only read. Any change becomes a suggested task, so every change is tracked.',
  },
  {
    value: 'direct',
    label: 'Directly',
    hint: 'Chats make whatever change the message clearly asks for.',
  },
];

/**
 * Changes from chat (D169): whether a chat changes Flow and the connected services itself or
 * suggests a task, where an owner allowed changes in that service.
 */
export function ChatChangesCard() {
  const isOwner = useIsOwner();
  const current = useChatChanges();
  const set = useSetChatChanges();
  const value = current.data?.chatChanges ?? 'auto';
  const [open, setOpen] = useState(false);
  const chosen = CHOICES.find((c) => c.value === value) ?? CHOICES[0]!;
  return (
    <>
      <SettingsRow
        icon={<MessageSquareShare className="h-4 w-4" strokeWidth={1.75} />}
        title="Changes from chat"
        description="When a chat is asked to post, comment or update something in Flow or another service."
        onOpen={() => setOpen(true)}
        status={current.isPending ? null : chosen.label}
      />
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="flex w-full flex-col gap-0 sm:max-w-md">
          <SheetHeader className="border-b">
            <SheetTitle>Changes from chat</SheetTitle>
            <SheetDescription>
              When you ask a chat to post, comment or update something in Flow or another service
              where changes are allowed.
            </SheetDescription>
          </SheetHeader>
          <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
            <div role="radiogroup" aria-label="Changes from chat" className="flex flex-col gap-2">
              {CHOICES.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  role="radio"
                  aria-checked={value === c.value}
                  disabled={!isOwner || current.isPending || set.isPending}
                  onClick={() =>
                    value !== c.value &&
                    set.mutate(c.value, {
                      onSuccess: () => toast.success(`Changes from chat: ${c.label}`),
                      onError: (err) => toast.error(errorMessage(err)),
                    })
                  }
                  className={cn(
                    'flex flex-col gap-0.5 rounded-xl border p-3 text-left transition-colors',
                    value === c.value ? 'border-foreground/40 bg-accent/40' : 'hover:bg-accent/30',
                    'disabled:cursor-default disabled:hover:bg-transparent',
                  )}
                >
                  <span className="text-sm font-medium">{c.label}</span>
                  <span className="text-xs text-muted-foreground">{c.hint}</span>
                </button>
              ))}
            </div>
            {!isOwner && (
              <p className="text-xs text-muted-foreground">
                Only workspace owners can change this.
              </p>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
