import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { KEYBOARD_SHORTCUTS, shortcutKeys } from '@/lib/keyboard-shortcuts';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** Lists the global shortcuts. Radix closes it with Esc, like the other dialogs. */
export function KeyboardShortcutsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>Shortcuts work unless you are typing in a field.</DialogDescription>
        </DialogHeader>
        <ul className="grid gap-1">
          {KEYBOARD_SHORTCUTS.map((shortcut) => (
            <li
              key={shortcut.description}
              className="flex items-center justify-between gap-4 py-1.5 text-sm"
            >
              <span>{shortcut.description}</span>
              <kbd className="shrink-0 rounded-md border bg-background/60 px-1.5 py-0.5 font-mono text-[10px]">
                {shortcutKeys(shortcut, isMac)}
              </kbd>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
