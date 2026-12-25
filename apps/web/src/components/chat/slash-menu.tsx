import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Puzzle, SquareSlash, BookMarked } from 'lucide-react';
import type { ChatCommand } from '@worklyn/shared';
import { useChatCommands } from '@/lib/queries';
import { cn } from '@/lib/utils';

/*
 * The / menu (D175), like Claude Code in a terminal: type "/" in a project's chat to see the
 * skills and commands it can run (its own and its plugins'), filter by typing, pick with the
 * keyboard or a click. Ones that can't run yet stay listed, dimmed, with what to switch on.
 */

/** "/plan" while it's still the first word, without a line break. */
const typingCommand = (text: string) => /^\/[^\s]*$/.test(text);

function matches(c: ChatCommand, query: string): boolean {
  if (!query) return true;
  const q = query.toLowerCase();
  const name = c.command.toLowerCase();
  // "plan" finds "kit:plan-project" too: the part after the plugin name counts.
  return name.includes(q) || (name.split(':')[1] ?? '').startsWith(q);
}

export function useSlashMenu({
  projectId,
  text,
  setText,
  enabled,
}: {
  projectId: string;
  text: string;
  setText: (value: string) => void;
  enabled: boolean;
}) {
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const wanted = enabled && typingCommand(text) && dismissed !== text;
  const commands = useChatCommands(wanted ? projectId : null);
  const query = text.slice(1);
  const list = (commands.data ?? []).filter((c) => matches(c, query)).slice(0, 40);
  const open = wanted;
  const listRef = useRef<HTMLUListElement>(null);

  // A new query starts at the top.
  const [indexFor, setIndexFor] = useState(query);
  if (indexFor !== query) {
    setIndexFor(query);
    setIndex(0);
  }
  // The highlighted row stays in view while moving with the arrows.
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${index}"]`)?.scrollIntoView({
      block: 'nearest',
    });
  }, [index]);

  const pick = (c: ChatCommand) => {
    setText(`/${c.command} `);
    setDismissed(null);
  };

  /** Handles the menu's keys; true when it used the key. */
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open) return false;
    if (e.key === 'Escape') {
      e.preventDefault();
      setDismissed(text);
      return true;
    }
    if (!list.length) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setIndex((i) => (i + step + list.length) % list.length);
      return true;
    }
    if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
      e.preventDefault();
      pick(list[Math.min(index, list.length - 1)]!);
      return true;
    }
    return false;
  };

  const element = open ? (
    <div
      role="listbox"
      aria-label="Commands"
      className="absolute inset-x-0 bottom-full z-20 mb-2 overflow-hidden rounded-2xl border bg-popover shadow-lg"
    >
      {commands.isPending ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">Loading commands…</p>
      ) : list.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">
          {(commands.data ?? []).length === 0
            ? 'No skills or commands for this project yet. Add them in its .claude/ folder, or switch on a plugin.'
            : `No command matches "/${query}".`}
        </p>
      ) : (
        <ul ref={listRef} className="max-h-72 overflow-y-auto py-1">
          {list.map((c, i) => (
            <li key={c.command} data-index={i}>
              <button
                type="button"
                role="option"
                aria-selected={i === index}
                onMouseEnter={() => setIndex(i)}
                onMouseDown={(e) => {
                  // Keep the focus in the message box.
                  e.preventDefault();
                  pick(c);
                }}
                className={cn(
                  'flex w-full items-start gap-3 px-4 py-2 text-left',
                  i === index && 'bg-accent',
                  !c.available && 'opacity-60',
                )}
              >
                {c.source === 'builtin' ? (
                  <BookMarked className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                ) : c.source === 'plugin' ? (
                  <Puzzle className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                ) : (
                  <SquareSlash className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <span className="font-mono text-sm">/{c.command}</span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {c.source === 'plugin'
                        ? (c.plugin ?? 'plugin')
                        : c.source === 'builtin'
                          ? 'built into Worklyn'
                          : 'this project'}
                    </span>
                  </span>
                  {(c.note ?? c.description) && (
                    <span
                      className={cn(
                        'block truncate text-xs',
                        c.note ? 'text-warning' : 'text-muted-foreground',
                      )}
                    >
                      {c.note ?? c.description}
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="border-t px-4 py-1.5 text-[11px] text-muted-foreground">
        ↑ ↓ to move · Enter or Tab to pick · Esc to close · Skills run with Claude Code
      </p>
    </div>
  ) : null;

  return { open, element, onKeyDown };
}
