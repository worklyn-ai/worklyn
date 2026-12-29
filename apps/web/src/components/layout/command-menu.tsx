import { useEffect, useState } from 'react';
import { Keyboard, Laptop, Moon, Search, Sun } from 'lucide-react';
import { useNavigate } from 'react-router';
import { KeyboardShortcutsDialog } from '@/components/layout/keyboard-shortcuts-dialog';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from '@/components/ui/command';
import { shouldOpenShortcutsDialog } from '@/lib/keyboard-shortcuts';
import { NAV_ITEMS } from '@/lib/nav';
import { useTheme } from '@/lib/theme';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

export function CommandMenu() {
  const [open, setOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const navigate = useNavigate();
  const { setTheme } = useTheme();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((o) => !o);
      } else if (shouldOpenShortcutsDialog(e)) {
        // Do not stack the shortcuts dialog on top of another open dialog.
        if (document.querySelector('[role="dialog"][data-state="open"]')) return;
        e.preventDefault();
        setShortcutsOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const run = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Search or jump to a page"
        // Just its icon on a phone, where the bar has no room for more.
        className="glass group flex size-9 shrink-0 items-center justify-center gap-2 rounded-full text-sm sm:w-full sm:min-w-0 sm:max-w-xs sm:shrink sm:px-3.5 text-muted-foreground transition-colors hover:text-foreground"
      >
        <Search className="h-4 w-4 shrink-0" />
        <span className="hidden min-w-0 flex-1 truncate text-left sm:block">
          Search or jump to…
        </span>
        <kbd className="hidden rounded-md border bg-background/60 px-1.5 lg:inline py-0.5 font-mono text-[10px]">
          {isMac ? '⌘' : 'Ctrl'} K
        </kbd>
      </button>

      <CommandDialog open={open} onOpenChange={setOpen}>
        <CommandInput placeholder="Type a command or search…" />
        <CommandList>
          <CommandEmpty>No results found.</CommandEmpty>
          <CommandGroup heading="Go to">
            {NAV_ITEMS.map((item) => (
              <CommandItem
                key={item.to}
                value={`${item.label} ${item.description}`}
                onSelect={() => run(() => navigate(item.to))}
              >
                <item.icon />
                <span>{item.label}</span>
                <span className="ml-2 truncate text-xs text-muted-foreground">
                  {item.description}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
          <CommandSeparator />
          <CommandGroup heading="Theme">
            <CommandItem onSelect={() => run(() => setTheme('dark'))}>
              <Moon />
              Dark
            </CommandItem>
            <CommandItem onSelect={() => run(() => setTheme('light'))}>
              <Sun />
              Light
            </CommandItem>
            <CommandItem onSelect={() => run(() => setTheme('system'))}>
              <Laptop />
              System
              <CommandShortcut>auto</CommandShortcut>
            </CommandItem>
          </CommandGroup>
          <CommandSeparator />
          <CommandGroup heading="Help">
            <CommandItem
              value="Keyboard shortcuts"
              onSelect={() => run(() => setShortcutsOpen(true))}
            >
              <Keyboard />
              Keyboard shortcuts
              <CommandShortcut>?</CommandShortcut>
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </CommandDialog>

      <KeyboardShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    </>
  );
}
