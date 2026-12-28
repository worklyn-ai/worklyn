import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  BookOpenCheck,
  Bot,
  ChevronDown,
  LayoutTemplate,
  MoreHorizontal,
  Pencil,
  Trash2,
  CalendarSync,
} from 'lucide-react';
import { NavLink, useMatch, useNavigate } from 'react-router';
import { toast } from 'sonner';
import type { Conversation } from '@worklyn/shared';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { errorMessage } from '@/lib/api';
import { useConversations, useDeleteConversation, useRenameConversation } from '@/lib/queries';
import { cn } from '@/lib/utils';

const KEY = 'worklyn.recents.open';
/** Chats shown at first, and added by each "Show more". */
const PAGE = 5;
const readOpen = () => {
  try {
    return localStorage.getItem(KEY) !== '0';
  } catch {
    return true;
  }
};

function RecentItem({ c, onDelete }: { c: Conversation; onDelete: (c: Conversation) => void }) {
  const rename = useRenameConversation();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(c.title);

  const save = () => {
    const next = title.trim();
    setEditing(false);
    if (!next || next === c.title) return setTitle(c.title);
    rename.mutate({ id: c.id, title: next }, { onError: (err) => toast.error(errorMessage(err)) });
  };

  if (editing) {
    return (
      <div className="px-1">
        <input
          aria-label="Chat name"
          value={title}
          autoFocus
          onChange={(e) => setTitle(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save();
            if (e.key === 'Escape') {
              setTitle(c.title);
              setEditing(false);
            }
          }}
          className="h-8 w-full rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-foreground/30"
        />
      </div>
    );
  }
  return (
    <div className="group relative">
      <NavLink
        to={`/chat/${c.id}`}
        title={`${c.title} · ${c.projectName}`}
        className={({ isActive }) =>
          cn(
            'flex items-center gap-2 rounded-lg py-1.5 pr-8 pl-3 text-sm transition-colors',
            isActive
              ? 'bg-accent text-foreground'
              : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
          )
        }
      >
        {c.purpose === 'agent' ? (
          <Bot className="size-3.5 shrink-0 text-primary" aria-label="Designing an agent" />
        ) : c.purpose === 'automation' ? (
          <CalendarSync
            className="size-3.5 shrink-0 text-amber-600 dark:text-amber-300"
            aria-label="Designing an automation"
          />
        ) : c.purpose === 'study' ? (
          <BookOpenCheck
            className="size-3.5 shrink-0 text-primary"
            aria-label="Getting to know a project"
          />
        ) : c.purpose === 'kit' ? (
          <LayoutTemplate className="size-3.5 shrink-0 text-primary" aria-label="Making a UI kit" />
        ) : null}
        <span className="min-w-0 flex-1 truncate">{c.title}</span>
        {c.busy && (
          <motion.span
            aria-label="Answering"
            className="h-1.5 w-1.5 shrink-0 rounded-full bg-success"
            animate={{ opacity: [1, 0.3, 1] }}
            transition={{ duration: 1.2, repeat: Infinity }}
          />
        )}
      </NavLink>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Options for ${c.title}`}
          className="absolute top-1/2 right-1 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100 data-[state=open]:opacity-100"
        >
          <MoreHorizontal className="h-4 w-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="right">
          <DropdownMenuItem onSelect={() => setEditing(true)}>
            <Pencil />
            Rename
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => onDelete(c)}>
            <Trash2 />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** Recent chats in the main menu, like a chat assistant's sidebar (D69). */
export function ChatRecents({ requests = false }: { requests?: boolean }) {
  // The Business view (D218) lists the chats that ask for something.
  const conversations = useConversations({ requests });
  const remove = useDeleteConversation();
  const navigate = useNavigate();
  const openId = useMatch('/chat/:id')?.params.id;
  const [open, setOpen] = useState(readOpen);
  const [deleting, setDeleting] = useState<Conversation | null>(null);
  const [shown, setShown] = useState(PAGE);
  const all = conversations.data ?? [];
  if (all.length === 0) return null;
  const list = all.slice(0, shown);
  // The open chat stays in the list even when it is further down.
  const current = all.find((c) => c.id === openId);
  if (current && !list.includes(current)) list.push(current);
  const more = Math.min(PAGE, all.length - shown);

  const toggle = () => {
    setOpen((o) => {
      try {
        localStorage.setItem(KEY, o ? '0' : '1');
      } catch {
        // Not saved in private windows; fine.
      }
      return !o;
    });
  };

  const confirmDelete = () => {
    if (!deleting) return;
    const c = deleting;
    setDeleting(null);
    remove.mutate(c.id, {
      onSuccess: () => {
        toast.success('Chat deleted');
        if (c.id === openId) navigate('/chat');
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  return (
    <div>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="flex w-full items-center gap-1 px-3 pb-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/70 hover:text-muted-foreground"
      >
        Recents
        <ChevronDown className={cn('h-3 w-3 transition-transform', !open && '-rotate-90')} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.ul
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="flex flex-col gap-0.5 overflow-hidden"
          >
            <AnimatePresence initial={false}>
              {list.map((c) => (
                <motion.li
                  key={c.id}
                  layout="position"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.18, ease: 'easeOut' }}
                >
                  <RecentItem c={c} onDelete={setDeleting} />
                </motion.li>
              ))}
            </AnimatePresence>
            {(more > 0 || shown > PAGE) && (
              <li className="flex items-center gap-1 px-1 pt-0.5">
                {more > 0 && (
                  <button
                    type="button"
                    onClick={() => setShown((n) => n + PAGE)}
                    className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
                  >
                    <ChevronDown className="h-3 w-3" />
                    Show {more} more
                  </button>
                )}
                {shown > PAGE && (
                  <button
                    type="button"
                    onClick={() => setShown(PAGE)}
                    className="rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
                  >
                    Show less
                  </button>
                )}
                {more > 0 && (
                  <button
                    type="button"
                    onClick={() => setShown(all.length)}
                    className="ml-auto rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
                  >
                    All {all.length}
                  </button>
                )}
              </li>
            )}
          </motion.ul>
        )}
      </AnimatePresence>

      <AlertDialog open={Boolean(deleting)} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this chat?</AlertDialogTitle>
            <AlertDialogDescription>
              “{deleting?.title}” and its messages are deleted for everyone. Tasks or goals it
              created stay. This can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
